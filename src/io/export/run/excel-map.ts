import { strToU8, zipSync } from 'fflate';
import { GRIDS, layerNumber, PALETTE, TERRAIN_GRID } from '../../../core/game/profile';
import { isBuildableZone, isOpenSeaZone } from '../../../core/game/zones';
import { TerrainType, type GridState } from '../../../core/model/types';
import { chunkColumnLabel, chunkName, chunkRowLabel, mapChunkAxes, type MapFrame } from '../../../core/grid/map-chunks';
import { gridCellsUnderRect } from '../../../core/grid/grids';
import { realSurface } from '../../../core/domain/terrain/terrain-surface';
import { waterfallFacesAt } from '../../../core/domain/terrain/waterfall-geometry';
import { paintBleedsOffBuildable } from '../../../rules/ground/zone-restriction';
import { formatFooterDate, resolveFooter } from '../footer-template';
import { layoutWithinDevice } from '../large/canvas-limits';
import { canvasFitScale, type CanvasLimits } from '../layout/sizing';
import { FALL_MARKS, INFO, planetRecordRows, squareValue, TERRAIN_SHEET_FORMAT, TERRAIN_SHEET_VERSION, WATER_MARK } from '../../save/terrain-sheet';
import type { ExportableState } from '../../save/exportable-state';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006';

export type ExcelBoundaryMode = 'none' | 'grid' | 'grid-dash' | 'dash';

/** What a terrain sheet is written with: the words it is labelled in, its credit and the choices. */
interface ExcelMapOptions {
  words: ExcelWords;
  credit: ExcelMapCredit;
  fillWater?: boolean;
  boundaryMode?: ExcelBoundaryMode;
}

/** Who and what the sheet credits: the map's own words, which the caller has already checked and
 *  attributed, what the share picture's badge would state, the player's footer line and the app's credit. */
export interface ExcelMapCredit {
  title?: string;
  description?: string;
  /** The badge's statement in the sheet's words and the kinds it names; absent for a map made by hand or a hidden badge. */
  source?: { label: string; kinds: readonly string[] };
  /** The share picture's footer template and its token values; the sheet supplies the date and its size. */
  footer?: { template: string; values: Readonly<Record<string, string>> };
  credit: string;
}

export interface ExcelWords {
  title: string;
  /** The Info sheet's name. */
  info: string;
  legend: string;
  land: string;
  water: string;
  waterfall: string;
  beach: string;
  boundary: string;
  boundaryLine: string;
}

/** The load regions from the one labelled `from` to the one labelled `to`, in either order; null
 *  where a label, an empty one included, names no region of the map. */
export function excelMapRange(template: GridState['template'], from: string, to: string): MapFrame | null {
  const { columns, rows } = mapChunkAxes(template);
  const addresses = new Map<string, [number, number]>();
  rows.forEach((_, y) => columns.forEach((_, x) => addresses.set(chunkName(x, y), [x, y])));
  const start = addresses.get(from.trim().toUpperCase());
  const end = addresses.get(to.trim().toUpperCase());
  if (!start || !end) return null;
  const [ax, ay] = start, [bx, by] = end;
  const x = columns[Math.min(ax, bx)]!.start, y = rows[Math.min(ay, by)]!.start;
  return { x, y, width: columns[Math.max(ax, bx)]!.end - x, height: rows[Math.max(ay, by)]!.end - y };
}

/** The labels of the map's first and last load region, which name the whole map. */
export function wholeMapLabels(template: GridState['template']): { from: string; to: string } {
  const { columns, rows } = mapChunkAxes(template);
  return { from: chunkName(0, 0), to: chunkName(columns.length - 1, rows.length - 1) };
}

/** The frame of every load region of the map. */
export function wholeMapFrame(template: GridState['template']): MapFrame {
  const { from, to } = wholeMapLabels(template);
  return excelMapRange(template, from, to)!;
}

/** The labels of the load regions holding `frame`'s first and last cell, which `excelMapRange` reads
 *  back as the same frame when it covers whole regions; null when either cell lies in no region. */
