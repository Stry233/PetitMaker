/*
 * The size a dragged line, rectangle or circle reads beside the pointer (EDIT-100): the
 * width and height, in cells, of the box around the cells the figure covers, handed with the
 * pointer's screen point to the channel the host carries.
 */
import type { MacroCoord } from '../../../core/model/types';
import type { RowSpan } from '../../../core/grid/cell-spans';
import type { ToolContext } from '../runtime/types';

/** The pointer's screen point and the figure's width and height in cells. */
interface FigureSize { x: number; y: number; w: number; h: number }

export interface FigureSizeChannel {
  /** Shows `size` beside the pointer; null takes it down. */
  figureSize: (size: FigureSize | null) => void;
}

/** A figure as a gesture holds it: its cells, or the row spans of a rectangle or circle. */
type Figure = { readonly cells: readonly MacroCoord[] } | { readonly spans: readonly RowSpan[] };

/** Reads the size of `figure` beside the pointer once it covers more than one cell; null, a single
 *  cell or a context with no screen point takes the reading down. */
export function showFigureSize(ctx: ToolContext & FigureSizeChannel, figure: Figure | null): void {
  const { screen } = ctx;
  const runs: readonly { x: number; y: number; w?: number }[] = !figure ? [] : 'cells' in figure ? figure.cells : figure.spans;
  if (!screen || runs.length === 0) { ctx.figureSize(null); return; }
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const run of runs) {
    left = Math.min(left, run.x);
    right = Math.max(right, run.x + (run.w ?? 1));
    top = Math.min(top, run.y);
    bottom = Math.max(bottom, run.y + 1);
  }
  const w = right - left, h = bottom - top;
  ctx.figureSize(w > 1 || h > 1 ? { x: screen.x, y: screen.y, w, h } : null);
}
