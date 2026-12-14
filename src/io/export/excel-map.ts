import { strToU8, zipSync } from 'fflate';
import { GRIDS, layerNumber, TERRAIN_GRID } from '../../core/game/profile';
import { isBuildableZone, isOpenSeaZone } from '../../core/game/zones';
import { TerrainType, type GridState } from '../../core/model/types';
import { chunkName, mapChunkAxes, type MapFrame } from '../../core/grid/map-chunks';
import { gridCellsUnderRect } from '../../core/grid/grids';
import { realSurface } from '../../core/domain/terrain/terrain-surface';
import { waterfallFacesAt } from '../../core/domain/terrain/waterfall-geometry';
import { downloadBlob, exportFileName, safeName } from './download';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006';

export type ExcelBoundaryMode = 'none' | 'grid' | 'grid-dash' | 'dash';

interface ExcelMapOptions {
  fillWater?: boolean;
  boundaryMode?: ExcelBoundaryMode;
}

export interface ExcelWords {
  title: string;
  legend: string;
  land: string;
  water: string;
  waterfall: string;
  beach: string;
  boundary: string;
  boundaryLine: string;
}

export function excelMapRange(template: GridState['template'], from: string, to: string): MapFrame | null {
  const { columns, rows } = mapChunkAxes(template);
  const addresses = new Map<string, [number, number]>();
  rows.forEach((_, y) => columns.forEach((_, x) => addresses.set(chunkName(x, y), [x, y])));
  const start = addresses.get(from.trim().toUpperCase() || 'A1');
  const end = addresses.get(to.trim().toUpperCase() || chunkName(columns.length - 1, rows.length - 1));
  if (!start || !end) return null;
  const [ax, ay] = start, [bx, by] = end;
  const x = columns[Math.min(ax, bx)]!.start, y = rows[Math.min(ay, by)]!.start;
  return { x, y, width: columns[Math.max(ax, bx)]!.end - x, height: rows[Math.max(ay, by)]!.end - y };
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

const LAND_COLORS = [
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
const TRIANGLES = { north: '▲', south: '▼', east: '▶', west: '◀' };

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
  return `${XML}<styleSheet xmlns="${MAIN}">
    <fonts count="1"><font><sz val="10"/><color rgb="FF${TEXT_COLOR}"/><name val="Calibri"/></font></fonts>
    <fills count="${fills.length + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fills.join('')}</fills>
    <borders count="${borders.length}">${borders.join('')}</borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="${formats.length}">${formats.join('')}</cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  </styleSheet>`;
}

function terrainAt(state: GridState, x: number, y: number, fillWater: boolean): [number, number | string] {
  const tile = state.cells[y]?.[x];
  const surface = realSurface(tile?.terrain);
  const height = layerNumber(surface?.elevation ?? 0);
  if (surface?.type === TerrainType.Water) {
    if (fillWater && tile && !isOpenSeaZone(tile.zone)) return [height, height];
    const directions = waterfallFacesAt(state, x, y).map(face => TRIANGLES[face.flowDirection]).join('');
    return [WATER, directions ? directions + height : height];
  }
  if (surface?.type === TerrainType.Mountain) return [height, height];
  if (!tile || isOpenSeaZone(tile.zone)) return [WATER, ''];
  return isBuildableZone(tile.zone) ? [height, height] : [BEACH, ''];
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
    w, h, lines,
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
    { swatches: Object.values(TRIANGLES).map(value => ({ color: WATER, value })), label: words.waterfall },
    { swatches: [{ color: WATER, value: '' }], label: words.water },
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

function worksheet(grid: ReturnType<typeof terrainGrid>, words: ExcelWords, legend: ReturnType<typeof legendRows>, hasDrawing: boolean): string {
  const { w, h } = grid;
  const columns = Array.from({ length: w }, (_, i) => columnName(i));
  const swatch = columnName(w + 1);
  const rows = [`<row r="1">${cell('A1', 0, words.title)}${cell(swatch + '1', 0, words.legend)}</row>`];
  // Keep the captions readable by merging their cells over the same base grid as the map.
  const legendEnd = columnName(w + 15);
  const merges = [`A1:${columnName(w)}1`, `${swatch}1:${legendEnd}1`];
  for (let dy = 0; dy < Math.max(h, legend.length); dy++) {
    const row = dy + 2;
    const cells = dy < h ? columns.map((column, dx) => {
      const { color, boundary, value } = grid.at(dx, dy);
      return cell(column + row, styleIndex(color, boundary), value);
    }) : [];
    const entry = legend[dy];
    if (entry) {
      entry.swatches.forEach(({ color, boundary, value }, i) =>
        cells.push(cell(columnName(w + 1 + i) + row, styleIndex(color, boundary), value)));
      const labelRef = columnName(w + 1 + entry.swatches.length) + row;
      cells.push(cell(labelRef, 0, entry.label));
      merges.push(`${labelRef}:${legendEnd}${row}`);
    }
    rows.push(`<row r="${row}">${cells.join('')}</row>`);
  }
  return `${XML}<worksheet xmlns="${MAIN}"${hasDrawing ? ` xmlns:r="${REL}"` : ''}>
    <sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
    <sheetFormatPr defaultRowHeight="27" defaultColWidth="5.14" customHeight="1"/>
    <sheetData>${rows.join('')}</sheetData>
    <mergeCells count="${merges.length}">${merges.map(ref => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>
    ${hasDrawing ? '<drawing r:id="rId1"/>' : ''}
  </worksheet>`;
}

// The legend sample is centered in a single swatch cell.
const DASH_SWATCH: BoundaryLine = [0.1, 0.5, 0.9, 0.5];

function drawingXml(lines: BoundaryLine[], legendX: number, legendY: number, label: string): string {
  // At 96 dpi, the Calibri column width of 5.14 is 36 pixels, matching the 27 pt row height.
  const cellEmu = 36 * 9525;
  const marker = (tag: 'from' | 'to', x: number, y: number) => {
    const col = Math.floor(x), row = Math.floor(y);
    return `<xdr:${tag}><xdr:col>${col}</xdr:col><xdr:colOff>${Math.round((x - col) * cellEmu)}</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>${Math.round((y - row) * cellEmu)}</xdr:rowOff></xdr:${tag}>`;
  };
  const [sx, sy, ex, ey] = DASH_SWATCH;
  const swatch: BoundaryLine = [legendX + sx, legendY + sy, legendX + ex, legendY + ey];
  const shapes = [...lines, swatch].map(([x1, y1, x2, y2], i) => {
    // Sheet row 1 is reserved for the title.
    const row1 = y1 + 1, row2 = y2 + 1;
    const id = i + 1;
    return `<xdr:twoCellAnchor>${marker('from', x1, row1)}${marker('to', x2, row2)}
      <xdr:cxnSp><xdr:nvCxnSpPr><xdr:cNvPr id="${id}" name="${escapeXml(label)} ${id}"/><xdr:cNvCxnSpPr/></xdr:nvCxnSpPr>
      <xdr:spPr><a:xfrm><a:off x="${Math.round(x1 * cellEmu)}" y="${Math.round(row1 * cellEmu)}"/><a:ext cx="${Math.round((x2 - x1) * cellEmu)}" cy="${Math.round((y2 - y1) * cellEmu)}"/></a:xfrm>
      <a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="19050" cap="flat"><a:solidFill><a:srgbClr val="${DASH_COLOR}"/></a:solidFill><a:prstDash val="dash"/></a:ln></xdr:spPr>
      </xdr:cxnSp><xdr:clientData/></xdr:twoCellAnchor>`;
  });
  return `${XML}<xdr:wsDr xmlns:xdr="${DRAWING}/spreadsheetDrawing" xmlns:a="${DRAWING}/main">${shapes.join('')}</xdr:wsDr>`;
}

export function createExcelMap(state: GridState, frame: MapFrame, words: ExcelWords, { fillWater = false, boundaryMode = 'grid' }: ExcelMapOptions = {}): Blob {
  const relationship = (id: number, type: string, target: string) =>
    `<Relationship Id="rId${id}" Type="${REL}/${type}" Target="${target}"/>`;
  const relationships = (inner: string) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`;
  const override = (part: string, type: string) => `<Override PartName="/xl/${part}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`;
  const grid = terrainGrid(state, frame, fillWater, boundaryMode);
  const legend = legendRows(words, boundaryMode);
  const hasDrawing = boundaryMode === 'dash';
  const drawingType = hasDrawing
    ? '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' : '';
  const files: Record<string, string> = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${override('workbook.xml', 'sheet.main')}${override('styles.xml', 'styles')}${override('worksheets/sheet1.xml', 'worksheet')}${drawingType}</Types>`,
    '_rels/.rels': relationships(relationship(1, 'officeDocument', 'xl/workbook.xml')),
    'xl/workbook.xml': `${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView/></bookViews><sheets><sheet name="Terrain" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relationships(relationship(1, 'worksheet', 'worksheets/sheet1.xml') + relationship(2, 'styles', 'styles.xml')),
    'xl/styles.xml': stylesXml(),
    'xl/worksheets/sheet1.xml': worksheet(grid, words, legend, hasDrawing),
  };
  if (hasDrawing) {
    files['xl/worksheets/_rels/sheet1.xml.rels'] = relationships(relationship(1, 'drawing', '../drawings/drawing1.xml'));
    files['xl/drawings/drawing1.xml'] = drawingXml(grid.lines, grid.w + 1, legend.length - 1, words.boundaryLine);
  }
  const archive = zipSync(Object.fromEntries(Object.entries(files).map(([path, xml]) => [path, strToU8(xml)])), { level: 3 });
  return new Blob([archive], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

export function exportExcelMap(state: GridState, frame: MapFrame, words: ExcelWords, options?: ExcelMapOptions): void {
  downloadBlob(createExcelMap(state, frame, words, options), exportFileName([safeName(state.template.name.en), 'map'], 'xlsx'));
}

export function paintExcelMap(canvas: HTMLCanvasElement, state: GridState, frame: MapFrame, words: ExcelWords, { fillWater = false, boundaryMode = 'grid' }: ExcelMapOptions = {}): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const grid = terrainGrid(state, frame, fillWater, boundaryMode);
  const legend = legendRows(words, boundaryMode);
  const size = 28, margin = 16, top = 50;
  const legendX = margin + grid.w * size + 24;
  canvas.width = legendX + 10 * size + 160 + margin;
  canvas.height = top + Math.max(grid.h, legend.length) * size + margin;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#' + TEXT_COLOR;
  ctx.font = 'bold 17px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(words.title, margin, 25);
  ctx.fillText(words.legend, legendX, 25);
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
    for (let x = 0; x < grid.w; x++) paintCell(grid.at(x, y), margin + x * size, top + y * size);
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
    for (const line of grid.lines) paintLine(line, margin, top);
    paintLine(DASH_SWATCH, legendX, top + (legend.length - 1) * size);
    ctx.restore();
  }
  return true;
}
