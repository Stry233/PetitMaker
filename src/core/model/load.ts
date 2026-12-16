import { CHUNK_LOAD_LIMIT, LOAD_DECIMALS } from '../game/profile';
import type { GridState } from './types';

export function isChunkLoadEnforced(state: GridState): boolean {
  return !state.ignoreChunkLoad;
}

/** Decimal places a load is kept at: finer than the game shows, since an object's load is split
 *  among regions by the share of its footprint in each. */
const KEPT_DECIMALS = 6;

/** Quantize arithmetic so repeated additions and removals preserve exact budget boundaries. */
export function roundLoad(value: number): number {
  const scale = 10 ** KEPT_DECIMALS;
  return Math.round(value * scale) / scale;
}

/** A load as the game shows it. */
export function shownLoad(value: number): number {
  const scale = 10 ** LOAD_DECIMALS;
  return Math.round(value * scale) / scale;
}

/** Whether a region's (quantized) load is past the limit. */
export function isOverBudget(load: number): boolean {
  return load > CHUNK_LOAD_LIMIT;
}

/** An already overloaded region permits changes that do not increase its load. */
export function exceedsLoadBudget(current: number, change: number): boolean {
  return change > 0 && isOverBudget(roundLoad(current + change));
}
