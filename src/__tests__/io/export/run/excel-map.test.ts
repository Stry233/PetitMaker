import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { MAP_TEMPLATES } from '../../../../config/maps';
import { isBuildableZone } from '../../../../core/game/zones';
import { createGridState } from '../../../../core/model/planet/template';
import { TerrainType, type GridState } from '../../../../core/model/types';
import { createExcelMap, excelMapRange, paintExcelMap, rangeLabels } from '../../../../io/export/run/excel-map';
import { inspectImportFile } from '../../../../io/import/file';
import { readTerrainSheet, terrainSheetMap } from '../../../../io/import/terrain-sheet';
import { makeState } from '../../../_support/map-state';
import { createDefaultRegistry } from '../../../../rules';
import { isLegalMap } from '../../../../rules/legality';

const words = {
  title: 'Terrain', info: 'Info', legend: 'Legend', land: 'Land', beach: 'Beach', water: 'Water', waterfall: 'Waterfall',
  boundary: 'Boundary', boundaryLine: 'Region boundaries',
};
const credit = {
  title: 'Harbor town', description: 'Cliffs by the bay', source: { label: 'AI-assisted', kinds: ['ai'] },
  footer: { template: '{date}{fill}{dims}', values: {} }, credit: 'Made with PetitMaker',
};
const HEXIA = MAP_TEMPLATES['hexia']!;

