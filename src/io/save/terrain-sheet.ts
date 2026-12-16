/**
 * The terrain sheet: a workbook whose grid holds one square per terrain cell, written by
 * `export/run/excel-map.ts` and read back by `import/terrain-sheet.ts`. What a reader needs it reads from
 * square values and the Info sheet's rows, never from fills or borders, so a sheet edited and saved
 * again in a spreadsheet app still imports. A file in circulation keeps importing: a version only adds.
 */

export const TERRAIN_SHEET_FORMAT = 'petitmaker-terrain';
export const TERRAIN_SHEET_VERSION = 1;

/** The Info sheet's rows, one key in column A and its value in column B. */
export const INFO = {
  format: 'format',
  version: 'version',
  planet: 'planet',
  /** The grid's first terrain cell on the map, in terrain cells. */
  x: 'x',
  y: 'y',
  columns: 'columns',
  rows: 'rows',
  /** The grid's sheet by name, and its first square. */
  sheet: 'sheet',
  grid: 'grid',
  title: 'title',
  description: 'description',
  /** What the map's provenance badge states, comma-separated kinds; absent for a map made by hand or a hidden badge. */
  source: 'source',
} as const;

/** Leads a water square's value; land is a bare number. */
export const WATER_MARK = '~';
/** Follow a water square's height where a waterfall falls from it, one per direction. */
export const FALL_MARKS = { north: '▲', south: '▼', east: '▶', west: '◀' } as const;

/** A square as it imports: land or water at a layer as the game counts layers (the ground is 1). */
export interface TerrainSquare { water: boolean; layer: number }

/** A square's value: land is its layer as a number, water the mark, the layer and its falls. */
export function squareValue({ water, layer }: TerrainSquare, falls = ''): number | string {
  return water ? `${WATER_MARK}${layer}${falls}` : layer;
}

const FALLS = new RegExp(`[${Object.values(FALL_MARKS).join('')}\\s]`, 'g');

/** A square's value read back: null for a blank square, which leaves the map as it is, and
 *  `undefined` for one that reads as neither land nor water. */
export function readSquare(value: string): TerrainSquare | null | undefined {
  const text = value.replace(FALLS, '');
  if (text === '') return null;
  const match = /^(~?)(\d{1,2})$/.exec(text);
  return match ? { water: match[1] === WATER_MARK, layer: Number(match[2]) } : undefined;
}
