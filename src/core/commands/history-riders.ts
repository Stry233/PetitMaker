/**
 * The values a history entry carries beside its cells and objects: the port each is read and
 * written through, the pairs an entry keeps, and how pairs fold, invert and write back. The
 * executor decides when a pair is recorded.
 */
import type { GridState, MacroCoord } from '../model/types';

/**
 * A value on the map that changes with a step and that undo and redo restore with it, for whoever
 * owns it: an entry whose step changed it keeps the value before and after under `key`. The kernel
 * never looks inside a value; `undefined` is never one.
 */
export interface HistoryRider<T = unknown> {
  /** Names the rider's pair on an entry; no two riders of one executor share it. */
  readonly key: string;
  read(state: GridState): T;
  write(state: GridState, value: T): void;
  /** The value after a command that touched `objects` (ids) and `cells`, read once it has applied;
   *  undefined when the command left the value as it was. */
  afterEdit?(state: GridState, objects: readonly string[], cells: readonly MacroCoord[]): T | undefined;
}

/** One rider's value around a step. */
export interface RiderPair { readonly before: unknown; readonly after: unknown }

/** The pairs an entry carries, by rider key. */
export type RiderPairs = Readonly<Record<string, RiderPair>>;

/** `pairs` with `rider`'s pair ending at `after`: the pair's own `before` when it has one, else `before`. */
export function withRider(pairs: RiderPairs | undefined, key: string, before: unknown, after: unknown): RiderPairs {
  const had = pairs?.[key];
  return { ...pairs, [key]: { before: had ? had.before : before, after } };
}

/** The pairs a run of steps carries as one step, oldest first: each rider's first `before` and
 *  last `after`. Undefined when the run carries none. */
export function mergedRiders(run: readonly (RiderPairs | undefined)[]): RiderPairs | undefined {
  let merged: RiderPairs | undefined;
  for (const pairs of run) {
    if (!pairs) continue;
    for (const key of Object.keys(pairs)) merged = withRider(merged, key, pairs[key]!.before, pairs[key]!.after);
  }
  return merged;
}

/** `pairs` as the step that takes theirs back carries them: every pair swapped. */
export function inverseRiders(pairs: RiderPairs): RiderPairs {
  return Object.fromEntries(Object.entries(pairs).map(([key, pair]) => [key, { before: pair.after, after: pair.before }]));
}

/** Writes `side` of each pair in `pairs` onto `state` through its rider; a pair no rider in
 *  `riders` answers for is left alone. */
export function writeRiders(
  pairs: RiderPairs | undefined, side: 'before' | 'after', state: GridState, riders: readonly HistoryRider[],
): void {
  if (!pairs) return;
  for (const rider of riders) {
    const pair = pairs[rider.key];
    if (pair) rider.write(state, pair[side]);
  }
}
