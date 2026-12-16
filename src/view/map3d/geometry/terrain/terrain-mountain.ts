/**
 * Solid ground as mesh data: a square column with strata walls, a cut cell's kept quadrants, and the
 * backing a cut shows behind it (a lower step, or water over its bed). No three.js.
 */
import { TerrainType, type GridState, type CornerTrim, type TerrainCell } from '../../../../core/model/types';
import { getCell } from '../../../../core/model/grid-model';
import { solidTopOf } from '../../../../core/domain/terrain/terrain-surface';
import type { CornerPos } from '../../../../core/model/corners';
import { patchCornerSplit } from '../../../shared/terrain/patch-split';
import { cutBackingByCorner } from '../../../shared/terrain/cut-backing';
import { cornerComplement, cornerPolygon, type Pt } from '../../../shared/terrain/quadrant-poly';
import { layerToY, waterSurfaceY } from '../coords';
import { terrainColor, waterColor, type Rgb } from '../../draw/palette';
import type { MeshData } from '../types';
import { pushPolyTop, quad } from '../mesh-emit';
import type { CellAt, Region } from './terrain-geometry';
import { basinWall, bedUnder, bedY, clearSurface, middleOf, rimFace, stillSide } from './terrain-water-faces';
import { massTop, recessesBeside } from './ground-top';

/** The top of the ground that hides a wall standing against the cell at (x, y) on its whole width: a
 *  square mountain's mass or the square column under square water; 0 for a cell that is cut, a fillet
 *  or bare, which leaves part of the wall in sight. */
function coverTop(state: GridState, x: number, y: number): number {
  const t = getCell(state.cells, x, y)?.terrain;
  if (!t || t.patchOnly || t.corners?.some((c) => c !== 'square')) return 0;
  return massTop(state, x, y);
}

/** Whether both ends of the edge p1→p2 lie on the line `axis` (0 for x, 1 for z) = `v`. */
const onLine = (p1: Pt, p2: Pt, axis: 0 | 1, v: number): boolean => Math.abs(p1[axis] - v) < 1e-9 && Math.abs(p2[axis] - v) < 1e-9;

/** The cell the edge p1→p2 of the cell `at` faces, as an offset, where it lies on one of the cell's sides; null for an edge inside the cell. */
function sideOf(at: { x0: number; z0: number }, p1: Pt, p2: Pt): readonly [number, number] | null {
  if (onLine(p1, p2, 0, at.x0)) return [-1, 0];
  if (onLine(p1, p2, 0, at.x0 + 1)) return [1, 0];
  if (onLine(p1, p2, 1, at.z0)) return [0, -1];
  if (onLine(p1, p2, 1, at.z0 + 1)) return [0, 1];
  return null;
}

/** The walls of a cut cell's shape, as a straight side's strata are: under each edge of `polys` that
 *  no other of them shares (an edge two kept quadrants share is inside the ground), one band a layer
 *  in that layer's colour from the top of layer `layers.to` down. An edge on a side of the cell stops
 *  at the ground that hides it there (`coverTop`) and goes on down beside a waterfall's recess
 *  (`emitJambs`); an edge of a cut stops at `layers.floors`, by the polygon's place in `polys`: the top
 *  of what the cut shows behind it. */
function pushStrataWalls(
  r: Region, at: CellAt, polys: readonly (readonly Pt[] | null)[], layers: { to: number; floors?: readonly number[] },
): void {
  const edges = new Map<string, { p1: Pt; p2: Pt; of: number }>();
  const key = (a: Pt, b: Pt): string => `${a[0]},${a[1]}|${b[0]},${b[1]}`;
  polys.forEach((poly, of) => {
    if (!poly) return;
    for (let k = 0; k < poly.length; k++) {
      const p1 = poly[k]!, p2 = poly[(k + 1) % poly.length]!;
      if (edges.has(key(p2, p1))) edges.delete(key(p2, p1));
      else edges.set(key(p1, p2), { p1, p2, of });
    }
  });
  for (const { p1, p2, of } of edges.values()) {
    const side = sideOf(at, p1, p2);
    const from = side ? coverTop(r.state, at.x + side[0], at.y + side[1]) : layers.floors?.[of] ?? 0;
    for (let e = from + 1; e <= layers.to; e++) {
      const lo = layerToY(e - 1), hi = layerToY(e);
      quad(r.solid, [[p1[0], lo, p1[1]], [p2[0], lo, p2[1]], [p2[0], hi, p2[1]], [p1[0], hi, p1[1]]], terrainColor(e));
    }
    if (side) emitJambs(r, at, side, [p1, p2], layers.to);
  }
}

