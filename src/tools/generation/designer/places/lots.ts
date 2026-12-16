/**
 * Where a place's lot stands in its block: fronting the pavement, with the plaza's own lot and the
 * side a lot looks out from.
 */
import { DIRECTIONS, DIR_OFFSETS } from '../../../../core/grid/directions';
import { flatIndex, rectContains, rectsTouch } from '../../../../core/grid/rect';
import type { MapTemplate } from '../../../../core/model/types';
import type { Rect } from '../../../../core/grid/rect';
import type { CompositionPlan } from '../composition/composition';
import { hubRect } from '../planet';
import { directionOf, type Direction, type RegionSpec } from '../types';
import type { Block, DistrictStage } from './districts';

/** How far a place looks for pavement before it takes the plaza's direction as its look-out. */
const ENTRY_REACH = 14;
/** The sides an anchor's lot is tried entered from, south first, the side an unturned building's door
 *  faces (`ROTATION_FACING[0]`). The order decides which lot each anchor takes, and north first leaves
 *  anchors the rules refuse, so it is not the compass order of `DIRECTIONS`. */
const ENTRY_ORDER: readonly Direction[] = ['south', 'north', 'east', 'west'];

/**
 * The largest lot up to `spec.size` that fits inside the block, entered from a side a street reaches.
 *
 * Three passes, loosening in the order that costs the least: a whole edge against pavement (every
 * door then opens straight onto the street), then any part of an edge against it, then anywhere
 * inside the block with the entry facing the nearest pavement. The pipeline paves the approach of
 * any door the third pass leaves short, which is what keeps the loosening honest — the rule is that
 * every door opens on a road, not that every lot happens to find a paved edge.
 */
export function frontedLot(stage: DistrictStage, block: Block, spec: RegionSpec): { rect: Rect; entry: Direction } | null {
  const floor = spec.minSize ?? spec.size;
  const free = freeArea(block, stage.taken, stage.W);
  for (const need of ['edge', 'touch', 'any'] as const) {
    // The shrink ladder's rounding repeats sizes (every step, for a fixed-size spec), and a size
    // already scanned under this need answers the same for the same block.
    const tried = new Set<number>();
    for (let step = 0; step <= 4; step++) {
      const t = step / 4;
      const w = Math.round(spec.size.w - t * (spec.size.w - floor.w));
      const h = Math.round(spec.size.h - t * (spec.size.h - floor.h));
      const size = w * 4096 + h;
      if (tried.has(size)) continue;
      tried.add(size);
      for (const entry of ENTRY_ORDER) {
        const found = lotAgainstPavement(stage, block, { w, h, entry, need }, free);
        if (found) return { rect: found, entry };
      }
    }
  }
  return null;
}

/**
 * A w x h lot inside the block whose `entry` edge meets pavement to the degree `need` asks. `free`
 * (`freeArea`) answers inside-the-block and taken-ground in one subtraction each, and the doorstep
 * run comes whole out of `frontageSums`, so a candidate costs three subtractions. A doorstep must be
 * pavable: its dual-grid window at one tier, which the column just west or north of a terrace step
 * never is. That is the `open` run's test, with paved cells counting as open.
 */
function lotAgainstPavement(
  stage: DistrictStage, block: Block,
  { w, h, entry, need }: { w: number; h: number; entry: Direction; need: 'edge' | 'touch' | 'any' }, free: FreeArea,
): Rect | null {
  const { paved, pavable, W, H } = stage;
  const { rect } = block.d;
  const sums = frontageSums(paved, pavable, W, H);
  const horizontal = entry === 'north' || entry === 'south';
  for (let y = rect.y; y + h <= rect.y + rect.h; y++) {
    for (let x = rect.x; x + w <= rect.x + rect.w; x++) {
      // The margin is the dual grid: an object validates its footprint plus one column right and one
      // row below, so a building flush against the block's east or south edge is judged partly on the
      // next terrace down and the placement is refused.
      if (free.count(x, y, w + 1, h + 1) !== (w + 1) * (h + 1)) continue;
      let fronted: number;
      let cells: number;
      if (horizontal) {
        const ny = entry === 'north' ? y - 1 : y + h;
        if (ny < 0 || ny >= H) continue;
        cells = w;
        const row = ny * (W + 1);
        if (sums.openRow[row + x + w]! - sums.openRow[row + x]! !== cells) continue;
        fronted = sums.pavedRow[row + x + w]! - sums.pavedRow[row + x]!;
      } else {
        const nx = entry === 'west' ? x - 1 : x + w;
        if (nx < 0 || nx >= W) continue;
        cells = h;
        const col = nx * (H + 1);
        if (sums.openCol[col + y + h]! - sums.openCol[col + y]! !== cells) continue;
        fronted = sums.pavedCol[col + y + h]! - sums.pavedCol[col + y]!;
      }
      if (need === 'any' || (need === 'edge' ? fronted === cells : fronted > 0)) return { x, y, w, h };
    }
  }
  return null;
}

