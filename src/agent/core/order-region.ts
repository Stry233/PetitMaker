/**
 * The region on an order's record: written from the painted cells when the order is filed and read
 * back as cells at every launch of its job, so a job works in the region it was given whatever the
 * page holds since.
 */
import type { MacroCoord } from '../../core/base/coords';
import { isSafeIndex } from '../../core/base/guards';
import { regionBounds } from '../../core/grid/rect';
import type { OrderRegion } from './types';

/** `cells` as an order records them, or null for no region (`[]`, the whole map). Cells off the
 *  whole-number lattice are recorded by their bounds alone. */
export function orderRegion(cells: readonly MacroCoord[]): OrderRegion | null {
  const bounds = regionBounds(cells);
  if (!bounds) return null;
  if (!cells.every((c) => isSafeIndex(c.x) && isSafeIndex(c.y))) return bounds;
  const spans: number[] = [];
  for (const c of [...cells].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const last = spans.length - 1;
    if (last > 0 && spans[last - 2] === c.y && c.x <= spans[last]! + 1) spans[last] = Math.max(spans[last]!, c.x);
    else spans.push(c.y, c.x, c.x);
  }
  return { ...bounds, spans };
}

/** The cells `region` records, or undefined where it kept none or its spans leave its own bounds. */
export function orderRegionCells(region: OrderRegion): MacroCoord[] | undefined {
  const { spans } = region;
  if (!spans || spans.length === 0 || spans.length % 3 !== 0) return undefined;
  const cells: MacroCoord[] = [];
  for (let i = 0; i < spans.length; i += 3) {
    const y = spans[i]!, from = spans[i + 1]!, to = spans[i + 2]!;
    if (y < region.y1 || y > region.y2 || from < region.x1 || to > region.x2 || from > to) return undefined;
    for (let x = from; x <= to; x++) cells.push({ x, y });
  }
  return cells;
}
