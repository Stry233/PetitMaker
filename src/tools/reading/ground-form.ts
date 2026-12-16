/**
 * The form of a map's ground as counts: how much of it one walk reaches, how flat and how layered
 * it is, where its water lies and how its cliffs are edged. Each takes the map's masks where a mask
 * answers and the map where only its cells or objects do.
 */
import { TerrainType, type GridState } from '../../core/model/types';
import { objectRect } from '../../state/objects/object-geometry';
import { getCatalogItem } from '../../state/catalog/catalog';
import { surfaceElevation } from '../../core/domain/terrain/terrain-surface';
import { computeLockedCorners } from '../../core/domain/edge-cut/trim-lock';
import { roadLookup } from '../../state/objects/object-index';
import { detectWaterfalls } from '../../core/domain/terrain/waterfall-geometry';
import { isCrossing } from '../../core/model/catalog/traits';
import { SQUARE_CORNERS } from '../../core/model/corners';
import { terrainCellsUnder } from '../../core/grid/footprint';
import { isLaidLandmark } from '../../core/model/planet/landmarks';
import { labelComponents } from '../../core/grid/cell-sets';
import type { MapMasks } from './masks';

/** The dry ground a walk can stand on, and how much of it lies in one piece. */
interface WalkingGround {
  /** Dry walkable cells on the whole map. */
  land: number;
  /** Those in the piece that holds the most of them. */
  mainland: number;
  /** A cell of the largest other piece, null where the ground is one piece. */
  cutOffNear: { x: number; y: number } | null;
}

/** The walking ground of `state`: buildable ground off the landmarks' own, joined at equal level,
 *  and across levels and water wherever a crossing's footprint or the cells around it lie. */
export function walkingGround(state: GridState, g: MapMasks): WalkingGround {
  const { W, H } = g;
  // Crossing footprints (+1 apron) let the walk change elevation or cross water.
  const cross = new Uint8Array(W * H);
  for (const o of state.objects.values()) {
    if (o.locked) continue;
    if (!isCrossing(getCatalogItem(o.catalogId))) continue;
    const r = objectRect(o);
    for (let y = Math.floor(r.y) - 1; y <= r.y + r.h; y++)
      for (let x = Math.floor(r.x) - 1; x <= r.x + r.w; x++)
        if (x >= 0 && y >= 0 && x < W && y < H) cross[y * W + x] = 1;
  }
  // Walkable: buildable ground, and water only where a crossing spans it, which the walk treats as level 0.
  const walkable = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) walkable[i] = g.land[i] && (!g.water[i] || cross[i]) ? 1 : 0;
  // The ground a landmark stands on is the map's own, on whatever level the map gave it: no ground of the user's to join.
  for (const o of state.objects.values()) {
    if (!isLaidLandmark(o)) continue;
    for (const t of terrainCellsUnder(objectRect(o))) if (t.x >= 0 && t.y >= 0 && t.x < W && t.y < H) walkable[t.y * W + t.x] = 0;
  }
  const level = (i: number): number => (g.water[i] ? 0 : g.elev[i]!);
  // Components over every walkable cell, so the reading does not depend on where a walk starts: a
  // flood from a fixed cell can start on an isolated plateau and invert it.
  const { labels, sizes } = labelComponents(walkable, W, H, false, (i, j) => level(i) === level(j) || !!cross[i] || !!cross[j]);
  const landSizes = new Array<number>(sizes.length).fill(0);
  const samples: ({ x: number; y: number } | undefined)[] = new Array(sizes.length).fill(undefined);
  for (let i = 0; i < W * H; i++) {
    const id = labels[i]!;
    if (!id || g.water[i]) continue;
    landSizes[id]!++;
    samples[id] ??= { x: i % W, y: (i / W) | 0 };
  }
  let land = 0, largestId = -1;
  for (let id = 1; id < sizes.length; id++) {
    land += landSizes[id]!;
    if (largestId === -1 || landSizes[id]! > landSizes[largestId]!) largestId = id;
  }
  // The biggest cut-off piece, not an arbitrary one.
  let worst = -1;
  for (let id = 1; id < sizes.length; id++) if (id !== largestId && (worst === -1 || landSizes[id]! > landSizes[worst]!)) worst = id;
  return { land, mainland: largestId >= 0 ? landSizes[largestId]! : 0, cutOffNear: worst >= 0 ? samples[worst] ?? null : null };
}

