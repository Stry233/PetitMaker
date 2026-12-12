/**
 * Sides, turns and lists of cells, as the kit's own functions share them. Pure: nothing here reads the map.
 */
import type { Rotation } from '../../../core/model/types';
import { cellKey } from '../../../core/grid/rect';
import { DOOR_ROTATION, OPPOSITE_DIR, ROTATION_FACING } from '../../../core/grid/directions';
import type { Cell, Rect } from './kit';

/** `items` in two lists, those `keeps` holds for and the rest, each in the order given. */
export function split<T>(items: readonly T[], keeps: (item: T) => boolean): [T[], T[]] {
  const kept: T[] = [], rest: T[] = [];
  for (const item of items) (keeps(item) ? kept : rest).push(item);
  return [kept, rest];
}

/** The first of `items` with the lowest score, each scored once: the one a stable sort by score puts first. */
export function least<T>(items: Iterable<T>, score: (item: T) => number): { item: T; score: number } | undefined {
  let best: { item: T; score: number } | undefined;
  for (const item of items) {
    const value = score(item);
    if (!best || value < best.score) best = { item, score: value };
  }
  return best;
}

export const pt = (c: Cell): string => `(${c.x},${c.y})`;
export const SIDES = { north: { x: 0, y: -1 }, south: { x: 0, y: 1 }, west: { x: -1, y: 0 }, east: { x: 1, y: 0 } } as const;
export type Side = keyof typeof SIDES;
export const SIDE_WORDS: Record<string, Side> = {
  n: 'north', north: 'north', top: 'north', up: 'north', s: 'south', south: 'south', bottom: 'south', down: 'south',
  w: 'west', west: 'west', left: 'west', e: 'east', east: 'east', right: 'east',
};
export const OPPOSITE: Record<Side, Side> = { north: 'south', south: 'north', west: 'east', east: 'west' };
/** The four cells beside a cell, as steps. */
export const STEPS4: readonly Cell[] = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
export const keyOf = (c: Cell): string => cellKey(c.x, c.y);

export const isCell = (v: unknown): v is Cell => typeof v === 'object' && v !== null && typeof (v as Cell).x === 'number' && typeof (v as Cell).y === 'number';

/** The turn whose front looks from `from` toward `to`: along the longer step from its middle to the nearest part of `to`, or to
 *  the middle of `to` when it stands inside. */
export function turnToward(from: Rect, to: Rect): Rotation {
  const fx = (from.x1 + from.x2 + 1) / 2, fy = (from.y1 + from.y2 + 1) / 2;
  let dx = Math.min(Math.max(fx, to.x1), to.x2 + 1) - fx, dy = Math.min(Math.max(fy, to.y1), to.y2 + 1) - fy;
  if (dx === 0 && dy === 0) { dx = (to.x1 + to.x2 + 1) / 2 - fx; dy = (to.y1 + to.y2 + 1) / 2 - fy; }
  return DOOR_ROTATION[Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'east' : 'west') : (dy >= 0 ? 'south' : 'north')];
}

/** The turn a front takes in the mirror image across a line running north-south ('x') or east-west ('y'). */
export function mirroredTurn(rot: Rotation, axis: 'x' | 'y'): Rotation {
  const side = ROTATION_FACING[rot];
  const flips = axis === 'x' ? side === 'east' || side === 'west' : side === 'north' || side === 'south';
  return flips ? DOOR_ROTATION[OPPOSITE_DIR[side]] : rot;
}

export function unique(cells: readonly Cell[]): Cell[] {
  const seen = new Set<string>();
  return cells.filter((c) => { const k = cellKey(c.x, c.y); if (seen.has(k)) return false; seen.add(k); return true; });
}
