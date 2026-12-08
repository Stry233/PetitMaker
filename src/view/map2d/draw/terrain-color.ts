/** The 2D renderer's terrain and zone colours as PixiJS numbers (`shared/terrain/palette.ts`). */
import { TerrainType } from '../../../core/model/types';
import type { CellZone } from '../../../core/game/zones';
import { WATER, elevationColor, zoneColorOf } from '../../shared/terrain/palette';

/** A PixiJS-compatible numeric colour for a terrain type at an elevation; 0 where the type draws
 *  nothing of its own, or the elevation is past the ramp. */
export function getTerrainColor(type: TerrainType, elevation: number): number {
  if (type === TerrainType.Water) return WATER.num;
  if (type === TerrainType.Mountain) return elevationColor(elevation)?.num ?? 0;
  return 0;
}

/** A PixiJS-compatible numeric colour for a zone; 0 for a zone with no colour of its own. */
export function getZoneColor(zone: CellZone): number {
  return zoneColorOf(zone)?.num ?? 0;
}
