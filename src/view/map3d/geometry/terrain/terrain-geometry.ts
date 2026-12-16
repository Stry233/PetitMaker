/**
 * Pure terrain mesher: GridState → three MeshData blobs (solid mountains, ground
 * slabs, translucent water). No three.js — emits flat vertex arrays that the terrain layer
 * wraps into BufferGeometry.
 *
 * Performance: per-cell columns merge into one geometry per material; side walls
 * use exposed-face culling (a wall toward a neighbor is emitted only when this
 * column is taller than that neighbor's mountain mass).
 */
import { TerrainType, type GridState, type TerrainCell } from '../../../../core/model/types';
import { getCell } from '../../../../core/model/grid-model';
import { mapFrame } from '../../../../core/grid/map-chunks';
import { groundWaterSurfaces } from './ground-water';
import { cellCornerWorld, zoneSurface } from '../coords';
import type { MeshData, TerrainMeshes } from '../types';
import { emptyMesh } from '../mesh-emit';
import { bucketSpan } from '../../../../core/grid/buckets';
import { PLACEMENT_GRID, TERRAIN_GRID } from '../../../../core/game/profile';
import { sealAlpha } from './terrain-water-faces';
import { emitMountain, neighborsOf, pushRevealBacking } from './terrain-mountain';
import { emitWater } from './terrain-water';
import { emitLand, emitSea } from './terrain-ground';

/** Terrain meshes for one storage bucket (`BUCKET_SIZE` square). Cells read their neighbors
 *  through GridState (never sibling meshes), so a chunk meshes identically
 *  whether built alone or as part of the whole map — the editor rebuilds only
 *  dirty chunks after an edit. Out-of-map chunks are empty. */
export function buildChunkTerrain(state: GridState, cx: number, cy: number): TerrainMeshes {
  const { width, height } = state.template;
  const { x0, y0, x1, y1 } = bucketSpan(cx, cy, width, height);
  if (cx < 0 || cy < 0 || x0 >= width || y0 >= height) {
    return { solid: emptyMesh(), ground: emptyMesh(), water: emptyMesh(), fall: emptyMesh(), under: emptyMesh() };
  }
  return buildRegion(state, x0, y0, x1, y1);
}

/** What every emitter of one region writes into and reads beside the cell. */
export interface Region {
  state: GridState;
  frame: ReturnType<typeof mapFrame>;
  riverbed: ReturnType<typeof groundWaterSurfaces>;
  /** Whether water gets the ground under it: off for a ghost, which draws over the ground standing there. */
  beds: boolean;
  solid: MeshData; ground: MeshData; water: MeshData; fall: MeshData; under: MeshData;
}

/** One cell's corners: (gx0, gz0) on the object grid, where zones lie, and (x0, z0) on the terrain
 *  grid, where mountains and water lie. */
export interface CellAt { x: number; y: number; gx0: number; gz0: number; x0: number; z0: number }

function newRegion(state: GridState, beds = true): Region {
  return {
    state, frame: mapFrame(state.template), riverbed: groundWaterSurfaces(state), beds,
    solid: emptyMesh(), ground: emptyMesh(), water: emptyMesh(), fall: emptyMesh(), under: emptyMesh(),
  };
}

function cellAt(state: GridState, x: number, y: number): CellAt {
  const { width, height } = state.template;
  const c0 = cellCornerWorld(x, y, width, height, PLACEMENT_GRID);
  const t0 = cellCornerWorld(x, y, width, height, TERRAIN_GRID);
  return { x, y, gx0: c0.x, gz0: c0.z, x0: t0.x, z0: t0.z };
}

/** A mountain or water cell's blocks. */
function emitBlocks(r: Region, t: TerrainCell, at: CellAt): void {
  if (t.type === TerrainType.Mountain) emitMountain(r, t, at);
  else if (t.type === TerrainType.Water) emitWater(r, t, at);
}

function buildRegion(state: GridState, rx0: number, ry0: number, rx1: number, ry1: number): TerrainMeshes {
  const r = newRegion(state);
  for (let y = ry0; y < ry1; y++) {
    for (let x = rx0; x < rx1; x++) {
      const cell = getCell(state.cells, x, y);
      if (!cell) continue;
      const at = cellAt(state, x, y);
      if (zoneSurface(cell.zone) === 'land') emitLand(r, cell.zone, at);
      else emitSea(r, at);
      const t = cell.terrain;
      if (!t) continue;
      // A ground-islet cut shares the pool's shifted terrain grid: the slab cut follows the same
      // complement as the recessed water reveal.
      if (t.type === TerrainType.None && !!t.corners && t.corners.some((c) => c !== 'square')) {
        pushRevealBacking(r, t, 0, neighborsOf(state, x, y), at);
      } else emitBlocks(r, t, at);
    }
  }
  return { solid: r.solid, ground: r.ground, water: sealAlpha(r.water), fall: r.fall, under: r.under };
}

/** The mountain and water blocks of `cells` alone, read against every neighbour `state` holds, so
 *  a wall a neighbour hides is left out as the map's own meshes leave it out. No ground, sea, islet
 *  cut or ground under water: what a placement ghost shows of the terrain it lays. */
export function buildCellBlocks(state: GridState, cells: readonly { x: number; y: number }[]): Pick<TerrainMeshes, 'solid' | 'water' | 'fall'> {
  const r = newRegion(state, false);
  for (const { x, y } of cells) {
    const t = getCell(state.cells, x, y)?.terrain;
    if (t) emitBlocks(r, t, cellAt(state, x, y));
  }
  return { solid: r.solid, water: r.water, fall: r.fall };
}
