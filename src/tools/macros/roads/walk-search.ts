/** The cheapest walk between cells, one or two cells wide, over ground its caller classifies. */
import { NEIGHBORS4 } from '../../../core/grid/directions';
import { cellKey } from '../../../core/grid/rect';
import type { MacroCoord } from '../../../core/model/types';

const STEPS4: readonly MacroCoord[] = NEIGHBORS4.map(([x, y]) => ({ x, y }));
const keyOf = (c: MacroCoord): string => cellKey(c.x, c.y);

/**
 * The cells of a walk `width` wide from any of `sources` to `goal`: the cheapest in steps, where a turn costs
 * more than a step and paving already laid costs least, so walks run straight and share their way. `kind`
 * says what a walk meets at a cell: 0 where it cannot go, 1 open ground, 2 paving already laid, 3 what gives
 * way to it at a price. Null where no walk reaches the goal.
 */
export function cheapestWalk(
  kind: (c: MacroCoord) => number, sources: readonly MacroCoord[], goal: MacroCoord, width: number, must: readonly MacroCoord[] = [],
): MacroCoord[] | null {
  const block = (c: MacroCoord): MacroCoord[] => (width > 1 ? [c, { x: c.x + 1, y: c.y }, { x: c.x, y: c.y + 1 }, { x: c.x + 1, y: c.y + 1 }] : [c]);
  const stands = (c: MacroCoord): boolean => block(c).every((k) => kind(k) > 0);
  const anchors = (c: MacroCoord): MacroCoord[] => (
    width > 1 ? [c, { x: c.x - 1, y: c.y }, { x: c.x, y: c.y - 1 }, { x: c.x - 1, y: c.y - 1 }] : [c]
  ).filter(stands);
  // Where the walk must lie on given cells (the two before a door on a house's centre line), it ends covering them all.
  const covers = (a: MacroCoord): boolean => must.every((m) => block(a).some((c) => c.x === m.x && c.y === m.y));
  const goals = new Set(anchors(goal).filter(covers).map(keyOf));
  if (goals.size === 0) return null;
  interface Step { c: MacroCoord; d: number; k: string }
  const best = new Map<string, number>(), back = new Map<string, Step | null>();
  const buckets: Step[][] = [];
  const push = (c: MacroCoord, d: number, cost: number, from: Step | null): void => {
    const k = `${c.x},${c.y},${d}`;
    if ((best.get(k) ?? Infinity) <= cost) return;
    best.set(k, cost); back.set(k, from);
    (buckets[cost] ??= []).push({ c, d, k });
  };
  for (const s of sources) for (const a of anchors(s)) push(a, -1, 0, null);
  for (let cost = 0; cost < buckets.length; cost++) {
    for (const cur of buckets[cost] ?? []) {
      if (best.get(cur.k) !== cost) continue;
      if (goals.has(keyOf(cur.c))) {
        const cells = new Map<string, MacroCoord>();
        for (let at0: Step | null = cur; at0; at0 = back.get(at0.k) ?? null) for (const c of block(at0.c)) cells.set(keyOf(c), c);
        return [...cells.values()];
      }
      STEPS4.forEach((s, d) => {
        const n = { x: cur.c.x + s.x, y: cur.c.y + s.y };
        if (!stands(n)) return;
        const step = block(n).every((k) => kind(k) === 2) ? 1 : block(n).some((k) => kind(k) === 3) ? 14 : 4;
        push(n, d, cost + step + (cur.d !== -1 && cur.d !== d ? 6 : 0), cur);
      });
    }
  }
  return null;
}
