/** Water above the ground as the 3D view builds it: one layer deep over solid ground, its waterfalls
 *  ending on what lies below them. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { buildTerrainMeshes } from '../../_support/terrain-meshes';
import { TerrainType, world, type SpecWorld } from '../_world';
import { brush, plateau } from '../editing/_editing';
import type { MacroCoord } from '../../../core/model/types';
import type { MeshData } from '../../../view/map3d/geometry/types';
import { TERRAIN_GRID } from '../../../core/game/profile';
import { WATER_RECESS, cellCornerWorld, layerToY, surfaceY, waterSurfaceY } from '../../../view/map3d/geometry/coords';
import { visibilityView } from '../../../view/map3d/geometry/terrain/visibility-view';
import { FALL_OPACITY, RAISED_WATER_OPACITY, WATER_OPACITY, basinWallColor, bedColor, waterColor } from '../../../view/map3d/draw/palette';

const shift = (c: MacroCoord, dx: number, dy: number): MacroCoord => ({ x: c.x + dx, y: c.y + dy });
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;

/** The corner of terrain cell `c` in the 3D view's space. */
function cornerOf(w: SpecWorld, c: MacroCoord): { x: number; z: number } {
  const { width, height } = w.state.template;
  return cellCornerWorld(c.x, c.y, width, height, TERRAIN_GRID);
}

/** The height of the highest level face of `mesh` over the middle of terrain cell `c`; null for none. */
function topOver(w: SpecWorld, mesh: MeshData, c: MacroCoord): number | null {
  const { x, z } = cornerOf(w, c);
  const px = x + 0.5, pz = z + 0.5;
  let top: number | null = null;
  for (let i = 0; i < mesh.index.length; i += 3) {
    const [a, b, d] = [0, 1, 2].map((k) => mesh.index[i + k]! * 3);
    const y = mesh.positions[a! + 1]!;
    if (!near(y, mesh.positions[b! + 1]!) || !near(y, mesh.positions[d! + 1]!)) continue;
    const side = (p: number, q: number): number =>
      (mesh.positions[q]! - mesh.positions[p]!) * (pz - mesh.positions[p + 2]!) - (mesh.positions[q + 2]! - mesh.positions[p + 2]!) * (px - mesh.positions[p]!);
    const s = [side(a!, b!), side(b!, d!), side(d!, a!)];
    if ((s.every((v) => v >= 0) || s.every((v) => v <= 0)) && (top === null || y > top)) top = y;
  }
  return top;
}

/** The lowest and highest point of `mesh` standing within terrain cell `c`'s square, its edges included. */
function reachIn(w: SpecWorld, mesh: MeshData, c: MacroCoord): [number, number] | null {
  const { x, z } = cornerOf(w, c);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const px = mesh.positions[i]!, pz = mesh.positions[i + 2]!;
    if (px < x - 0.1 || px > x + 1.1 || pz < z - 0.1 || pz > z + 1.1) continue;
    lo = Math.min(lo, mesh.positions[i + 1]!);
    hi = Math.max(hi, mesh.positions[i + 1]!);
  }
  return lo <= hi ? [lo, hi] : null;
}

