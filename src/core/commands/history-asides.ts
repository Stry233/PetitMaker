/**
 * The steps a history keeps beside its map entries: the port they read and write through, their
 * shape, and how a list of them is read and renumbered. The executor owns the lists and decides
 * when a step is recorded, crossed or dropped.
 */
import type { SourceContext } from '../provenance/types';

/**
 * Editor state the history carries beside the map (the editor's object selection): a step records
 * the value it found, and undo and redo write back the value each side of it showed. The executor
 * never looks inside a value; `undefined` is never one.
 */
export interface HistoryAside<T = unknown> {
  read(): T;
  /** Show `value` again; the owner may narrow it to what the map still holds. */
  write(value: T): void;
  /** Whether two values show the same thing: a step whose undo or redo would show nothing new is
   *  passed over and forgotten. */
  same(a: T, b: T): boolean;
}

/** A change of the aside alone, standing above the first `at` map entries of its stack: `before`
 *  is what undo writes and `after` what redo writes, each refreshed as the step is crossed. */
export interface AsideStep {
  readonly at: number;
  readonly before: unknown;
  readonly after: unknown;
  /** The source the step was recorded under, kept as undo and redo carry it across. */
  readonly source: SourceContext;
}

/** The aside around one map entry: `before` as the entry was recorded or last redone, `after` as it
 *  was last undone (`undefined` until then). */
export interface AsideSpan {
  before: unknown;
  after: unknown;
}

/** The aside step on top of `asides` over a stack `depth` long, or null where a map entry is or no
 *  aside is attached. */
export function topAside(port: HistoryAside | null, asides: readonly AsideStep[], depth: number): AsideStep | null {
  const top = asides[asides.length - 1];
  return port && top && top.at >= depth ? top : null;
}

/** Forgets the aside steps on top whose `side` already shows `now`; whether any went. */
export function dropSpent(port: HistoryAside | null, asides: AsideStep[], depth: number, side: 'before' | 'after', now: unknown): boolean {
  let dropped = false;
  for (let top = topAside(port, asides, depth); port && top && port.same(top[side], now); top = topAside(port, asides, depth)) {
    asides.pop();
    dropped = true;
  }
  return dropped;
}

/** Whether some aside step on top of `asides` (over an empty map stack) would show something new. */
export function liveAside(port: HistoryAside | null, asides: readonly AsideStep[], side: 'before' | 'after'): boolean {
  if (!port || asides.length === 0) return false;
  const now = port.read();
  return asides.some((step) => !port.same(step[side], now));
}

/** `asides` with every step at or below the top of a map stack `depth` long, after entries left
 *  it; the same list when none stood above. */
export function settleAsides(asides: AsideStep[], depth: number): AsideStep[] {
  return asides.some((step) => step.at > depth) ? asides.map((step) => (step.at > depth ? { ...step, at: depth } : step)) : asides;
}

/** `asides` after the map entries from `start` up folded into runs that began at `begins`: a step
 *  stands above the folded step its place fell in. The same list when none stood above `start`. */
export function foldAsides(asides: AsideStep[], start: number, begins: readonly number[]): AsideStep[] {
  if (!asides.some((step) => step.at > start)) return asides;
  return asides.map((step) => (step.at > start ? { ...step, at: start + begins.filter((begin) => begin < step.at).length } : step));
}
