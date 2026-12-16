/*
 * Laying a composed furniture set in the dressing pass: every piece of one candidate through
 * `tryDecorate`, charged to a ledger that holds furniture to its share of every region's load, or
 * none of it. A laid set keeps a walk of one cell round it that no later set's piece takes, so two
 * sets never run together, and a set no more than two cells behind another along its mirror line
 * shares that line, so neighbours read either aligned or apart.
 */
import { DIR_OFFSETS, DIRECTIONS, type Direction } from '../../../../../core/grid/directions';
import { flatIndex, type Rect } from '../../../../../core/grid/rect';
import type { MacroCoord, PlacedObject } from '../../../../../core/model/types';
import { spacingClash } from '../../../../../rules/placement/spacing';
import { getCatalogItem, itemRole } from '../../../../../state/catalog/catalog';
import { ShareBudget } from '../../../load-budget';
import { objectRect } from '../../../../../state/objects/object-geometry';
import { forEachFootprintCell, removePlaced, tryDecorate, type PlaceCtx } from '../../../../placement/object';
import type { SetPlan } from '../../../../sets/compose';
import { piecesAt } from '../../../../sets/frame';

/** The most of a region's load limit furniture may take; the planting keeps the rest. */
const FURNITURE_SHARE = 0.3;

/** Where sets are laid: the placement, the furniture ledger, and the cells the sets laid so far
 *  cover with their walks. */
export interface SetLaying {
  place: PlaceCtx;
  budget: ShareBudget;
  walks: Set<number>;
  /** The frame and mirror line of every set laid with one. */
  lines: SetLine[];
}

/** A laid set's frame and the line it mirrors about: `x` a line across x (x = `at`), `y` across y. */
interface SetLine {
  frame: Rect;
  axis: 'x' | 'y';
  at: number;
}

/** The widest walk between two sets in line that still reads them as neighbours, in cells. */
const NEIGHBOUR_WALK = 2;

/** Which cells a piece may cover. */
type Open = (x: number, y: number) => boolean;

/** A candidate set, where its frame stands (half cells allowed), and the line through its frame's
 *  middle it mirrors about, `x` for a set opening north or south; none for a single piece. */
export interface SetTry {
  plan: SetPlan;
  at: MacroCoord;
  axis?: 'x' | 'y';
}

/** Whether `object` is furniture: an item of the build-menu tabs. */
const isFurniture = (object: Pick<PlacedObject, 'catalogId'>): boolean => itemRole(getCatalogItem(object.catalogId)) === 'decor';

export function setLaying(place: PlaceCtx): SetLaying {
  return { place, budget: new ShareBudget(place.state, FURNITURE_SHARE, isFurniture), walks: new Set(), lines: [] };
}

/** Whether a cell of `place`'s map is paved, off-map cells reading as unpaved. */
export const pavedIn = ({ roads, state }: PlaceCtx) => (x: number, y: number): boolean =>
  x >= 0 && y >= 0 && x < state.template.width && y < state.template.height && roads.has(flatIndex(x, y, state.template.width));

/** The street a kerb cell of `place`'s map faces: a kerb is open ground with exactly one paved side;
 *  null for a paved cell, a corner and ground off the streets. */
export function kerbFacing(place: PlaceCtx): (x: number, y: number) => Direction | null {
  const paved = pavedIn(place);
  return (x, y) => {
    if (paved(x, y)) return null;
    const faces = DIRECTIONS.filter((d) => paved(x + DIR_OFFSETS[d].dx, y + DIR_OFFSETS[d].dy));
    return faces.length === 1 ? faces[0]! : null;
  };
}

/** Series of the sets laid just before that the next one does not draw, so neighbours differ. */
const RECENT_SERIES = 2;

/** The series a run of sets drew last: `avoid` names those the next set leaves out, `note` records
 *  the series a set was drawn from. */
export function recentSeries(): { avoid: () => string[]; note: (series: string | null | undefined) => void } {
  const recent: string[] = [];
  return { avoid: () => recent.slice(-RECENT_SERIES), note: (series) => { if (series) recent.push(series); } };
}