export function rangeLabels(template: GridState['template'], frame: MapFrame): { from: string; to: string } | null {
  const { columns, rows } = mapChunkAxes(template);
  const at = (spans: readonly { start: number; end: number }[], v: number) => spans.findIndex((s) => v >= s.start && v < s.end);
  const [ax, ay] = [at(columns, frame.x), at(rows, frame.y)];
  const [bx, by] = [at(columns, frame.x + frame.width - 1), at(rows, frame.y + frame.height - 1)];
  if (ax < 0 || ay < 0 || bx < 0 || by < 0) return null;
  return { from: chunkName(ax, ay), to: chunkName(bx, by) };
}

function escapeXml(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function columnName(index: number): string {
  let name = '';
  for (; index >= 0; index = Math.floor(index / 26) - 1) name = String.fromCharCode(65 + index % 26) + name;
  return name;
}

function cell(ref: string, style: number, value: number | string): string {
  if (typeof value === 'number') return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>`;
}

/** One fill per layer, ground to the highest, green to yellow to red so neighbouring layers stay apart. */
type Fills<T extends readonly unknown[]> = { readonly [K in keyof T]: string };
const LAND_COLORS: Fills<typeof PALETTE.elevation> = [
  'EDF5E6', 'D9EACD', 'BFD9AE', 'A3C791',
  'FFF3CB', 'F6E5A7', 'E8CF80',
  'F6D8D5', 'E9B7B3', 'D99A96',
];
const WATER = LAND_COLORS.length + 1;
const BEACH = WATER + 1;
const COLORS = ['', ...LAND_COLORS, 'A9DDF3', 'D4D7DA'];
const BORDER_COLOR = '43484D';
const DASH_COLOR = 'B8B8B8';
const TEXT_COLOR = '202428';
const LABEL_COLOR = '6B7178';
/** The load region labels' style, after every square's. */
const LABEL_STYLE = COLORS.length * 2;

function styleIndex(color: number, boundary = false): number {
  return color * 2 + Number(boundary);
}

function stylesXml(): string {
  const sides = ['left', 'right', 'top', 'bottom'];
  const borders = [false, true].map(thick => `<border>${sides.map(side =>
    thick ? `<${side} style="thick"><color rgb="FF${BORDER_COLOR}"/></${side}>` : `<${side}/>`).join('')}<diagonal/></border>`);
  const fills = COLORS.slice(1).map(color =>
    `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`);
  const formats = COLORS.flatMap((_, color) => borders.map((__, border) =>
    `<xf numFmtId="0" fontId="0" fillId="${color ? color + 1 : 0}" borderId="${border}" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${color || border ? 'center' : 'left'}" vertical="center" shrinkToFit="1"/></xf>`));
  formats.push('<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>');
  return `${XML}<styleSheet xmlns="${MAIN}">
    <fonts count="2"><font><sz val="10"/><color rgb="FF${TEXT_COLOR}"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FF${LABEL_COLOR}"/><name val="Calibri"/></font></fonts>
    <fills count="${fills.length + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fills.join('')}</fills>
    <borders count="${borders.length}">${borders.join('')}</borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="${formats.length}">${formats.join('')}</cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
    <dxfs count="${COLORS.length - 2}">${[COLORS[WATER]!, ...LAND_COLORS].map(color =>
      `<dxf><fill><patternFill patternType="solid"><bgColor rgb="FF${color}"/></patternFill></fill></dxf>`).join('')}</dxfs>
  </styleSheet>`;
}

function terrainAt(state: GridState, x: number, y: number, fillWater: boolean): [number, number | string] {
  const tile = state.cells[y]?.[x];
  const surface = realSurface(tile?.terrain);
  const height = layerNumber(surface?.elevation ?? 0);
  if (surface?.type === TerrainType.Water) {
    if (fillWater && tile && !isOpenSeaZone(tile.zone)) return [height, height];
    const falls = waterfallFacesAt(state, x, y).map(face => FALL_MARKS[face.flowDirection]).join('');
    return [WATER, squareValue({ water: true, layer: height }, falls)];
  }
  if (surface?.type === TerrainType.Mountain) return [height, height];
  if (!tile || isOpenSeaZone(tile.zone)) return [WATER, ''];
  // A block stands half a cell up and left of its square, so a coast square takes a number only
  // where the brush could paint it (V-ZONE-01).
  return isBuildableZone(tile.zone) && !paintBleedsOffBuildable(state, { x, y }) ? [height, height] : [BEACH, ''];
}

/** Spans of the grid's squares, `[start, end)` from its first, in each load region the range `[from, to)`
 *  covers, with the region's label; the half square past the range's far edge takes none. */
function labelSpans(spans: ReturnType<typeof mapChunkAxes>['columns'], grid: { first: number; count: number; from: number; to: number }, label: (index: number) => string) {
  return spans.flatMap((span, index) => {
    if (span.end <= grid.from || span.start >= grid.to) return [];
    const start = Math.max(0, span.start - grid.first), end = Math.min(grid.count, span.end - grid.first);
    return end > start ? [{ start, end, label: label(index) }] : [];
  });
}

function chunkEdges(spans: ReturnType<typeof mapChunkAxes>['columns'], start: number, length: number): Set<number> {
  const end = start + length;
  return new Set(spans.flatMap(span => [span.start, span.end]).filter(edge => edge >= start && edge <= end));
}

function alternatingCells(spans: ReturnType<typeof mapChunkAxes>['columns']): Set<number> {
  const cells = new Set<number>();
  for (const { start, end } of spans) {
    // Keep both vertices and leave a gap next to each, including in a short final chunk.
    cells.add(start);
    for (let coord = start + 2; coord < end - 1; coord += 2) cells.add(coord);
    cells.add(end);
  }
  return cells;
}

interface MapCell { color: number; value: number | string; boundary?: boolean }
type BoundaryLine = [x1: number, y1: number, x2: number, y2: number];

function terrainGrid(state: GridState, frame: MapFrame, fillWater: boolean, mode: ExcelBoundaryMode) {
  // The selection is on the chunk grid. Include both half-covered terrain cells at its edges.
  const { x, y, w, h } = gridCellsUnderRect(GRIDS[TERRAIN_GRID], { x: frame.x, y: frame.y, w: frame.width, h: frame.height });
  const axes = mapChunkAxes(state.template);
  // A terrain cell's centre lies on the integer placement grid, where the chunk lines run.
  const xs = chunkEdges(axes.columns, frame.x, frame.width);
  const ys = chunkEdges(axes.rows, frame.y, frame.height);
  const dashXs = mode === 'grid-dash' ? alternatingCells(axes.columns) : null;
  const dashYs = mode === 'grid-dash' ? alternatingCells(axes.rows) : null;
  const lines: BoundaryLine[] = [];
  if (mode === 'dash') {
    const left = frame.x - x + 0.5, top = frame.y - y + 0.5;
    const right = left + frame.width, bottom = top + frame.height;
    for (const edge of xs) lines.push([edge - x + 0.5, top, edge - x + 0.5, bottom]);
    for (const edge of ys) lines.push([left, edge - y + 0.5, right, edge - y + 0.5]);
  }
  return {
    x, y, w, h, lines,
    columnLabels: labelSpans(axes.columns, { first: x, count: w, from: frame.x, to: frame.x + frame.width }, chunkColumnLabel),
    rowLabels: labelSpans(axes.rows, { first: y, count: h, from: frame.y, to: frame.y + frame.height }, chunkRowLabel),
    at(dx: number, dy: number): MapCell {
      const tx = x + dx, ty = y + dy;
      const [color, value] = terrainAt(state, tx, ty, fillWater);
      const boundary = (xs.has(tx) && (mode === 'grid' || dashYs?.has(ty)))
        || (ys.has(ty) && (mode === 'grid' || dashXs?.has(tx)));
      return { color, value, boundary: !!boundary };
    },
  };
}

function legendRows(words: ExcelWords, mode: ExcelBoundaryMode): { swatches: MapCell[]; label: string }[] {
  const rows = [
    { swatches: LAND_COLORS.map((_, i) => ({ color: i + 1, value: i + 1 })), label: words.land },
    { swatches: Object.values(FALL_MARKS).map(value => ({ color: WATER, value })), label: words.waterfall },
    { swatches: [{ color: WATER, value: WATER_MARK }], label: words.water },
    { swatches: [{ color: BEACH, value: '' }], label: words.beach },
  ];
  const blank = { color: 0, value: '' };
  const bordered = { ...blank, boundary: true };
  switch (mode) {
    case 'none': return rows;
    case 'grid': return [...rows, { swatches: [bordered], label: words.boundary }];
    case 'grid-dash': return [...rows, { swatches: [bordered, blank, bordered], label: words.boundary }];
    case 'dash': return [...rows, { swatches: [blank], label: words.boundaryLine }];
  }
}

/** The sheet's first rows: the title, then the description, the badge's statement and the footer line
 *  where there are any, the credit, and last the load region columns' labels with the legend's heading. */
function headLines(credit: ExcelMapCredit, words: ExcelWords, size: string): string[] {
  const footer = credit.footer
    ? resolveFooter(credit.footer.template, { date: formatFooterDate(), dims: size, ...credit.footer.values }) : null;
  const footerLine = footer ? [footer.left, footer.right].filter(Boolean).join('    ') : '';
  return [credit.title || words.title, credit.description ?? '', credit.source?.label ?? '', footerLine, credit.credit].filter(Boolean);
}

/** The grid's squares start one column in, past the load region rows' labels. */
const GRID_COLUMN = 1;

function worksheet(
  grid: ReturnType<typeof terrainGrid>, words: ExcelWords, lines: readonly string[], legend: ReturnType<typeof legendRows>, hasDrawing: boolean,
): string {
  const { w, h } = grid;
  const head = lines.length + 1;
  const columns = Array.from({ length: w }, (_, i) => columnName(GRID_COLUMN + i));
  const legendStart = GRID_COLUMN + w + 1;
  const swatch = columnName(legendStart);
  const legendEnd = columnName(legendStart + 14);
  const rows = lines.map((text, i) => `<row r="${i + 1}">${cell(`A${i + 1}`, 0, text)}</row>`);
  const labels = grid.columnLabels.map(({ start, label }) => cell(columnName(GRID_COLUMN + start) + head, LABEL_STYLE, label));
  rows.push(`<row r="${head}">${labels.join('')}${cell(swatch + head, 0, words.legend)}</row>`);
  // Captions merge over the map's own grid, so its squares keep their size.
  const merges = [
    ...lines.map((_, i) => `A${i + 1}:${legendEnd}${i + 1}`), `${swatch}${head}:${legendEnd}${head}`,
    ...grid.columnLabels.filter(({ start, end }) => end - start > 1)
      .map(({ start, end }) => `${columnName(GRID_COLUMN + start)}${head}:${columnName(GRID_COLUMN + end - 1)}${head}`),
    ...grid.rowLabels.filter(({ start, end }) => end - start > 1).map(({ start, end }) => `A${head + 1 + start}:A${head + end}`),
  ];
  const rowLabels = new Map(grid.rowLabels.map(({ start, label }) => [start, label]));
  for (let dy = 0; dy < Math.max(h, legend.length); dy++) {
    const row = dy + head + 1;
    const label = rowLabels.get(dy);
    const cells = label ? [cell(`A${row}`, LABEL_STYLE, label)] : [];
    if (dy < h) {
      columns.forEach((column, dx) => {
        const { color, boundary, value } = grid.at(dx, dy);
        cells.push(cell(column + row, styleIndex(color, boundary), value));
      });
    }
    const entry = legend[dy];
    if (entry) {
      entry.swatches.forEach(({ color, boundary, value }, i) =>
        cells.push(cell(columnName(legendStart + i) + row, styleIndex(color, boundary), value)));
      const labelRef = columnName(legendStart + entry.swatches.length) + row;
      cells.push(cell(labelRef, 0, entry.label));
      merges.push(`${labelRef}:${legendEnd}${row}`);
    }
    rows.push(`<row r="${row}">${cells.join('')}</row>`);
  }
  const first = `${columnName(GRID_COLUMN)}${head + 1}`;
  const area = `${first}:${columnName(GRID_COLUMN + Math.max(w, 1) - 1)}${head + Math.max(h, 1)}`;
  // Fills follow the values, so a square changed in a spreadsheet app takes its new colour.
  const rules = [
    `<cfRule type="expression" dxfId="0" priority="1"><formula>LEFT(${first},1)="${WATER_MARK}"</formula></cfRule>`,
    ...LAND_COLORS.map((_, i) => `<cfRule type="cellIs" dxfId="${i + 1}" priority="${i + 2}" operator="equal"><formula>${i + 1}</formula></cfRule>`),
  ];
  return `${XML}<worksheet xmlns="${MAIN}"${hasDrawing ? ` xmlns:r="${REL}"` : ''}>
    <sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane xSplit="${GRID_COLUMN}" ySplit="${head}" topLeftCell="${first}" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>
    <sheetFormatPr defaultRowHeight="27" defaultColWidth="5.14" customHeight="1"/>
    <sheetData>${rows.join('')}</sheetData>
    <mergeCells count="${merges.length}">${merges.map(ref => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>
    <conditionalFormatting sqref="${area}">${rules.join('')}</conditionalFormatting>
    ${hasDrawing ? '<drawing r:id="rId1"/>' : ''}
  </worksheet>`;
}

/** The Info sheet: what an import needs to lay the grid back on its planet, one key and value a row. */
function infoSheet(rows: readonly (readonly [string, string | number])[]): string {
  const body = rows.map(([key, value], i) => `<row r="${i + 1}">${cell(`A${i + 1}`, 0, key)}${value === '' ? '' : cell(`B${i + 1}`, 0, value)}</row>`);
  return `${XML}<worksheet xmlns="${MAIN}"><cols><col min="1" max="1" width="14" customWidth="1"/><col min="2" max="2" width="48" customWidth="1"/></cols><sheetData>${body.join('')}</sheetData></worksheet>`;
}

/** A sheet name as spreadsheet apps take it: at most 31 characters, none of `[]:*?/\`. */
function sheetName(name: string, fallback: string): string {
  const cleaned = name.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31);
  return cleaned || fallback;
}

