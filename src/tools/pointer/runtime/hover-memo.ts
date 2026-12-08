import type { GridState } from '../../../core/model/types';

/** What a hover computation reads of the map besides its own inputs: every field a rule reads is
 *  either bumped in place (the edit counters) or replaced whole (locks, the unsettled set). */
function mapKey(state: GridState, registry: object): unknown[] {
  return [state, registry, state.cellsVersion, state.objectsVersion, state.lockedLayers, state.unsettled, state.ignoreChunkLoad, state.template];
}

/**
 * The last value a hover worked out, kept while its inputs, the map and the rules stand as they
 * were, so pointer events inside one cell and the cursor's verdict for that cell share one
 * computation. Inputs compare by identity; `undefined` inputs never keep anything.
 */
export class HoverMemo<T> {
  private key: unknown[] | null = null;
  private value: T | undefined;

  get(ctx: { state: GridState; registry: object }, inputs: readonly unknown[] | undefined, compute: () => T): T {
    if (!inputs) return compute();
    const key = [...mapKey(ctx.state, ctx.registry), ...inputs];
    const kept = this.key;
    if (kept && kept.length === key.length && kept.every((k, i) => Object.is(k, key[i]))) return this.value as T;
    const value = compute();
    this.key = key;
    this.value = value;
    return value;
  }

  clear(): void {
    this.key = null;
    this.value = undefined;
  }
}
