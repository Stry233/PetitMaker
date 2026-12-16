/**
 * The top of the solid ground a wall stands against: a cell's own mass, and, where a waterfall's lip
 * stands back from its cell's side, the floor of the recess that leaves. The water and the ground
 * beside it both mesh from these readings. No three.js.
 */
import { TerrainType, type GridState } from '../../../../core/model/types';
import { getCell } from '../../../../core/model/grid-model';
import { solidTopOf } from '../../../../core/domain/terrain/terrain-surface';
import { waterfallFacesAt } from '../../../../core/domain/terrain/waterfall-geometry';
import { DIR_OFFSETS } from '../../../../core/grid/directions';
import { WATER_RECESS } from '../coords';
import type { Region } from './terrain-geometry';

/** A waterfall's face stands this far inside its cliff, as water lies below its banks. */
const FALL_RECESS = WATER_RECESS;

/** The top of the solid ground in the cell at (x, y), or 0 if none: a mountain's mass, or under water
 *  the ground it was dug from, one layer below the water. */
export function massTop(state: GridState, x: number, y: number): number {
  const t = getCell(state.cells, x, y)?.terrain;
  if (!t) return 0;
  if (t.type === TerrainType.Mountain) return solidTopOf(t, TerrainType.Mountain);
  return t.type === TerrainType.Water ? Math.max(0, solidTopOf(t, TerrainType.Water) - 1) : 0;
}

/** Which sides of the water cell at (x, y) pour as waterfalls, asked by the offset to the cell a side
 *  faces; the faces are read once, when first asked. */
export function fallSides(state: GridState, x: number, y: number): (dx: number, dy: number) => boolean {
  let flows: { dx: number; dy: number }[] | null = null;
  return (dx, dy) => {
    flows ??= waterfallFacesAt(state, x, y).map((face) => DIR_OFFSETS[face.flowDirection]);
    return flows.some((f) => f.dx === dx && f.dy === dy);
  };
}

/** How far the lip of the square, raised water cell at (x, y) stands back from the cell's side facing
 *  (dx, dy): `FALL_RECESS` where that side pours, else nothing. A fall onto ground-level water keeps
 *  to its cell's side, since the land slab under its lip is not cut. */
export function fallRecess(r: Pick<Region, 'state' | 'beds'>, x: number, y: number, dx: number, dy: number): number {
  if (!r.beds) return 0;
  const t = getCell(r.state.cells, x, y)?.terrain;
  if (!t || t.type !== TerrainType.Water || t.patchOnly || t.elevation < 1 || t.corners?.some((c) => c !== 'square')) return 0;
  const front = getCell(r.state.cells, x + dx, y + dy)?.terrain;
  if (front?.type === TerrainType.Water && solidTopOf(front, TerrainType.Water) < 1) return 0;
  return fallSides(r.state, x, y)(dx, dy) ? FALL_RECESS : 0;
}

/** Where the side of the cell at (x, y) facing (dx, dy) stands beside the recess of a waterfall of the
 *  cell there, which pours along that side: each stretch from `from` to `to` along the side, in cells
 *  from its low end, with the layer of the recess's floor, the ground its waterfall lands on. */
export function recessesBeside(
  r: Pick<Region, 'state' | 'beds'>, x: number, y: number, dx: number, dy: number,
): { from: number; to: number; floor: number }[] {
  const nx = x + dx, ny = y + dy;
  const out: { from: number; to: number; floor: number }[] = [];
  for (const sign of [-1, 1]) {
    const px = dx !== 0 ? 0 : sign, py = dy !== 0 ? 0 : sign;
    const d = fallRecess(r, nx, ny, px, py);
    if (d > 0) out.push({ from: sign < 0 ? 0 : 1 - d, to: sign < 0 ? d : 1, floor: massTop(r.state, nx + px, ny + py) });
  }
  return out;
}
