/**
 * What a click would select under the pointer, for a view whose interface draws the hover preview
 * in screen space (the 3D view): a rect of cells on `grid`, and the object or placed blueprint the
 * press resolved to there, so a reader outlines that body without looking for it again.
 */
import { createSignal } from '../core/base/signal';
import type { GridId } from '../core/grid/grids';
import type { HoverBody } from '../tools/pointer/runtime';

interface HoverTarget {
  x: number; y: number; w: number; h: number; grid: GridId;
  /** Null over ground: a cell a press picks, or terrain. */
  body: HoverBody | null;
}

const target = createSignal<HoverTarget | null>(null);

export function setHoverTarget(next: HoverTarget | null): void {
  const current = target.get();
  const same = current === next || (!!current && !!next
    && current.x === next.x && current.y === next.y && current.w === next.w && current.h === next.h && current.grid === next.grid
    && current.body?.kind === next.body?.kind && current.body?.id === next.body?.id);
  if (!same) target.emit(next);
}

export function hoverTarget(): HoverTarget | null {
  return target.get();
}

export function onHoverTargetChange(listener: () => void): () => void {
  return target.subscribe(listener);
}
