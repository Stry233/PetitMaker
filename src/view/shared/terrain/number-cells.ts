/**
 * The pure plan of the layer numbers over a whole map: each cell's surface, which cells write their
 * layer's number, the lengths along the outlines, and the limit of the ground that takes terrain, which
 * a dashed line follows as the game draws it. A layer is told by its tint; its number stands once on a
 * patch (joined cells of one surface), and again every few cells on a wide one. An outline runs where a
 * surface (one terrain on one layer) stands over what is beside it. Every part is a fixed number of
 * passes over the map, so an edit plans it anew.
 */
import { getCell } from '../../../core/model/grid-model';
import { isBuildableZone } from '../../../core/game/zones';
import { realSurface } from '../../../core/domain/terrain/terrain-surface';
import { TerrainType, type GridState } from '../../../core/model/types';
import { clampNeighbor } from './layer-visibility';
import { bleedsOffBuildable } from '../../../rules/ground/zone-restriction';

type Side = 'top' | 'bottom' | 'left' | 'right';

/** A cell that writes its patch's number, `rim` where the patch ends on one of its sides. */
interface NumberCell { x: number; y: number; layer: number; rim: boolean }

/** A straight stretch of an outline: `count` cells from cell (x, y), rightward or downward, whose
 *  `side` is the edge. */
export interface OutlineEdge { side: Side; x: number; y: number; count: number }

/** The side of one cell along the limit of the ground that takes terrain, from its inside. */
interface LimitSide { side: Side; x: number; y: number }

/** Every cell's surface in `of`, row by row, `stride` apart, with a border one cell wide. A surface is one
 *  number, higher where it stands higher: twice its elevation, and one more for land, which stands over
 *  water of its own layer. -1 where no number stands: the sea, the beach and every other ground nothing is
 *  built on, hidden ground, and the border. A cell whose top layers are hidden reads as the one that shows. */
export interface SurfaceField { width: number; height: number; stride: number; of: Int16Array }

export interface NumbersPlan { field: SurfaceField; numbers: NumberCell[]; edges: OutlineEdge[] }

/** Each side's step outward, and whether its edges run along a row. */
export const SIDES: Readonly<Record<Side, { dx: number; dy: number; row: boolean }>> = {
  top: { dx: 0, dy: -1, row: true }, bottom: { dx: 0, dy: 1, row: true },
  left: { dx: -1, dy: 0, row: false }, right: { dx: 1, dy: 0, row: false },
};
const SIDE_NAMES = Object.keys(SIDES) as Side[];

/** Numbers on one patch stand at least `apart` cells apart; a patch of fewer than `min` cells has its tint alone. */
const PATCH_LABELS = { apart: 9, min: 3 } as const;

/** How far from its patch's rim a cell's place is told apart; every cell farther in is as good. */
const DEEPEST = 4;

export const surfaceLayer = (surface: number): number => surface >> 1;
export const isWaterSurface = (surface: number): boolean => surface % 2 === 0;

/** Where cell (x, y) is in a field's arrays; the cells beside the map are in its border. */
export const cellIndex = ({ stride }: Pick<SurfaceField, 'stride'>, x: number, y: number): number => (y + 1) * stride + x + 1;

export const surfaceAt = (field: SurfaceField, x: number, y: number): number => field.of[cellIndex(field, x, y)]!;

function readSurfaces(state: GridState, hiddenLayers: ReadonlySet<number>): SurfaceField {
  const { width, height } = state.template, stride = width + 2;
  const of = new Int16Array(stride * (height + 2)).fill(-1);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const cell = getCell(state.cells, x, y);
    if (!cell) continue;
    // A fillet in a notch is no ground of its own: the cell reads as what the fillet stands on.
    const real = realSurface(clampNeighbor(cell.terrain, hiddenLayers));
    if (!real && !isBuildableZone(cell.zone)) continue;
    const elevation = real?.elevation ?? 0;
    if (!hiddenLayers.has(elevation)) of[cellIndex({ stride }, x, y)] = elevation * 2 + (real?.type === TerrainType.Water ? 0 : 1);
  }
  return { width, height, stride, of };
}

/** Each cell's steps to the nearest cell of another surface, diagonals included, up to `DEEPEST`. */
function depths({ stride, of }: SurfaceField): Uint8Array {
  const out = new Uint8Array(of.length);
  const read = (i: number, near: number, depth: number): number => Math.min(depth, of[i + near] !== of[i] ? 1 : out[i + near]! + 1);
  for (let i = 0; i < of.length; i++) {
    if (of[i]! >= 0) out[i] = read(i, -1, read(i, -stride - 1, read(i, -stride, read(i, 1 - stride, DEEPEST))));
  }
  for (let i = of.length - 1; i >= 0; i--) {
    if (of[i]! >= 0) out[i] = read(i, 1, read(i, stride + 1, read(i, stride, read(i, stride - 1, out[i]!))));
  }
  return out;
}

/** The cells that write their patch's number: on each patch the cell farthest from its rim first, the one
 *  nearest the patch's middle where several are, then the next one `PATCH_LABELS.apart` cells off. The lowest layer is the plain ground and has none. */