describe('raised water in the 3D view', () => {
  spec('UI-100', 'a pond on a mountain top is one layer deep over the ground beneath it', () => {
    const w = world();
    const at = w.openGround(5, 5);
    plateau(w, at, 5, 5, 3);
    brush(w, { contentType: 'water', shape: 'rect' }).drag(shift(at, 1, 1), shift(at, 3, 3));
    const pond = shift(at, 2, 2);
    expect(w.terrainAt(pond)).toEqual({ type: TerrainType.Water, elevation: 3 });

    const meshes = buildTerrainMeshes(w.state);
    expect(topOver(w, meshes.water, pond), 'the surface').toBeCloseTo(waterSurfaceY(3));
    expect(topOver(w, meshes.under, pond), 'the ground under it').toBeCloseTo(layerToY(2));
    const banks = reachIn(w, meshes.solid, shift(at, 1, 1))!;
    expect(banks[0], 'no wall around the pond reaches below its bed').toBeCloseTo(layerToY(2));
    expect(meshes.fall.positions, 'a pond pours nowhere').toEqual([]);
  });

  spec('UI-100', 'the ground under a raised pond shows through it: a clear surface over an unlit bed and basin walls', () => {
    const w = world();
    const at = w.openGround(5, 5);
    plateau(w, at, 5, 5, 3);
    brush(w, { contentType: 'water', shape: 'rect' }).drag(shift(at, 1, 1), shift(at, 3, 3));
    const { x, z } = cornerOf(w, shift(at, 2, 2));
    const meshes = buildTerrainMeshes(w.state);
    /** A value of `mesh` per vertex, `size` numbers each, at the vertex standing on (x, z) at height `y`. */
    const at3 = (mesh: MeshData, values: number[], size: number, y: number): number[] => {
      for (let i = 0; i < mesh.positions.length / 3; i++) {
        const here = near(mesh.positions[i * 3]!, x) && near(mesh.positions[i * 3 + 2]!, z) && near(mesh.positions[i * 3 + 1]!, y);
        if (here) return values.slice(i * size, (i + 1) * size);
      }
      throw new Error(`no vertex at height ${y}`);
    };
    expect(at3(meshes.water, meshes.water.alpha!, 1, waterSurfaceY(3))[0]).toBeCloseTo(RAISED_WATER_OPACITY / WATER_OPACITY);
    expect(RAISED_WATER_OPACITY).toBeLessThan(WATER_OPACITY);
    const tones = new Set<string>();
    for (let i = 0; i < meshes.under.colors.length; i += 3) tones.add(meshes.under.colors.slice(i, i + 3).join());
    expect([...tones].sort(), 'the bed and the banks under the surface, in two tones of one family').toEqual([[...bedColor()].join(), [...basinWallColor()].join()].sort());
    const walls = reachIn(w, meshes.under, shift(at, 1, 1))!;
    expect(walls, 'the basin\'s walls stand from the bed to the surface').toEqual([layerToY(2), waterSurfaceY(3)]);
  });

  spec('UI-100', 'a waterfall ends on the water below its lip, in front of solid ground', () => {
    const w = world();
    const at = w.openGround(5, 6);
    plateau(w, at, 5, 6, 1);
    plateau(w, at, 5, 3, 3);
    const lip = shift(at, 2, 2), pool = shift(at, 2, 3);
    brush(w, { contentType: 'water' }).click(lip);
    brush(w, { contentType: 'water' }).click(pool);
    expect(w.terrainAt(pool)).toEqual({ type: TerrainType.Water, elevation: 1 });

    const meshes = buildTerrainMeshes(w.state);
    const fall = reachIn(w, meshes.fall, lip)!;
    expect(fall[1], 'from the lip').toBeCloseTo(waterSurfaceY(3));
    expect(fall[0], 'two layers down to the pool\'s surface').toBeCloseTo(waterSurfaceY(1));
    expect(topOver(w, meshes.under, lip), 'solid ground under the lip').toBeCloseTo(layerToY(2));
  });

  spec('UI-100', 'a waterfall over open ground ends on the ground', () => {
    const w = world();
    const at = w.openGround(5, 3);
    plateau(w, at, 5, 3, 2);
    const lip = shift(at, 2, 2);
    brush(w, { contentType: 'water' }).click(lip);
    expect(w.terrainAt(lip)).toEqual({ type: TerrainType.Water, elevation: 2 });

    const fall = reachIn(w, buildTerrainMeshes(w.state).fall, lip)!;
    expect(fall[1]).toBeCloseTo(waterSurfaceY(2));
    expect(fall[0]).toBeCloseTo(surfaceY(0));
  });

  spec('UI-100', 'a waterfall is one flat face of the same water, a step denser, set a little into its cliff', () => {
    const w = world();
    const at = w.openGround(5, 3);
    plateau(w, at, 5, 3, 2);
    const lip = shift(at, 2, 2);
    brush(w, { contentType: 'water' }).click(lip);
    const { x, z } = cornerOf(w, lip);
    const face = z + 1;
    const meshes = buildTerrainMeshes(w.state);
    const { fall, water, under, solid } = meshes;
    /** The z of every vertex of `mesh` above the ground, over the lip cell and the ground in front of it. */
    const depths = (mesh: MeshData): number[] => {
      const out: number[] = [];
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const px = mesh.positions[i]!, pz = mesh.positions[i + 2]!;
        if (mesh.positions[i + 1]! > surfaceY(0) + 0.05 && px >= x - 1e-6 && px <= x + 1 + 1e-6 && pz >= z && pz <= face + 0.5) out.push(pz);
      }
      return out;
    };
    expect(Math.max(...depths(water)), 'the lip stands back as far as water lies below its banks').toBeCloseTo(face - WATER_RECESS);
    const sheet = depths(fall);
    expect(Math.min(...sheet), 'the sheet falls from the lip').toBeCloseTo(face - WATER_RECESS);
    expect(Math.max(...sheet), 'inside the recess, never past the cliff\'s face').toBeLessThan(face - WATER_RECESS / 2);
    const inRecess = (mesh: MeshData): number => {
      let n = 0;
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const px = mesh.positions[i]!, pz = mesh.positions[i + 2]!;
        if (mesh.positions[i + 1]! > surfaceY(0) + 0.05 && px > x + 0.01 && px < x + 0.99 && pz > face - WATER_RECESS + 0.1 && pz <= face) n++;
      }
      return n;
    };
    expect(inRecess(solid), 'no lit ground stands in the recess').toBe(0);
    expect(Math.max(...depths(under)), 'its back and ends are ground under water, no further out than the face').toBeLessThanOrEqual(face + 1e-6);
    expect(new Set(fall.alpha), 'the cliff shows through it').toEqual(new Set([FALL_OPACITY / WATER_OPACITY]));
    expect(FALL_OPACITY).toBeGreaterThan(RAISED_WATER_OPACITY);
    expect(FALL_OPACITY).toBeLessThan(1);
    const colours = new Set<string>();
    for (const mesh of [fall, water]) for (let i = 0; i < mesh.colors.length; i += 3) colours.add(mesh.colors.slice(i, i + 3).join());
    expect([...colours], 'one water colour, falling and still').toEqual([[...waterColor()].join()]);
  });

  spec('UI-100', 'the ground under higher water is a bank of the lower water it falls into, under that water\'s surface', () => {
    const w = world();
    const at = w.openGround(5, 6);
    plateau(w, at, 5, 6, 1);
    plateau(w, at, 5, 3, 3);
    const lip = shift(at, 2, 2), pool = shift(at, 2, 3);
    brush(w, { contentType: 'water' }).click(lip);
    brush(w, { contentType: 'water' }).click(pool);
    const { under, solid } = buildTerrainMeshes(w.state);
    const { x, z } = cornerOf(w, lip);
    // Between the pool's bed and its surface, along the back of the fall's recess: ground under water and nothing lit.
    const lo = surfaceY(0), hi = waterSurfaceY(1);
    const there = (mesh: MeshData): number => {
      let n = 0;
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const px = mesh.positions[i]!, py = mesh.positions[i + 1]!, pz = mesh.positions[i + 2]!;
        if (px > x + 0.01 && px < x + 0.99 && pz > z + 0.5 && pz < z + 1 - 1e-6 && py > lo + 0.05 && py < hi - 0.05) n++;
      }
      return n;
    };
    expect(reachIn(w, under, lip)![0], 'the under-water ground reaches down to the pool\'s bed').toBeLessThanOrEqual(lo + 0.03);
    expect(there(solid), 'no lit cliff below the pool\'s surface').toBe(0);
  });

  spec('UI-100', 'the ground under raised water carries no cell lines, and is ordinary ground once the water is hidden', () => {
    const w = world();
    const at = w.openGround(5, 5);
    plateau(w, at, 5, 5, 3);
    brush(w, { contentType: 'water', shape: 'rect' }).drag(shift(at, 1, 1), shift(at, 3, 3));
    const pond = shift(at, 2, 2);
    const shown = buildTerrainMeshes(w.state);
    expect(topOver(w, shown.under, pond), 'the bed lies in the mesh the grid is not draped on').toBeCloseTo(layerToY(2));
    expect(topOver(w, shown.solid, pond), 'and not among the gridded ground').toBeNull();
    const hidden = buildTerrainMeshes(visibilityView(w.state, new Set([3])));
    expect(hidden.under.positions, 'no water, nothing under it').toEqual([]);
    expect(topOver(w, hidden.solid, pond), 'ordinary ground once the water\'s layer is hidden').toBeCloseTo(layerToY(2));
  });
});
