/**
 * The walking world of a spec world, as the 3D view's walking views read it: the map's own ground
 * and crossings, and for an object the shapes a test says it is drawn as, since the models
 * themselves are the 3D view's.
 */
import type { MacroCoord, PlacedObject } from '../../../core/model/types';
import { CHARACTER, TERRAIN_GRID } from '../../../core/game/profile';
import { cellCornerWorld } from '../../../view/map3d/geometry/coords';
import type { Place, WalkWorld } from '../../../view/map3d/geometry/walk/walk';
import type { PlacedShape } from '../../../view/map3d/geometry/walk/walk-shapes';
import { footprintOf, walkWorldOf } from '../../../view/map3d/geometry/walk/walk-world';
import type { SpecWorld } from '../_world';

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** A box drawn in the world from corner `lo` to corner `hi`, each x, y (up), z. */
export function box(lo: readonly [number, number, number], hi: readonly [number, number, number]): PlacedShape {
  const corner = (i: number): number[] => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
  const positions = Array.from({ length: 8 }, (_, i) => corner(i)).flat();
  const index = [0, 1, 3, 0, 3, 2, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 3, 7, 1, 7, 5];
  return { source: { positions, index }, matrix: IDENTITY };
}

/** An object's footprint in the world, with its middle and the ground under it. */
export interface Footprint { minX: number; maxX: number; minZ: number; maxZ: number; midX: number; midZ: number; ground: number }

/** What an object is drawn as, given its footprint. */
export type Drawn = (obj: PlacedObject, at: Footprint) => PlacedShape[];

/** A tree: a trunk over the middle of its footprint under a canopy wider than the footprint. */
export function treeShape({ midX, midZ, ground: g }: Footprint): PlacedShape[] {
  return [box([midX - 0.3, g, midZ - 0.3], [midX + 0.3, g + 2.6, midZ + 0.3]), box([midX - 1.4, g + 2.6, midZ - 1.4], [midX + 1.4, g + 4, midZ + 1.4])];
}

/** The walking world of `w` as it stands now; objects draw what `drawn` says, nothing by default,
 *  and the objects `hall` names are large enough to be gone into. */
export function walkingWorld(w: SpecWorld, drawn: Drawn = () => [], hall: (obj: PlacedObject) => boolean = () => false): WalkWorld {
  const halls = [...w.state.objects.values()].filter(hall).map((obj) => footprint(w, obj.id));
  return walkWorldOf(w.state, (obj) => drawn(obj, footprint(w, obj.id)), halls);
}

/** The footprint of the placed object `id` in the world, with its middle and the ground there. */
export function footprint(w: SpecWorld, id: string): Footprint {
  const fp = footprintOf(w.state, w.object(id)!), midX = (fp.minX + fp.maxX) / 2, midZ = (fp.minZ + fp.maxZ) / 2;
  return { ...fp, midX, midZ, ground: walkWorldOf(w.state, () => []).groundAt(midX, midZ)?.h ?? 0 };
}

/** The point of the world at the middle of terrain cell `c`, or `fx` and `fy` of the way across it. */
export function pointOf(w: SpecWorld, c: MacroCoord, fx = 0.5, fy = 0.5): { x: number; z: number } {
  const { width, height } = w.state.template;
  const corner = cellCornerWorld(c.x, c.y, width, height, TERRAIN_GRID);
  return { x: corner.x + fx, z: corner.z + fy };
}

/** The place a character stands at the middle of terrain cell `c`; fails where it cannot stand. */
export function standing(world: WalkWorld, w: SpecWorld, c: MacroCoord, fx = 0.5, fy = 0.5): Place {
  const { x, z } = pointOf(w, c, fx, fy);
  const floor = world.standFresh(x, z);
  if (!floor) throw new Error(`a character cannot stand at cell ${c.x},${c.y}`);
  return { x, y: floor.y, z };
}

/** A walk of `cells` from `from` heading (dx, dz), taken in frames of a sixtieth of a second's
 *  walk as the view takes it; a jump lands on its far bank and the walk goes on from there. */
export function walked(world: WalkWorld, from: Place, [dx, dz]: readonly [number, number], cells: number): { at: Place; jumps: number; path: Place[] } {
  const len = Math.hypot(dx, dz), stride = CHARACTER.walkSpeed / 60;
  let at = from, jumps = 0;
  const path = [from];
  for (let gone = 0; gone < cells; gone += stride) {
    const step = world.walk(at, dx / len, dz / len, stride);
    at = step.at;
    if (step.jump) { at = step.jump; jumps++; }
    path.push(at);
  }
  return { at, jumps, path };
}
