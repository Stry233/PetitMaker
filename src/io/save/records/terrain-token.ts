// A save cell's token: its terrain's text (`core/model/terrain-text.ts`), or `_` for none.
import type { MacroCell, TerrainCell } from '../../../core/model/types';
import type { CellZone } from '../../../core/game/zones';
import { NO_TERRAIN_TOKEN, parseTerrain, terrainToken } from '../../../core/model/terrain-text';

export function cellToToken(cell: MacroCell): string {
  if (!cell.terrain) return NO_TERRAIN_TOKEN;
  return terrainToken(cell.terrain);
}

export function tokenToCell(token: string, zone: CellZone): MacroCell {
  if (token === NO_TERRAIN_TOKEN) {
    return { zone, terrain: null };
  }

  let terrain: TerrainCell | null = null;

  for (const part of token.split('+')) {
    if (part.startsWith('t')) {
      terrain = parseTerrain(part);
    }
    // Obsolete corner (`c`) and road (`r`) tokens are accepted but ignored.
  }

  return { zone, terrain };
}
