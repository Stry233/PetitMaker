/**
 * The Excel Terrain workbooks already in players' hands. `fixtures/terrain-sheets/` holds one fixture
 * for each published release that exported them: the workbooks that release's own writer wrote of one
 * set of seed maps (a whole map with its title and description, one load region of it, and one load
 * region with inland water shown as land and dashed region boundaries), each with what that
 * release's own reader read from it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { TerrainType } from '../../../core/model/types';
import { readTerrainSheet, terrainSheetMap } from '../../../io/import/terrain-sheet';
import { terrainSheetReading, type TerrainSheetReading } from '../../_support/terrain-sheet-reading';

interface Fixture { release: string; workbooks: Record<string, { xlsx: string; reading: TerrainSheetReading }> }

const DIR = join(import.meta.dirname, '..', '..', 'fixtures', 'terrain-sheets');
/** The releases' fixtures, oldest first. */
const fixtures = readdirSync(DIR).filter((name) => /^\d+\.\d+\.\d+\.json\.gz$/.test(name)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  .map((name) => JSON.parse(gunzipSync(readFileSync(join(DIR, name))).toString('utf8')) as Fixture);
/** A reading as a fixture holds one: what JSON keeps of it. */
const asJson = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

describe('Excel Terrain workbooks the releases wrote', () => {
  it('holds every published release that exported them', () => {
    expect(fixtures.map((f) => f.release)).toEqual(['2.5.860', '2.5.882', '2.6.1578']);
  });

  const workbooks = fixtures.flatMap((f) => Object.entries(f.workbooks).map(([name, file]) => [f.release, name, file] as const));

  it.each(workbooks)('[FILE-09] the workbook %s wrote (%s) opens as the map that release opened it as', (_release, _name, file) => {
    const sheet = readTerrainSheet(new Uint8Array(Buffer.from(file.xlsx, 'base64')));
    expect(asJson(terrainSheetReading(sheet, terrainSheetMap(sheet).state, TerrainType.Water))).toEqual(file.reading);
  });
});
