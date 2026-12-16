/**
 * The faces of still water and of the ground under it: a pool's rim and still sides, its bed and the
 * walls of its basin. A cut's backing and the water emitter both draw with these. No three.js.
 */
import { getCell } from '../../../../core/model/grid-model';
import type { Pt } from '../../../shared/terrain/quadrant-poly';
import { GROUND_SLAB_Y, ROAD_DECAL_LIFT, layerToY, surfaceY, waterSurfaceY } from '../coords';
import { RAISED_WATER_OPACITY, WATER_OPACITY, basinWallColor, bedColor, terrainColor, zoneColor, waterColor, type Rgb } from '../../draw/palette';
import type { MeshData } from '../types';
import { quad } from '../mesh-emit';
import type { CellAt, Region } from './terrain-geometry';

/** A still vertical water face over `edge` (its two ends as x, z) from `bottom` to `top`. */
export function rimFace(m: MeshData, edge: readonly [Pt, Pt], bottom: number, top: number, col: Rgb): void {
  const [b1, b2] = edge;
  if (top <= bottom) return;
  quad(m, [[b1[0], bottom, b1[1]], [b2[0], bottom, b2[1]], [b2[0], top, b2[1]], [b1[0], top, b1[1]]], col);
}

/** The top of the ground under water standing at `tier`: the layer below it. Ground-level water has
 *  no bed of its own; the land slab is cut for it. */
export function bedY(tier: number): number {
  return tier >= 1 ? surfaceY(tier - 1) : waterSurfaceY(0);
}

/** Where the bed of water one layer above the ground is drawn: just over the land slab it lies on. */
const SLAB_BED_Y = GROUND_SLAB_Y + ROAD_DECAL_LIFT;

/** Marks the water vertices from `from` on as the surface of a raised body, clearer than the rest of
 *  the water material, so its bed shows through; the vertices before them keep the material's opacity. */
export function clearSurface(m: MeshData, from: number): void {
  const alpha = (m.alpha ??= []);
  while (alpha.length < from) alpha.push(1);
  for (const n = m.positions.length / 3; alpha.length < n;) alpha.push(RAISED_WATER_OPACITY / WATER_OPACITY);
}

/** Gives every vertex of a mesh that carries an alpha its own. */
export function sealAlpha(m: MeshData): MeshData {
  if (m.alpha) for (const n = m.positions.length / 3; m.alpha.length < n;) m.alpha.push(1);
  return m;
}

/** One wall of the basin raised water at `tier` lies in: the ground under the surface along `edge`,
 *  from the bed up to the surface, seen from the point `inside`. It stands in the plane of the bank
 *  it covers and shows over it (`draw/depth-rank.ts:UNDER_RANK`), so it ends where the bank's wall
 *  ends and no lit ground shows past it. Unlit like the bed, so no bank under water goes dark. */
export function basinWall(r: Region, edge: readonly [Pt, Pt], inside: Pt, tier: number): void {
  let [a, b] = edge;
  if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-8) return;
  // Its normal points to `inside`, the side it is seen from, where it ranks over the bank's wall however that is wound.
  if ((b[1] - a[1]) * (inside[0] - a[0]) - (b[0] - a[0]) * (inside[1] - a[1]) > 0) [a, b] = [b, a];
  const lo = bedY(tier), hi = waterSurfaceY(tier);
  quad(r.under, [[a[0], lo, a[1]], [b[0], lo, b[1]], [b[0], hi, b[1]], [a[0], hi, a[1]]], basinWallColor());
}

/** The middle of a polygon's points. */
export function middleOf(poly: readonly Pt[]): Pt {
  let x = 0, z = 0;
  for (const p of poly) { x += p[0]; z += p[1]; }
  return [x / poly.length, z / poly.length];
}

/** The bed of water standing at `tier` (one or higher) in the cell `at`: its height, the colour of
 *  the ground it is, the layer below or the cell's own ground, for its walls, and the bed's own colour. */
export function bedUnder(r: Region, at: CellAt, tier: number): { y: number; col: Rgb; cap: Rgb } {
  const col = tier >= 2 ? terrainColor(tier - 1) : zoneColor(getCell(r.state.cells, at.x, at.y)!.zone);
  return { y: tier >= 2 ? layerToY(tier - 1) : SLAB_BED_Y, col, cap: bedColor() };
}

/** A still side of raised water over `edge` from `bottom`, its bed, to `top`, its surface: one flat face of the water, as clear as the surface. */
export function stillSide(r: Region, edge: readonly [Pt, Pt], bottom: number, top: number): void {
  const from = r.water.positions.length / 3;
  rimFace(r.water, edge, bottom, top, waterColor());
  clearSurface(r.water, from);
}