/** Per-corner cut backing shaped to the cut-away region (`cornerComplement`) — the one 3D mirror of the 2D
 *  drawCell backing (`cutBackingByCorner`). A cut reveals the lower tier / water / patch base behind the
 *  trimmed corner; drawing it only in the rounded-off region (not a full quadrant) is what keeps a
 *  translucent water reveal from showing through and covering the kept fan as a whole block, and matches
 *  2D exactly (there the opaque kept shape, painted over a full-rect backing, leaves only the cut-away
 *  visible). A revealed mountain step is a shaped cap over walls that follow its own outline, the cut
 *  included wherever it stands higher than the kept ground; a revealed water level is a shaped surface
 *  with a culled shore wall, over the ground it lies on. */
export function pushRevealBacking(
  r: Region, terrain: TerrainCell, renderTier: number,
  neighborAt: (dx: number, dy: number) => TerrainCell | null | undefined,
  at: CellAt,
): void {
  const { solid, water } = r;
  const { x0, z0 } = at;
  const backs = cutBackingByCorner(terrain, renderTier, neighborAt);
  const quads: ReadonlyArray<readonly [CornerTrim, number, number, CornerPos]> = [
    [terrain.corners![0]!, x0, z0, 'TL'], [terrain.corners![1]!, x0 + 0.5, z0, 'TR'],
    [terrain.corners![2]!, x0, z0 + 0.5, 'BL'], [terrain.corners![3]!, x0 + 0.5, z0 + 0.5, 'BR'],
  ];
  const x1c = x0 + 1, z1c = z0 + 1;
  const nWater = (dx: number, dy: number) => neighborAt(dx, dy)?.type === TerrainType.Water;
  // The top of the ground the cell keeps: a mountain's own, or the bed of its water. What a cut shows stands
  // behind that along the cut, and draws its own face there only where it stands higher.
  const kept = terrain.type === TerrainType.Mountain ? renderTier : terrain.type === TerrainType.Water ? Math.max(0, renderTier - 1) : 0;
  for (let i = 0; i < 4; i++) {
    const b = backs[i];
    if (!b) continue;
    const [trim, ox, oz, pos] = quads[i]!;
    const poly = cornerComplement(trim, { x: ox, z: oz, s: 0.5, pos }, false);
    if (!poly) continue;
    if (b.type === TerrainType.Mountain) {
      // The step a cut shows: its top, its walls on the cell's sides, and along the cut its face over the kept
      // ground, the bank a cut water corner lies against; a kept mountain stands in front of it there.
      pushPolyTop(solid, poly, layerToY(b.elevation), terrainColor(b.elevation));
      pushStrataWalls(r, at, [poly], { to: b.elevation, floors: [kept] });
    } else {
      const wc = waterColor();
      const foam: Rgb = [wc[0] + (1 - wc[0]) * 0.5, wc[1] + (1 - wc[1]) * 0.5, wc[2] + (1 - wc[2]) * 0.5];
      const y = waterSurfaceY(b.elevation);
      const from = water.positions.length / 3;
      pushPolyTop(water, poly, y, wc);
      if (r.beds && b.elevation >= 1) {
        clearSurface(water, from);
        const bed = bedUnder(r, at, b.elevation);
        pushPolyTop(r.under, poly, bed.y, bed.cap);
        if (b.elevation >= 2) pushStrataWalls(r, at, [poly], { to: b.elevation - 1, floors: [kept] });
      }
      for (let k = 0; k < poly.length; k++) {
        const p1 = poly[k]!, p2 = poly[(k + 1) % poly.length]!;
        const on = (a: number, b2: number, v: number) => Math.abs(a - v) < 1e-6 && Math.abs(b2 - v) < 1e-6;
        // Only an edge on a cell side can stand open: along the cut, the cell's own kept mass stands
        // behind the revealed water, and a sheet there would lie in the plane of its wall.
        let open = false;
        if (on(p1[0], p2[0], x0)) open = !nWater(-1, 0);
        else if (on(p1[0], p2[0], x1c)) open = !nWater(1, 0);
        else if (on(p1[1], p2[1], z0)) open = !nWater(0, -1);
        else if (on(p1[1], p2[1], z1c)) open = !nWater(0, 1);
        const side = on(p1[0], p2[0], x0) || on(p1[0], p2[0], x1c) || on(p1[1], p2[1], z0) || on(p1[1], p2[1], z1c);
        if (b.elevation < 1) {
          if (open) rimFace(water, [p1, p2], bedY(0), y, foam);
        } else if (open) stillSide(r, [p1, p2], bedY(b.elevation), y);
        else if (!side && r.beds) basinWall(r, [p1, p2], middleOf(poly), b.elevation);
      }
    }
  }
}