// The legend sample is centered in a single swatch cell.
const DASH_SWATCH: BoundaryLine = [0.1, 0.5, 0.9, 0.5];

function drawingXml(lines: BoundaryLine[], legendX: number, legendY: number, label: string, head: number): string {
  // At 96 dpi, the Calibri column width of 5.14 is 36 pixels, matching the 27 pt row height.
  const cellEmu = 36 * 9525;
  const marker = (tag: 'from' | 'to', x: number, y: number) => {
    const col = Math.floor(x), row = Math.floor(y);
    return `<xdr:${tag}><xdr:col>${col}</xdr:col><xdr:colOff>${Math.round((x - col) * cellEmu)}</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>${Math.round((y - row) * cellEmu)}</xdr:rowOff></xdr:${tag}>`;
  };
  const [sx, sy, ex, ey] = DASH_SWATCH;
  const swatch: BoundaryLine = [legendX + sx, legendY + sy, legendX + ex, legendY + ey];
  const shapes = [...lines.map(([x1, y1, x2, y2]): BoundaryLine => [x1 + GRID_COLUMN, y1, x2 + GRID_COLUMN, y2]), swatch].map(([x1, y1, x2, y2], i) => {
    const row1 = y1 + head, row2 = y2 + head;
    const id = i + 1;
    return `<xdr:twoCellAnchor>${marker('from', x1, row1)}${marker('to', x2, row2)}
      <xdr:cxnSp><xdr:nvCxnSpPr><xdr:cNvPr id="${id}" name="${escapeXml(label)} ${id}"/><xdr:cNvCxnSpPr/></xdr:nvCxnSpPr>
      <xdr:spPr><a:xfrm><a:off x="${Math.round(x1 * cellEmu)}" y="${Math.round(row1 * cellEmu)}"/><a:ext cx="${Math.round((x2 - x1) * cellEmu)}" cy="${Math.round((y2 - y1) * cellEmu)}"/></a:xfrm>
      <a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="19050" cap="flat"><a:solidFill><a:srgbClr val="${DASH_COLOR}"/></a:solidFill><a:prstDash val="dash"/></a:ln></xdr:spPr>
      </xdr:cxnSp><xdr:clientData/></xdr:twoCellAnchor>`;
  });
  return `${XML}<xdr:wsDr xmlns:xdr="${DRAWING}/spreadsheetDrawing" xmlns:a="${DRAWING}/main">${shapes.join('')}</xdr:wsDr>`;
}