/**
 * Row and column prefix sums over `paved` and over paved-or-`pavable` ground, memoized on the paved
 * mask's identity: both masks are fixed for a whole planning pass (the streets are painted into
 * `paved` before the first lot is asked for), and the anchor search reads thousands of candidate
 * frontages from them.
 */
interface FrontageSums { pavedRow: Int32Array; openRow: Int32Array; pavedCol: Int32Array; openCol: Int32Array }

const frontageCache = new WeakMap<Uint8Array, FrontageSums>();

function frontageSums(paved: Uint8Array, pavable: Uint8Array, W: number, H: number): FrontageSums {
  const hit = frontageCache.get(paved);
  if (hit) return hit;
  const pavedRow = new Int32Array((W + 1) * H);
  const openRow = new Int32Array((W + 1) * H);
  const pavedCol = new Int32Array((H + 1) * W);
  const openCol = new Int32Array((H + 1) * W);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = flatIndex(x, y, W);
      const p = paved[i] ? 1 : 0;
      const o = p === 1 || pavable[i] ? 1 : 0;
      pavedRow[y * (W + 1) + x + 1] = pavedRow[y * (W + 1) + x]! + p;
      openRow[y * (W + 1) + x + 1] = openRow[y * (W + 1) + x]! + o;
      pavedCol[x * (H + 1) + y + 1] = pavedCol[x * (H + 1) + y]! + p;
      openCol[x * (H + 1) + y + 1] = openCol[x * (H + 1) + y]! + o;
    }
  }
  const sums = { pavedRow, openRow, pavedCol, openCol };
  frontageCache.set(paved, sums);
  return sums;
}

/** The lot's cells along one side. */
export function edgeCells(lot: Rect, side: Direction): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  if (side === 'north' || side === 'south') {
    const y = side === 'north' ? lot.y : lot.y + lot.h - 1;
    for (let x = lot.x; x < lot.x + lot.w; x++) out.push({ x, y });
  } else {
    const x = side === 'west' ? lot.x : lot.x + lot.w - 1;
    for (let y = lot.y; y < lot.y + lot.h; y++) out.push({ x, y });
  }
  return out;
}

/**
 * The last resort: a lot on the plaza's own plate. On a terraced seed every block can be claimed or
 * too small, which would break the rule that every building is placed. The plaza's plate stands at
 * the anchor's tier by construction (`assignTiers`), so any rectangle of its pavable ground is level
 * and buildable. The lot has no block, and the pipeline paves the approach to its door. The scan
 * walks outward from the plaza, so the home lands beside the hub.
 */