/** The four independently-trimmed quadrants (TL,TR,BL,BR) of a cell as kept caps at the top of layer
 *  `top.layer` over walls in strata (mirrors trim-shapes). `patchOnly` flips the fan/tri to the inner
 *  (notch-fill) winding. With `top.bed`, the caps are the bed of water and go to that mesh in `top.cap`;
 *  `top.floors` is, by corner, the top of the ground a cut shows behind it, below which its face is hidden. */
export function pushBevelQuads(
  r: Region, corners: readonly CornerTrim[], at: CellAt, top: { layer: number; cap?: Rgb; bed?: MeshData; floors?: readonly number[] },
  patchOnly: boolean,
): void {
  const { x0, z0 } = at;
  const yTop = layerToY(top.layer), col = terrainColor(top.layer);
  const mx = x0 + 0.5, mz = z0 + 0.5;
  const quads: ReadonlyArray<readonly [CornerTrim, number, number, CornerPos]> = [
    [corners[0]!, x0, z0, 'TL'], [corners[1]!, mx, z0, 'TR'], [corners[2]!, x0, mz, 'BL'], [corners[3]!, mx, mz, 'BR'],
  ];
  const polys = quads.map(([trim, ox, oz, pos]) => cornerPolygon(trim, { x: ox, z: oz, s: 0.5, pos }, patchOnly));
  for (const poly of polys) {
    if (!poly) continue;
    if (top.bed) pushPolyTop(top.bed, poly, yTop, top.cap ?? col);
    else pushPolyTop(r.solid, poly, yTop, col);
  }
  pushStrataWalls(r, at, polys, { to: top.layer, floors: top.floors });
}

/** The terrain of the cell `dx`, `dy` from (x, y), as the cut backing asks it. */
export const neighborsOf = (state: GridState, x: number, y: number) =>
  (dx: number, dy: number): TerrainCell | null | undefined => getCell(state.cells, x + dx, y + dy)?.terrain;

/** Strata walls on the side `edge` ((ax, az) to (bx, bz)) of a square column, from the
 *  neighbour's mountain top `nTop` to `top`: one band per layer, so the wedding-cake elevation
 *  reads on the wall. */
export function emitStrata(solid: MeshData, nTop: number, top: number, edge: readonly [number, number, number, number]): void {
  const [ax, az, bx, bz] = edge;
  for (let e = nTop + 1; e <= top; e++) {
    const yb = layerToY(e - 1), yt = layerToY(e);
    quad(solid, [[ax, yb, az], [bx, yb, bz], [bx, yt, bz], [ax, yt, az]], terrainColor(e));
  }
}

/** The flank a column of the cell `at`, standing to layer `to`, shows into the recess of a waterfall
 *  beside it: where the water its side `side` faces pours along that side with its lip set back, the
 *  stretch of `edge` beside the recess gets one band a layer from the recess's floor up to the ground
 *  under that water, above which the side's own wall stands. The one owner of a recess's side walls. */