/** How the buildable ground is layered: the mountain levels in use, the largest expanse of dry
 *  ground at one height, and the buildable cells it is a share of. */
export function groundLayers(g: MapMasks): { tiers: number; largestFlat: number; land: number } {
  const { W, H } = g;
  const tiers = new Set<number>();
  const dry = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    if (!g.land[i]) continue;
    if (g.mountain[i]) tiers.add(g.elev[i]!);
    if (!g.water[i]) dry[i] = 1;
  }
  const { sizes } = labelComponents(dry, W, H, false, (i, j) => g.elev[i] === g.elev[j]);
  return { tiers: tiers.size, largestFlat: sizes.reduce((most, n, id) => (id > 0 && n > most ? n : most), 0), land: g.landCells };
}

/** The map's water: its cells, those above ground level, and the falls raised water makes (counted
 *  only where some water is raised). */
export function waterLevels(state: GridState, g: MapMasks): { cells: number; raised: number; falls: number } {
  let cells = 0, raised = 0;
  for (let i = 0; i < g.W * g.H; i++) {
    if (!g.water[i]) continue;
    cells++;
    if (g.elev[i]! > 0) raised++;
  }
  return { cells, raised, falls: raised > 0 ? detectWaterfalls(state).length : 0 };
}

/** How the cliffs are edged: the convex cliff corners free to be cut (both edge neighbours strictly
 *  lower, locked corners left out), how many of them are, and the longest straight wall (one level,
 *  one exposed face) in cells. */
export function cliffEdges(state: GridState): { corners: number; trimmed: number; longestWall: number } {
  const { width, height } = state.template;
  const roadAt = roadLookup(state);
  const surf = (x: number, y: number): number => {
    if (x < 0 || y < 0 || x >= width || y >= height) return -1; // off-map reads lower
    return surfaceElevation(state.cells[y]![x]!.terrain);
  };
  // corner index order matches Corners: [TL, TR, BL, BR]; each corner's two edge neighbours
  const CORNER_EDGES: ReadonlyArray<readonly [number, number, number, number]> = [
    [-1, 0, 0, -1], // NW: W, N
    [1, 0, 0, -1],  // NE: E, N
    [-1, 0, 0, 1],  // SW: W, S
    [1, 0, 0, 1],   // SE: E, S
  ];
  let corners = 0, trimmed = 0;
  let longestWall = 0;
  // horizontal wall runs (exposed north/south faces) per row
  for (let y = 0; y < height; y++) {
    let runN = 0, runS = 0;
    for (let x = 0; x < width; x++) {
      const t = state.cells[y]![x]!.terrain;
      const isCliff = t?.type === TerrainType.Mountain && !t.patchOnly && t.elevation > 0;
      const e = isCliff ? t.elevation : -1;
      runN = isCliff && surf(x, y - 1) < e ? runN + 1 : 0;
      runS = isCliff && surf(x, y + 1) < e ? runS + 1 : 0;
      longestWall = Math.max(longestWall, runN, runS);
      if (!isCliff) continue;
      let locked: readonly boolean[] | null = null;
      const cut = t.corners ?? SQUARE_CORNERS;
      for (let k = 0; k < 4; k++) {
        const [ax, ay, bx, by] = CORNER_EDGES[k]!;
        if (surf(x + ax, y + ay) >= e || surf(x + bx, y + by) >= e) continue;
        locked ??= computeLockedCorners(state, roadAt, x, y, 'terrain');
        if (locked[k]) continue;
        corners++;
        if (cut[k] !== 'square') trimmed++;
      }
    }
  }
  // vertical wall runs (exposed west/east faces) per column
  for (let x = 0; x < width; x++) {
    let runW = 0, runE = 0;
    for (let y = 0; y < height; y++) {
      const t = state.cells[y]![x]!.terrain;
      const isCliff = t?.type === TerrainType.Mountain && !t.patchOnly && t.elevation > 0;
      const e = isCliff ? t.elevation : -1;
      runW = isCliff && surf(x - 1, y) < e ? runW + 1 : 0;
      runE = isCliff && surf(x + 1, y) < e ? runE + 1 : 0;
      longestWall = Math.max(longestWall, runW, runE);
    }
  }
  return { corners, trimmed, longestWall };
}
