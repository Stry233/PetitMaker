/**
 * Every field of a map cell survives each wire it crosses: the worker wire, the save token and the
 * share codec. `FULL_TERRAIN` must name every `TerrainCell` field, so a new field fails to compile
 * here until each path is checked.
 */
import { describe, expect, it } from 'vitest';
import { TerrainType, type MacroCell, type TerrainCell } from '../../../core/model/types';
import { CellZone } from '../../../core/game/zones';
import { sameTerrain } from '../../../core/model/grid-model';
import { decodeCells, encodeCells } from '../../../tools/generation/run/grid-wire';
import { parseTerrain, terrainToken } from '../../../core/model/terrain-text';
import { parseToken, tokenOf } from '../../../io/share/codec/grid-io';

const FULL_TERRAIN = {
  type: TerrainType.Mountain, elevation: 3, corners: ['fan', 'square', 'tri-NE', 'empty'], patchOnly: true, patchBase: 2,
} satisfies Required<TerrainCell>;
const FULL_CELL = { zone: CellZone.Boundary, under: CellZone.Beach, terrain: FULL_TERRAIN } satisfies Required<MacroCell>;

/** One cell differing from `FULL_CELL` in each field. */
const VARIANTS: Record<string, MacroCell> = {
  zone: { ...FULL_CELL, zone: CellZone.Void },
  under: { zone: FULL_CELL.zone, terrain: FULL_TERRAIN },
  type: { ...FULL_CELL, terrain: { ...FULL_TERRAIN, type: TerrainType.Water } },
  elevation: { ...FULL_CELL, terrain: { ...FULL_TERRAIN, elevation: 4 } },
  corners: { ...FULL_CELL, terrain: { ...FULL_TERRAIN, corners: ['square', 'square', 'tri-NE', 'empty'] } },
  patchOnly: { ...FULL_CELL, terrain: { ...FULL_TERRAIN, patchOnly: false } },
  patchBase: { ...FULL_CELL, terrain: { ...FULL_TERRAIN, patchBase: 1 } },
};

describe('a map cell crossing every copy and wire', () => {
  it('carries every field but the session-only ground under a rim across the worker wire', () => {
    const back = decodeCells(encodeCells([[FULL_CELL]], 1, 1))[0]?.[0];
    const { under: _under, ...rest } = FULL_CELL;
    expect(back).toEqual(rest);
  });

  it('tells two terrains apart by every terrain field', () => {
    for (const field of ['type', 'elevation', 'corners', 'patchOnly', 'patchBase']) {
      expect(sameTerrain(FULL_TERRAIN, VARIANTS[field]!.terrain, { patchOnly: 'exact' }), field).toBe(false);
    }
  });

  it('round-trips a patch cell through the save token and the share codec', () => {
    const token = terrainToken(FULL_TERRAIN);
    expect(parseTerrain(token)).toEqual(FULL_TERRAIN);
    expect(tokenOf(parseToken(token))).toBe(token);
  });
});