export function hubLot(
  stage: DistrictStage, spec: RegionSpec, composition: CompositionPlan, template: MapTemplate,
): { block: null; lot: Rect; entry: Direction } | null {
  const { tiers, pavable, taken, centre, W, H } = stage;
  const plate = composition.plates[composition.hubPlateId];
  if (!plate) return null;
  const hubArea = hubRect(template);
  const own = new Set(plate.cells);
  const floor = spec.minSize ?? spec.size;
  const cells = [...plate.cells].sort((a, b) =>
    Math.hypot(a % W - centre.x, ((a / W) | 0) - centre.y)
    - Math.hypot(b % W - centre.x, ((b / W) | 0) - centre.y));
  for (const start of cells) {
    const x = start % W, y = (start / W) | 0;
    const lot = { x, y, w: floor.w, h: floor.h };
    if (x + lot.w + 1 >= W || y + lot.h + 1 >= H) continue;
    if (rectContains(hubArea, x, y) || rectsTouch(hubArea, lot, 1)) continue;
    // The lot plus its dual-grid margin, all on the plate at one tier and unclaimed.
    let ok = true;
    const level = tiers[start]!;
    for (let cy = y; cy <= y + lot.h && ok; cy++) {
      for (let cx = x; cx <= x + lot.w && ok; cx++) {
        const i = flatIndex(cx, cy, W);
        ok = own.has(i) && tiers[i] === level && !taken.has(i);
      }
    }
    if (!ok) continue;
    // The doorstep: a cell a road may be laid on, so the pipeline's approach can reach the door.
    for (const entry of ENTRY_ORDER) {
      const step = DIR_OFFSETS[entry];
      const door = edgeCells(lot, entry)
        .map((c) => ({ x: c.x + step.dx, y: c.y + step.dy }))
        .every((c) => c.x >= 0 && c.y >= 0 && c.x < W && c.y < H && !!pavable[flatIndex(c.x, c.y, W)]);
      if (door) return { block: null, lot, entry };
    }
  }
  return null;
}

/**
 * The block's own unclaimed ground, as a summed-area table over its box plus the dual-grid margin.
 *
 * `count` answers how many cells of a rect belong to the block and are unspoken for, in one
 * subtraction. The lot search asks that question sixty times per block per anchor and a map has twelve
 * anchors, so walking the lot each time costs a designed plan seconds rather than tens of milliseconds.
 */
interface FreeArea { count(x: number, y: number, w: number, h: number): number }

function freeArea(block: Block, taken: ReadonlySet<number>, W: number): FreeArea {
  const r = block.d.rect;
  const x0 = r.x, y0 = r.y, bw = r.w + 2, bh = r.h + 2;
  const stride = bw + 1;
  const sum = new Int32Array(stride * (bh + 1));
  for (let y = 0; y < bh; y++) {
    let row = 0;
    for (let x = 0; x < bw; x++) {
      const i = flatIndex(x0 + x, y0 + y, W);
      row += block.cells.has(i) && !taken.has(i) ? 1 : 0;
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1]! + row;
    }
  }
  const clampX = (v: number): number => Math.max(0, Math.min(bw, v - x0));
  const clampY = (v: number): number => Math.max(0, Math.min(bh, v - y0));
  return {
    count(x, y, w, h) {
      const ax = clampX(x), ay = clampY(y), bx = clampX(x + w), by = clampY(y + h);
      return sum[by * stride + bx]! - sum[ay * stride + bx]!
        - sum[by * stride + ax]! + sum[ay * stride + ax]!;
    },
  };
}

/** Every place's look-out: the direction the nearest pavement lies in, or the plaza's where no
 *  street runs within reach. A region is entered from there and backed at its far end. */
export function lookOut(
  lot: Rect, paved: Uint8Array, centre: { x: number; y: number }, W: number, H: number,
): Direction {
  const cx = lot.x + lot.w / 2, cy = lot.y + lot.h / 2;
  let best: { dir: Direction; d: number } | null = null;
  for (const dir of DIRECTIONS) {
    const step = DIR_OFFSETS[dir];
    for (let k = 1; k <= ENTRY_REACH; k++) {
      const x = Math.round(cx + step.dx * (k + (dir === 'east' || dir === 'west' ? lot.w / 2 : 0)));
      const y = Math.round(cy + step.dy * (k + (dir === 'north' || dir === 'south' ? lot.h / 2 : 0)));
      if (x < 0 || y < 0 || x >= W || y >= H) break;
      if (!paved[flatIndex(x, y, W)]) continue;
      if (!best || k < best.d) best = { dir, d: k };
      break;
    }
  }
  if (best) return best.dir;
  return directionOf(centre.x - cx, centre.y - cy)!;
}