function emitJambs(r: Region, at: CellAt, side: readonly [number, number], edge: readonly [Pt, Pt], to: number): void {
  const [dx, dy] = side;
  const axis = dx !== 0 ? 1 : 0;
  const low = axis === 1 ? at.z0 : at.x0;
  const [p1, p2] = edge;
  for (const recess of recessesBeside(r, at.x, at.y, dx, dy)) {
    const clip = (v: number): number => Math.min(low + recess.to, Math.max(low + recess.from, v));
    const a = clip(p1[axis]), b = clip(p2[axis]);
    if (Math.abs(a - b) < 1e-9) continue;
    const rim = Math.min(to, massTop(r.state, at.x + dx, at.y + dy));
    emitStrata(r.solid, recess.floor, rim, axis === 0 ? [a, p1[1], b, p2[1]] : [p1[0], a, p2[0], b]);
  }
}

/** A square column of solid ground to `top`: its top and per-layer strata walls, exposed-face culled
 *  against the solid ground of each neighbour, and down to the floor of a waterfall's recess beside it. */
function emitColumn(r: Region, at: CellAt, top: number): void {
  const { state, solid } = r;
  const { x, y, x0, z0 } = at;
  const x1 = x0 + 1, z1 = z0 + 1, yTop = layerToY(top);
  quad(solid, [[x0, yTop, z0], [x0, yTop, z1], [x1, yTop, z1], [x1, yTop, z0]], terrainColor(top));
  const sides: readonly (readonly [number, number, Pt, Pt])[] = [
    [-1, 0, [x0, z1], [x0, z0]], [1, 0, [x1, z0], [x1, z1]], [0, -1, [x0, z0], [x1, z0]], [0, 1, [x1, z1], [x0, z1]],
  ];
  for (const [dx, dy, p1, p2] of sides) {
    emitStrata(solid, massTop(state, x + dx, y + dy), top, [p1[0], p1[1], p2[0], p2[1]]);
    emitJambs(r, at, [dx, dy], [p1, p2], top);
  }
}

/** A mountain column. A Γ patch renders at its fillet tier (its structural top is its lower base). */
export function emitMountain(r: Region, t: TerrainCell, at: CellAt): void {
  const { state } = r;
  const { x, y } = at;
  const top = t.patchOnly ? t.elevation : solidTopOf(t, TerrainType.Mountain);
  if (top <= 0) return;
  const trimmed = t.corners && t.corners.some((c) => c !== 'square');

  if (!trimmed) {
    // Fast path (square cells, the majority).
    emitColumn(r, at, top);
    return;
  }

  // Bevel path (trimmed cells): honour the 2D edge-cut trims — four independently-trimmed quadrants
  // (square / triangle / fan / empty) matching trim-shapes.ts, each walled in strata like a square cell.
  const neighborAt = neighborsOf(state, x, y);
  if (t.patchOnly) {
    // Per corner (the shared patchCornerSplit derivation, same as 2D drawCell): base block +
    // fillets as two passes — the fillet walls sink into the solid base, so the overlap with its
    // ordinary ground walls never shows.
    const { baseTier, baseCorners, filletCorners } = patchCornerSplit(state, x, y, t);
    if (baseTier >= 1) {
      pushRevealBacking(r, { ...t, corners: baseCorners, elevation: baseTier, patchOnly: false }, baseTier, neighborAt, at);
      pushBevelQuads(r, baseCorners, at, { layer: baseTier }, false);
    }
    pushBevelQuads(r, filletCorners, at, { layer: top }, true);
    return;
  }
  // Back each cut corner with the lower step / water it reveals — shaped to the cut-away region so
  // a revealed (translucent) water level fills only the rounded corner, never a full quadrant that
  // covers the mountain fan and reads as a whole water block over hidden terrain.
  pushRevealBacking(r, t, top, neighborAt, at);
  // A cut's face is in sight from the top of the step it shows; under that step it stands inside the ground.
  const floors = cutBackingByCorner(t, top, neighborAt)
    .map((b) => (!b ? 0 : b.type === TerrainType.Mountain ? b.elevation : r.beds ? Math.max(0, b.elevation - 1) : 0));
  pushBevelQuads(r, t.corners!, at, { layer: top, floors }, false);
}