/** A Hexia map with stepped mountains, a pond on the first layer that falls to the ground, and a lake. */
function terrainMap(): { state: GridState; cells: [number, number][] } {
  const state = createGridState(HEXIA);
  const cells: [number, number][] = [];
  const cx = Math.floor(HEXIA.width * 0.36), cy = Math.floor(HEXIA.height * 0.42);
  for (let dy = -8; dy <= 8; dy++) for (let dx = -8; dx <= 8; dx++) {
    const cell = state.cells[cy + dy]?.[cx + dx];
    if (!cell || !isBuildableZone(cell.zone)) continue;
    const ring = Math.max(Math.abs(dx), Math.abs(dy));
    cell.terrain = dx >= 4 && dx <= 6 && Math.abs(dy) <= 2 ? { type: TerrainType.Water, elevation: 1 }
      : dy >= 7 ? { type: TerrainType.Water, elevation: 0 }
      : ring <= 6 ? { type: TerrainType.Mountain, elevation: 3 - Math.floor(ring / 2.5) }
      : null;
    cells.push([cx + dx, cy + dy]);
  }
  return { state, cells };
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const surface = (state: GridState, [x, y]: [number, number]) => {
  const t = state.cells[y]![x]!.terrain;
  return t ? `${t.type}@${t.elevation}` : 'ground';
};

/** `bytes` as a spreadsheet app saves a workbook again: inline strings moved to a shared string
 *  table, and `edit` applied to the grid sheet's XML. */
function savedAgain(bytes: Uint8Array, edit: (sheet: string) => string = (s) => s): Uint8Array {
  const parts = unzipSync(bytes);
  const shared: string[] = [];
  for (const path of Object.keys(parts).filter((p) => p.startsWith('xl/worksheets/sheet'))) {
    let xml = strFromU8(parts[path]!).replace(/<c r="([A-Z]+\d+)" s="(\d+)" t="inlineStr"><is><t>([\s\S]*?)<\/t><\/is><\/c>/g,
      (_, ref: string, style: string, text: string) => `<c r="${ref}" s="${style}" t="s"><v>${shared.push(text) - 1}</v></c>`);
    if (path.endsWith('sheet1.xml')) xml = edit(xml);
    parts[path] = strToU8(xml);
  }
  parts['xl/sharedStrings.xml'] = strToU8(`<sst>${shared.map((t) => `<si><t>${t}</t></si>`).join('')}</sst>`);
  return zipSync(parts);
}

describe('Excel Terrain', () => {
  it('[FILE-43] resolves inclusive load region labels against the template origin', () => {
    const { template } = makeState(24, 24);
    template.chunkGrid = { origin: { x: -3, y: -5 }, columns: 3, rows: 2 };
    expect(excelMapRange(template, ' b2 ', 'a1')).toEqual({ x: -3, y: -5, width: 32, height: 32 });
    expect(excelMapRange(template, '', '')).toEqual({ x: -3, y: -5, width: 48, height: 32 });
    expect(excelMapRange(template, 'A4', 'B2')).toBeNull();
  });

  it('[FILE-45] names a range framed on the map by its first and last load regions', () => {
    const { template } = makeState(24, 24);
    template.chunkGrid = { origin: { x: -3, y: -5 }, columns: 3, rows: 2 };
    const frame = excelMapRange(template, 'B3', 'A2')!;
    expect(rangeLabels(template, frame)).toEqual({ from: 'A2', to: 'B3' });
    expect(excelMapRange(template, ...Object.values(rangeLabels(template, frame)!) as [string, string])).toEqual(frame);
    expect(rangeLabels(template, { x: -40, y: -5, width: 16, height: 16 })).toBeNull();
  });

  it('[FILE-43] paints the whole map\'s picture within what the device\'s canvas can hold, at one scale', () => {
    const scales: [number, number][] = [];
    const draw = () => undefined;
    const context = { fillRect: draw, strokeRect: draw, fillText: draw, setLineDash: draw, save: draw, restore: draw, beginPath: draw,
      moveTo: draw, lineTo: draw, stroke: draw, scale: (x: number, y: number) => { scales.push([x, y]); } };
    const canvas = { width: 0, height: 0, getContext: () => context } as unknown as HTMLCanvasElement;
    const whole = { x: 0, y: 0, width: HEXIA.width, height: HEXIA.height };
    // A phone browser's ceiling: 4096 px a side and their square in all.
    const phone = { maxDim: 4096, maxArea: 4096 * 4096 };
    expect(paintExcelMap(canvas, createGridState(HEXIA), whole, { words, credit }, phone)).toBe(true);
    expect(canvas.width).toBeLessThanOrEqual(phone.maxDim);
    expect(canvas.height).toBeLessThanOrEqual(phone.maxDim);
    expect(canvas.width * canvas.height).toBeLessThanOrEqual(phone.maxArea);
    expect(scales).toHaveLength(1);
    expect(scales[0]![0]).toBeLessThan(1);
    expect(scales[0]![0]).toBeCloseTo(scales[0]![1], 2);

    // A desktop's ceiling holds the picture whole.
    const whole28 = { width: 0, height: 0, getContext: () => context } as unknown as HTMLCanvasElement;
    paintExcelMap(whole28, createGridState(HEXIA), whole, { words, credit }, { maxDim: 16384, maxArea: 16384 * 16384 });
    expect(whole28.width).toBeGreaterThan(HEXIA.width * 28);
    expect(scales).toHaveLength(1);
  });

  it('[FILE-44] imports the terrain it exported, with the map\'s title and description', async () => {
    const { state, cells } = terrainMap();
    const blob = createExcelMap(state, excelMapRange(HEXIA, '', '')!, { words, credit });
    const { state: imported } = terrainSheetMap(readTerrainSheet(await bytesOf(blob)));
    expect(imported.template.id).toBe('hexia');
    expect(cells.map((c) => surface(imported, c))).toEqual(cells.map((c) => surface(state, c)));
    expect(cells.some((c) => surface(state, c) === `${TerrainType.Water}@1`)).toBe(true);
    expect(imported.notes).toEqual({ title: 'Harbor town', description: 'Cliffs by the bay' });
  });

  it('[FILE-44] imports land or water typed over a square in a spreadsheet app and saved again', async () => {
    const { state, cells } = terrainMap();
    const frame = excelMapRange(HEXIA, '', '')!;
    const exported = await bytesOf(createExcelMap(state, frame, { words, credit }));
    const sheet = readTerrainSheet(exported);
    const at = cells.find((c) => surface(state, c) === `${TerrainType.Mountain}@3`)!;
    const [left, top] = gridAnchor(exported);
    const ref = `${columnName(left + at[0] - sheet.x)}${top + at[1] - sheet.y}`;
    const typed = savedAgain(exported, (xml) => xml.replace(new RegExp(`<c r="${ref}" s="(\\d+)"><v>4</v></c>`), `<c r="${ref}" s="$1"><v>6</v></c>`));
    const { state: imported } = terrainSheetMap(readTerrainSheet(typed));
    expect(surface(imported, at)).toBe(`${TerrainType.Mountain}@5`);
    const water = savedAgain(exported, (xml) => xml.replace(new RegExp(`<c r="${ref}" s="(\\d+)"><v>4</v></c>`), `<c r="${ref}" s="$1" t="inlineStr"><is><t>~2</t></is></c>`));
    expect(surface(terrainSheetMap(readTerrainSheet(water)).state, at)).toBe(`${TerrainType.Water}@1`);
  });

  it('[FILE-44] opens a workbook of a range cut through a mountain and a raised pond with nothing to repair', async () => {
    const { state, cells } = terrainMap();
    const [cx, cy] = cells[Math.floor(cells.length / 2)]!;
    const labels = rangeLabels(HEXIA, { x: cx, y: cy, width: 1, height: 1 })!;
    const frame = excelMapRange(HEXIA, labels.from, labels.to)!;
    const inside = cells.filter(([x, y]) => x >= frame.x && x < frame.x + frame.width && y >= frame.y && y < frame.y + frame.height);
    expect(inside.length).toBeLessThan(cells.length);
    const { state: imported } = terrainSheetMap(readTerrainSheet(await bytesOf(createExcelMap(state, frame, { words, credit }))));
    expect(inside.filter((c) => surface(imported, c) !== surface(state, c)).map((c) => `${c} ${surface(state, c)}->${surface(imported, c)}`)).toEqual([]);
    expect(isLegalMap(imported, createDefaultRegistry())).toBe(true);
  });

  it('[FILE-44] opens a terrain sheet from the import window, and refuses a workbook that is none', async () => {
    const { state } = terrainMap();
    const blob = createExcelMap(state, excelMapRange(HEXIA, '', '')!, { words, credit });
    const inspection = await inspectImportFile(new File([blob], 'harbor.xlsx'), 'harbor.xlsx');
    expect(inspection.status).toBe('ready');
    if (inspection.status === 'ready') expect(inspection.preview.source).toBe('sheet');

    const plain = zipSync({ 'xl/workbook.xml': strToU8('<workbook><sheets/></workbook>') });
    expect(await inspectImportFile(new File([plain], 'budget.xlsx'), 'budget.xlsx')).toMatchObject({ status: 'failed', code: 'malformed', source: 'sheet' });
    const parts = unzipSync(await bytesOf(blob));
    parts['xl/worksheets/sheet2.xml'] = strToU8(strFromU8(parts['xl/worksheets/sheet2.xml']!).replace(/<c r="B2" s="0"><v>1<\/v><\/c>/, '<c r="B2" s="0"><v>99</v></c>'));
    expect(await inspectImportFile(new File([zipSync(parts)], 'newer.xlsx'), 'newer.xlsx')).toMatchObject({ status: 'failed', code: 'future-version' });
  });
});

/** The grid's first square as the Info sheet states it: its column index and its row number. */
function gridAnchor(bytes: Uint8Array): [number, number] {
  const info = strFromU8(unzipSync(bytes)['xl/worksheets/sheet2.xml']!);
  const [, letters, row] = /<t>grid<\/t><\/is><\/c><c [^>]*><is><t>([A-Z]+)(\d+)<\/t>/.exec(info)!;
  return [[...letters!].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1, Number(row)];
}

function columnName(index: number): string {
  let name = '';
  for (let i = index; i >= 0; i = Math.floor(i / 26) - 1) name = String.fromCharCode(65 + (i % 26)) + name;
  return name;
}