/** The terrain sheet of `frame` on `state`'s map as an xlsx workbook (`save/terrain-sheet.ts`), carrying
 *  a custom planet under its shown name. */
export function createExcelMap(state: ExportableState, frame: MapFrame, { words, credit, fillWater = false, boundaryMode = 'grid' }: ExcelMapOptions): Blob {
  const relationship = (id: number, type: string, target: string) =>
    `<Relationship Id="rId${id}" Type="${REL}/${type}" Target="${target}"/>`;
  const relationships = (inner: string) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`;
  const override = (part: string, type: string) => `<Override PartName="/xl/${part}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`;
  const grid = terrainGrid(state, frame, fillWater, boundaryMode);
  const legend = legendRows(words, boundaryMode);
  const hasDrawing = boundaryMode === 'dash';
  const lines = headLines(credit, words, `${grid.w}×${grid.h}`);
  const head = lines.length + 1;
  const gridName = sheetName(words.title, 'Terrain');
  const infoName = sheetName(words.info, 'Info') === gridName ? 'Info' : sheetName(words.info, 'Info');
  const info = infoSheet([
    [INFO.format, TERRAIN_SHEET_FORMAT], [INFO.version, TERRAIN_SHEET_VERSION], [INFO.planet, state.template.id],
    [INFO.x, grid.x], [INFO.y, grid.y], [INFO.columns, grid.w], [INFO.rows, grid.h],
    [INFO.sheet, gridName], [INFO.grid, `${columnName(GRID_COLUMN)}${head + 1}`],
    [INFO.title, credit.title ?? ''], [INFO.description, credit.description ?? ''], [INFO.source, credit.source?.kinds.join(',') ?? ''],
    ...planetRecordRows(state.template),
  ]);
  const drawingType = hasDrawing
    ? '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' : '';
  const core = `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escapeXml(credit.title || words.title)}</dc:title>${credit.description ? `<dc:description>${escapeXml(credit.description)}</dc:description>` : ''}<dc:creator>${escapeXml(credit.credit)}</dc:creator></cp:coreProperties>`;
  const files: Record<string, string> = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${override('workbook.xml', 'sheet.main')}${override('styles.xml', 'styles')}${override('worksheets/sheet1.xml', 'worksheet')}${override('worksheets/sheet2.xml', 'worksheet')}${drawingType}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    '_rels/.rels': relationships(relationship(1, 'officeDocument', 'xl/workbook.xml')
      + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'),
    'docProps/core.xml': core,
    'xl/workbook.xml': `${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView/></bookViews><sheets><sheet name="${escapeXml(gridName)}" sheetId="1" r:id="rId1"/><sheet name="${escapeXml(infoName)}" sheetId="2" r:id="rId3"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relationships(relationship(1, 'worksheet', 'worksheets/sheet1.xml') + relationship(2, 'styles', 'styles.xml') + relationship(3, 'worksheet', 'worksheets/sheet2.xml')),
    'xl/styles.xml': stylesXml(),
    'xl/worksheets/sheet1.xml': worksheet(grid, words, lines, legend, hasDrawing),
    'xl/worksheets/sheet2.xml': info,
  };
  if (hasDrawing) {
    files['xl/worksheets/_rels/sheet1.xml.rels'] = relationships(relationship(1, 'drawing', '../drawings/drawing1.xml'));
    files['xl/drawings/drawing1.xml'] = drawingXml(grid.lines, GRID_COLUMN + grid.w + 1, legend.length - 1, words.boundaryLine, head);
  }
  const archive = zipSync(Object.fromEntries(Object.entries(files).map(([path, xml]) => [path, strToU8(xml)])), { level: 3 });
  return new Blob([archive], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** Paints the same grid, coordinates, legend and header as a picture onto `canvas`; whether it painted.
 *  A picture larger than a canvas of this device (or of `limits`) can hold is painted whole at the
 *  largest scale that fits, since past its ceiling a browser leaves the canvas blank or ends the page. */
export function paintExcelMap(
  canvas: HTMLCanvasElement, state: GridState, frame: MapFrame,
  { words, credit, fillWater = false, boundaryMode = 'grid' }: ExcelMapOptions, limits?: CanvasLimits,
): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const grid = terrainGrid(state, frame, fillWater, boundaryMode);
  const legend = legendRows(words, boundaryMode);
  const size = 28, margin = 16, lineHeight = 24;
  const [title, ...rest] = headLines(credit, words, `${grid.w}×${grid.h}`);
  const left = margin + size;
  const top = margin + 10 + (rest.length + 1) * lineHeight + size;
  const legendX = left + grid.w * size + 24;
  const width = legendX + LAND_COLORS.length * size + 160 + margin;
  const height = top + Math.max(grid.h, legend.length) * size + margin;
  const within = (ceiling: CanvasLimits) => {
    const fit = canvasFitScale(width, height, ceiling);
    return { width: Math.floor(width * fit), height: Math.floor(height * fit) };
  };
  const box = limits ? within(limits) : layoutWithinDevice(within);
  canvas.width = box.width;
  canvas.height = box.height;
  if (box.width < width || box.height < height) ctx.scale(box.width / width, box.height / height);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#' + TEXT_COLOR;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = 'bold 17px system-ui, sans-serif';
  ctx.fillText(title!, margin, margin + 10, width - 2 * margin);
  ctx.fillText(words.legend, legendX, top - size / 2);
  ctx.font = '13px system-ui, sans-serif';
  rest.forEach((line, i) => ctx.fillText(line, margin, margin + 10 + (i + 1) * lineHeight, width - 2 * margin));
  ctx.fillStyle = '#' + LABEL_COLOR;
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (const { start, end, label } of grid.columnLabels) ctx.fillText(label, left + (start + end) / 2 * size, top - size / 2);
  for (const { start, end, label } of grid.rowLabels) ctx.fillText(label, margin + size / 2, top + (start + end) / 2 * size);
  ctx.font = '13px system-ui, sans-serif';
  const paintCell = ({ color, boundary, value }: MapCell, x: number, y: number) => {
    ctx.fillStyle = COLORS[color] ? '#' + COLORS[color] : '#fff';
    ctx.fillRect(x, y, size, size);
    ctx.strokeStyle = boundary ? '#' + BORDER_COLOR : '#ffffff99';
    ctx.lineWidth = boundary ? 2.5 : 1;
    const inset = ctx.lineWidth / 2;
    ctx.strokeRect(x + inset, y + inset, size - 2 * inset, size - 2 * inset);
    ctx.fillStyle = '#' + TEXT_COLOR;
    ctx.textAlign = 'center';
    ctx.fillText(String(value), x + size / 2, y + size / 2, size - 5);
  };
  for (let y = 0; y < grid.h; y++) {
    for (let x = 0; x < grid.w; x++) paintCell(grid.at(x, y), left + x * size, top + y * size);
  }
  legend.forEach(({ swatches, label }, row) => {
    const y = top + row * size;
    swatches.forEach((item, i) => paintCell(item, legendX + i * size, y));
    ctx.textAlign = 'left';
    ctx.fillText(label, legendX + swatches.length * size + 8, y + size / 2);
  });
  if (boundaryMode === 'dash') {
    ctx.save();
    ctx.strokeStyle = '#' + DASH_COLOR;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    const paintLine = ([x1, y1, x2, y2]: BoundaryLine, x: number, y: number) => {
      ctx.beginPath();
      ctx.moveTo(x + x1 * size, y + y1 * size);
      ctx.lineTo(x + x2 * size, y + y2 * size);
      ctx.stroke();
    };
    for (const line of grid.lines) paintLine(line, left, top);
    paintLine(DASH_SWATCH, legendX, top + (legend.length - 1) * size);
    ctx.restore();
  }
  return true;
}
