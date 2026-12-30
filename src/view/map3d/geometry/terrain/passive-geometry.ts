/**
 * Pure geometry for the 3D layer numbers: the marks both views draw (`shared/terrain/number-marks.ts`),
 * each lying on the surface of the cell it belongs to, a hair over the roads.
 */
import { gridOffset } from '../../../../core/grid/grid-convert';
import { TERRAIN_GRID } from '../../../../core/game/profile';
import type { MapTemplate } from '../../../../core/model/types';
import { isWaterSurface, surfaceLayer } from '../../../shared/terrain/number-cells';
import type { NumberMarks } from '../../../shared/terrain/number-marks';
import { mapCenterOffset, surfaceY, waterSurfaceY } from '../coords';

const NUMBER_LIFT = 0.03;

/** The world position of every corner of `marks`, and its place in the atlas with v upward, as three samples. */
export function numberMarkGeometry({ count, corners, uvs, surfaces }: NumberMarks, template: MapTemplate): { positions: Float32Array; uvs: Float32Array } {
  const off = mapCenterOffset(template.width, template.height), shift = gridOffset(TERRAIN_GRID);
  const positions = new Float32Array(count * 12), flipped = Float32Array.from(uvs, (v, i) => (i % 2 ? 1 - v : v));
  for (let i = 0; i < count; i++) {
    const surface = surfaces[i]!, layer = Math.max(0, surfaceLayer(surface));
    const y = (surface >= 0 && isWaterSurface(surface) ? waterSurfaceY(layer) : surfaceY(layer)) + NUMBER_LIFT;
    for (let c = 0; c < 4; c++) {
      positions[12 * i + 3 * c] = corners[8 * i + 2 * c]! - off.x + shift.x;
      positions[12 * i + 3 * c + 1] = y;
      positions[12 * i + 3 * c + 2] = corners[8 * i + 2 * c + 1]! - off.z + shift.y;
    }
  }
  return { positions, uvs: flipped };
}
