/**
 * A raised pool beside a mountain meets the mountain's side wall in one vertical plane. A water face
 * drawn in that plane fights the opaque wall for depth, so the wall flickers with cascade streaks as
 * the camera moves; the mountain's side alone stands there.
 */
import { describe, expect, it } from 'vitest';
import { buildTerrainMeshes } from '../../../_support/terrain-meshes';
import type { MeshData } from '../../../../view/map3d/geometry/types';
import { layerToY } from '../../../../view/map3d/geometry/coords';
import { TerrainType, type GridState } from '../../../../core/model/types';
import { makeState, setTerrain } from '../../../_support/map-state';

type V = readonly [number, number, number];

function triangles(m: MeshData): V[][] {
  const at = (i: number): V => [m.positions[i * 3]!, m.positions[i * 3 + 1]!, m.positions[i * 3 + 2]!];
  const out: V[][] = [];
  for (let k = 0; k < m.index.length; k += 3) out.push([at(m.index[k]!), at(m.index[k + 1]!), at(m.index[k + 2]!)]);
  return out;
}

/** The axis (0 for x, 2 for z) and value of the vertical axis-aligned plane a triangle lies in, or null. */
function wallPlane(t: V[]): { axis: 0 | 2; value: number } | null {
  for (const axis of [0, 2] as const) if (t.every((p) => Math.abs(p[axis] - t[0]![axis]) < 1e-6)) return { axis, value: t[0]![axis] };
  return null;
}

/** Whether the point (u, y) lies inside triangle `t` projected onto the plane's (other axis, y) coordinates. */
function inside(t: V[], axis: 0 | 2, u: number, y: number): boolean {
  const other = axis === 0 ? 2 : 0;
  const [a, b, c] = t.map((p) => [p[other], p[1]] as const) as [readonly [number, number], readonly [number, number], readonly [number, number]];
  const side = (p: readonly [number, number], q: readonly [number, number]) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (u - p[0]);
  const d1 = side(a, b), d2 = side(b, c), d3 = side(c, a);
  const eps = -1e-9;
  return (d1 >= eps && d2 >= eps && d3 >= eps) || (d1 <= -eps && d2 <= -eps && d3 <= -eps);
}

/** Water and waterfall triangles whose centre lies on a mountain wall in the same plane. */
function waterOnMountainWalls(state: GridState): { centre: V }[] {
  const meshes = buildTerrainMeshes(state);
  const walls = triangles(meshes.solid).map((t) => ({ t, plane: wallPlane(t) })).filter((w) => w.plane);
  const hits: { centre: V }[] = [];
  for (const t of [...triangles(meshes.water), ...triangles(meshes.fall)]) {
    const plane = wallPlane(t);
    if (!plane) continue;
    const centre: V = [0, 1, 2].map((i) => (t[0]![i]! + t[1]![i]! + t[2]![i]!) / 3) as unknown as V;
    const u = plane.axis === 0 ? centre[2] : centre[0];
    if (walls.some((w) => w.plane!.axis === plane.axis && Math.abs(w.plane!.value - plane.value) < 1e-6 && inside(w.t, plane.axis, u, centre[1]))) {
      hits.push({ centre });
    }
  }
  return hits;
}

/** A pool of `pool` tiers in cells (2,2) and (3,2), with a mountain of `mountain` tiers in the row below it;
 *  a rounded pool has its far corner cut. */
function poolBeside(pool: number, mountain: number, rounded = false): GridState {
  const s = makeState(6, 6) as GridState;
  for (const [x, y] of [[2, 3], [3, 3]] as const) setTerrain(s, x, y, TerrainType.Mountain, mountain);
  for (const [x, y] of [[2, 2], [3, 2]] as const) setTerrain(s, x, y, TerrainType.Water, pool);
  if (rounded) s.cells[2]![3]!.terrain!.corners = ['square', 'fan', 'square', 'square'];
  return s;
}

describe('a raised pool beside a mountain', () => {
  it.each([[2, 2, false], [2, 3, false], [1, 2, false], [3, 1, false], [2, 2, true], [3, 1, true]])(
    'draws no water face on the side of the mountain (pool %i, mountain %i, rounded %s)', (pool, mountain, rounded) => {
      expect(waterOnMountainWalls(poolBeside(pool, mountain, rounded))).toEqual([]);
    });

  it('keeps the waterfall where the pool stands above the mountain beside it', () => {
    const fall = buildTerrainMeshes(poolBeside(3, 1)).fall;
    const z = Math.max(...triangles(fall).flat().map((p) => p[2]));
    const onEdge = triangles(fall).filter((t) => t.every((p) => Math.abs(p[2] - z) < 1e-6)).flat().map((p) => p[1]);
    expect(Math.min(...onEdge)).toBeCloseTo(layerToY(1));
    expect(Math.max(...onEdge)).toBeGreaterThan(layerToY(2));
  });
});