/** `kinds` from the one `draw` picks, the rest after it in their own order: the kinds a place or a
 *  yard tries, the one drawn for it first. */
export const drawnFirst = <T>(kinds: readonly T[], draw: number): T[] => {
  const k = draw % kinds.length;
  return [...kinds.slice(k), ...kinds.slice(0, k)];
};

/** The first of `tries` that lays whole on the cells `openFor` accepts for it, with a walk round it
 *  that no later set takes; null when none does, and then nothing of it stays on the map. */
export function layFirst(laying: SetLaying, openFor: (t: SetTry) => Open, tries: readonly SetTry[]): PlacedObject[] | null {
  for (const t of tries) {
    const line = lineOf(t);
    if (line && laying.lines.some((other) => outOfStep(line, other))) continue;
    const laid = laySet(laying, openFor(t), t.plan, t.at);
    if (!laid) continue;
    const { width: W, height: H } = laying.place.state.template;
    walkRound(laid.flatMap((o) => cellsOf(o).map((c) => flatIndex(c.x, c.y, W))), W, H, laying.walks);
    if (line) laying.lines.push(line);
    return laid;
  }
  return null;
}

/** `t`'s frame and mirror line, when it names one. */
function lineOf({ plan, at, axis }: SetTry): SetLine | null {
  if (!axis) return null;
  const frame = { x: at.x, y: at.y, w: plan.w, h: plan.h };
  return { frame, axis, at: axis === 'x' ? at.x + plan.w / 2 : at.y + plan.h / 2 };
}

/** Whether `a` stands in line behind `b` along their mirror lines, no more than `NEIGHBOUR_WALK` from
 *  it, on a line of its own. */
function outOfStep(a: SetLine, b: SetLine): boolean {
  if (a.axis !== b.axis || a.at === b.at) return false;
  const [lo, hi, across] = a.axis === 'x' ? ['x', 'w', ['y', 'h']] as const : ['y', 'h', ['x', 'w']] as const;
  const inLine = a.frame[lo] < b.frame[lo] + b.frame[hi] && b.frame[lo] < a.frame[lo] + a.frame[hi];
  const [p, q] = across;
  const walk = Math.max(b.frame[p] - (a.frame[p] + a.frame[q]), a.frame[p] - (b.frame[p] + b.frame[q]));
  return inLine && walk <= NEIGHBOUR_WALK;
}

/** `plan` laid with its frame at `at` (half cells allowed), every piece on cells `open` accepts and
 *  off every walk, or none of it. */
function laySet({ place, budget, walks }: SetLaying, open: Open, plan: SetPlan, at: MacroCoord): PlacedObject[] | null {
  const W = place.state.template.width;
  const wanted = piecesAt(plan, at);
  if (!wanted.every((o) => cellsOf(o).every((c) => open(c.x, c.y) && !walks.has(flatIndex(c.x, c.y, W))))) return null;
  for (const o of wanted) budget.change(o, 1);
  const uncharge = (): void => { for (const o of wanted) budget.change(o, -1); };
  if (!budget.fits) { uncharge(); return null; }
  const laid: PlacedObject[] = [];
  for (const o of wanted) {
    const item = getCatalogItem(o.catalogId);
    const stands = item && spacingClash(place.state, item, objectRect(o, item)) === null
      ? tryDecorate(place, o.catalogId, o.position.x, o.position.y, o.rotation) : null;
    if (!stands) {
      for (const done of [...laid].reverse()) removePlaced(place, done);
      uncharge();
      return null;
    }
    laid.push(stands);
  }
  return laid;
}

/** The cells `o`'s footprint covers. */
function cellsOf(o: PlacedObject): MacroCoord[] {
  const out: MacroCoord[] = [];
  forEachFootprintCell(o, (x, y) => out.push({ x, y }));
  return out;
}

/** Add `cells` and a walk of one cell round them, on a map `W` by `H`, to `into`. */
function walkRound(cells: Iterable<number>, W: number, H: number, into: Set<number>): void {
  for (const i of cells) {
    const x = i % W, y = (i - x) / W;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < W && ny < H) into.add(flatIndex(nx, ny, W));
    }
  }
}
