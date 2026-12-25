/**
 * The terrain sheet: a workbook whose grid holds one square per terrain cell, written by
 * `export/run/excel-map.ts` and read back by `import/terrain-sheet.ts`. What a reader needs it reads from
 * square values and the Info sheet's rows, never from fills or borders, so a sheet edited and saved
 * again in a spreadsheet app still imports. A file in circulation keeps importing: a version only adds.
 */
import { isCustomTemplate } from '../../core/model/planet/planet';
import type { MapTemplate } from '../../core/model/types';
import { serializeTemplate } from './planet-codec';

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
  /** A custom planet's record over rows `planet record 1`, `planet record 2` and on (`planetRecordRows`). */
  planetRecord: 'planet record',
} as const;

/** The characters a record row holds, below the 32,767 a spreadsheet cell takes. */
const RECORD_ROW_LENGTH = 32_000;
/** The record rows a reader joins at most, past what the largest planet writes. */
const PLANET_RECORD_MAX_ROWS = 64;

/** The Info rows that carry a custom planet whole, so the workbook opens where the planet is not
 *  installed: `serializeTemplate` as JSON with every whitespace character escaped, since a reader
 *  trims each cell, cut into numbered rows. None for a built-in planet. */
export function planetRecordRows(template: MapTemplate): [string, string][] {
  if (!isCustomTemplate(template)) return [];
  const json = JSON.stringify(serializeTemplate(template)).replace(/\s/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const rows: [string, string][] = [];
  for (let at = 0; at < json.length; at += RECORD_ROW_LENGTH) rows.push([`${INFO.planetRecord} ${rows.length + 1}`, json.slice(at, at + RECORD_ROW_LENGTH)]);
  return rows;
}

/** The record `planetRecordRows` wrote, joined from the Info rows `info` reads; null where there is none. */
export function joinPlanetRecord(info: (key: string) => string | undefined): string | null {
  let record = '';
  for (let row = 1; row <= PLANET_RECORD_MAX_ROWS; row++) {
    const part = info(`${INFO.planetRecord} ${row}`);
    if (!part) break;
    record += part;
  }
  return record || null;
}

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
