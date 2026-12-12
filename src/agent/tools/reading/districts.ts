/** The division of open ground into district rectangles: guillotine cuts that balance the ground
 *  between the parts and run, where they can, along a gap such as a route zone or the coast. */
import type { GridState } from '../../../core/model/types';
import { groundUnder } from './serialize';

interface DistrictRect { x1: number; y1: number; x2: number; y2: number; cells: number[] }

type Box = { x1: number; y1: number; x2: number; y2: number };

/** The cells to divide, flat indices set in `mask` on a map `W` wide and `H` tall. */
interface Ground { mask: Uint8Array; W: number; H: number }

/** What each district is aimed at: its longest side and its cells at most. */
interface Limits { side: number; cellMax: number }

/** What a cut costs beyond the imbalance it leaves: the ground on the line it runs along, as a share of the line. */
const GAP_WEIGHT = 0.3;
/** A part holds at least this share of the ground its districts would hold on an even division. */
const MIN_SHARE = 0.4;

/** The ground's cells in `box` and the box shrunk to them. */
function shrink({ mask, W }: Ground, box: Box): DistrictRect | null {
  let x1 = Infinity, y1 = Infinity, x2 = -1, y2 = -1;
  const cells: number[] = [];
  for (let y = box.y1; y <= box.y2; y++) for (let x = box.x1; x <= box.x2; x++) {
    const i = y * W + x;
    if (!mask[i]) continue;
    cells.push(i);
    x1 = Math.min(x1, x); x2 = Math.max(x2, x); y1 = Math.min(y1, y); y2 = Math.max(y2, y);
  }
  return cells.length ? { x1, y1, x2, y2, cells } : null;
}

/** Whether `k` districts can plausibly hold `part`. */
const fits = (part: DistrictRect, k: number, { side, cellMax }: Limits): boolean =>
  Math.ceil((part.x2 - part.x1 + 1) / side) * Math.ceil((part.y2 - part.y1 + 1) / side) <= k && part.cells.length <= k * cellMax;

/**
 * `k` rectangles that together hold every cell of the ground, overlap nowhere and are each shrunk
 * to their own cells; `first` fixes the direction of the first cut ('x' runs along a row, 'y' along
 * a column). Each part is aimed at `limits`, which the caller checks.
 */
export function splitDistricts(ground: Ground, k: number, limits: Limits, first?: 'x' | 'y'): DistrictRect[] {
  const whole = shrink(ground, { x1: 0, y1: 0, x2: ground.W - 1, y2: ground.H - 1 });
  return whole ? divide(ground, whole, k, limits, first) : [];
}

function divide(ground: Ground, part: DistrictRect, k: number, limits: Limits, first?: 'x' | 'y'): DistrictRect[] {
  if (k <= 1) return [part];
  const W = ground.W;
  const k1 = Math.floor(k / 2), k2 = k - k1;
  const total = part.cells.length;
  let best: { cost: number; feasible: boolean; a: DistrictRect; b: DistrictRect } | null = null;
  for (const along of first ? [first] : (['x', 'y'] as const)) {
    // A cut along a row splits the rows; one along a column splits the columns.
    const rows = along === 'x';
    const lo = rows ? part.y1 : part.x1, hi = rows ? part.y2 : part.x2;
    const line = new Array<number>(hi - lo + 1).fill(0);
    for (const i of part.cells) { const x = i % W, y = (i - x) / W; line[(rows ? y : x) - lo]! += 1; }
    const span = rows ? part.x2 - part.x1 + 1 : part.y2 - part.y1 + 1;
    let before = 0;
    for (let p = lo + 1; p <= hi; p++) {
      before += line[p - 1 - lo]!;
      const after = total - before;
      if (before < MIN_SHARE * k1 * total / k || after < MIN_SHARE * k2 * total / k) continue;
      const gap = Math.min(line[p - 1 - lo]!, line[p - lo]!) / span;
      const cost = Math.abs(before - total * k1 / k) / total + GAP_WEIGHT * gap;
      const a = shrink(ground, rows ? { ...part, y2: p - 1 } : { ...part, x2: p - 1 })!;
      const b = shrink(ground, rows ? { ...part, y1: p } : { ...part, x1: p })!;
      const feasible = fits(a, k1, limits) && fits(b, k2, limits);
      if (!best || (feasible && !best.feasible) || (feasible === best.feasible && cost < best.cost)) best = { cost, feasible, a, b };
    }
  }
  if (!best) return [part];
  return [...divide(ground, best.a, k1, limits), ...divide(ground, best.b, k2, limits)];
}

/** The levels a district's ground stands on and the levels its water lies at, as the grids number them. */
export function districtGround(state: GridState, cells: readonly number[]): string {
  const W = state.template.width;
  const levels = new Set<number>(), water = new Set<number>();
  for (const i of cells) {
    const g = groundUnder(state, i % W, Math.floor(i / W));
    if (g.kind === 'mountain') levels.add(g.elevation);
    else if (g.kind === 'water') water.add(g.elevation);
    else if (g.kind === 'bare') levels.add(0);
  }
  const list = (s: Set<number>) => [...s].sort((p, q) => p - q).join(',');
  return `levels ${list(levels) || 'none'}; ${water.size ? `water at ${list(water)}` : 'no water'}`;
}