function numberedCells(field: SurfaceField): NumberCell[] {
  const { width, height, stride, of } = field, steps = [-1, 1, -stride, stride];
  const patchOf = new Int32Array(of.length), sizes = [0], first = [-1], queue = new Int32Array(of.length), depth = depths(field);
  for (let start = 0; start < of.length; start++) {
    if (patchOf[start] || surfaceLayer(of[start]!) < 1) continue;
    const patch = sizes.length;
    let end = 0;
    queue[end++] = start;
    patchOf[start] = patch;
    for (let q = 0; q < end; q++) {
      for (const step of steps) {
        const next = queue[q]! + step;
        if (patchOf[next] || of[next] !== of[start]) continue;
        patchOf[next] = patch;
        queue[end++] = next;
      }
    }
    sizes.push(end);
    let sumX = 0, sumY = 0, best = start, bestOff = Infinity;
    for (let q = 0; q < end; q++) {
      sumX += queue[q]! % stride;
      sumY += Math.floor(queue[q]! / stride);
    }
    for (let q = 0; q < end; q++) {
      const i = queue[q]!, off = Math.hypot(i % stride - sumX / end, Math.floor(i / stride) - sumY / end);
      if (depth[i]! < depth[best]! || (depth[i] === depth[best] && off >= bestOff)) continue;
      best = i;
      bestOff = off;
    }
    first.push(best);
  }
  const taken = new Uint8Array(of.length), out: NumberCell[] = [];
  const reach = PATCH_LABELS.apart - 1;
  const write = (i: number): void => {
    const patch = patchOf[i]!;
    if (taken[i] || sizes[patch]! < PATCH_LABELS.min) return;
    const x = i % stride - 1, y = Math.floor(i / stride) - 1;
    out.push({ x, y, layer: surfaceLayer(of[i]!), rim: steps.some((step) => of[i + step] !== of[i]) });
    for (let ny = Math.max(0, y - reach); ny <= Math.min(height - 1, y + reach); ny++) {
      for (let nx = Math.max(0, x - reach); nx <= Math.min(width - 1, x + reach); nx++) {
        const near = cellIndex(field, nx, ny);
        if (patchOf[near] === patch) taken[near] = 1;
      }
    }
  };
  for (const i of first) if (i >= 0) write(i);
  for (let d = DEEPEST; d >= 1; d--) for (let i = 0; i < of.length; i++) if (depth[i] === d && patchOf[i]) write(i);
  return out;
}

/** The outline edges of two cells or more. Where a surface is as wide at its bottom as at its top, all the
 *  way between, the bottom goes unmarked, and likewise its right side beside its left: opposite sides
 *  share a length. */
function outlineEdges(field: SurfaceField): OutlineEdge[] {
  const { width, height, stride, of } = field;
  /** The cells the edge toward `out` runs on for from cell `i`, `along` by `along`. */
  const run = (i: number, out: number, along: number): number => {
    const surface = of[i]!;
    let count = 0;
    while (of[i + count * along] === surface && of[i + count * along + out]! < surface) count++;
    return count;
  };
  /** Whether the edge toward `out` lies across from one as long, with its surface all the way between. */
  const repeatsOpposite = (i: number, out: number, along: number, count: number): boolean => {
    const surface = of[i]!;
    let far = i;
    while (of[far - out] === surface) far -= out;
    const before = far - along;
    if (run(far, -out, along) !== count || (of[before] === surface && of[before - out]! < surface)) return false;
    for (let from = i; from !== far - out; from -= out) {
      for (let n = 0; n < count; n++) if (of[from + n * along] !== surface) return false;
    }
    return true;
  };
  const edges: OutlineEdge[] = [];
  for (const side of SIDE_NAMES) {
    const { dx, dy, row } = SIDES[side];
    const out = dy * stride + dx, along = row ? 1 : stride, second = side === 'bottom' || side === 'right';
    const lines = row ? height : width, length = row ? width : height;
    for (let line = 0; line < lines; line++) {
      for (let at = 0; at < length;) {
        const x = row ? at : line, y = row ? line : at, i = cellIndex(field, x, y);
        const count = of[i]! < 0 ? 0 : run(i, out, along);
        if (count > 1 && !(second && repeatsOpposite(i, out, along, count))) edges.push({ side, x, y, count });
        at += Math.max(1, count);
      }
    }
  }
  return edges;
}

/** The numbers of `state` with `hiddenLayers` out of view. */
export function planNumbers(state: GridState, hiddenLayers: ReadonlySet<number>): NumbersPlan {
  const field = readSurfaces(state, hiddenLayers);
  return { field, numbers: numberedCells(field), edges: outlineEdges(field) };
}

/** The cell sides along the limit of the ground that takes terrain: buildable ground whose block stays on
 *  buildable ground. */
export function limitSides(state: GridState): LimitSide[] {
  const { width, height } = state.template;
  const zones = { stride: width + 2 }, builds = new Uint8Array(zones.stride * (height + 2)), takes = new Uint8Array(builds.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (isBuildableZone(getCell(state.cells, x, y)?.zone)) builds[cellIndex(zones, x, y)] = 1;
  }
  const buildableAt = (x: number, y: number): boolean | null => (x < 0 || y < 0 ? null : builds[cellIndex(zones, x, y)] === 1);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = cellIndex(zones, x, y);
    if (builds[i] && !bleedsOffBuildable(buildableAt, { x, y })) takes[i] = 1;
  }
  const out: LimitSide[] = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!takes[cellIndex(zones, x, y)]) continue;
    for (const side of SIDE_NAMES) if (!takes[cellIndex(zones, x + SIDES[side].dx, y + SIDES[side].dy)]) out.push({ side, x, y });
  }
  return out;
}
