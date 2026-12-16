/*
 * The figure a shape drag lays or takes back: a line, rectangle or circle from the drag's origin to
 * its end, as cells or as row spans, and the end a held Shift constrains it to. Pure and map-free.
 */
import type { MacroCoord } from '../base/coords';
import type { RowSpan } from './cell-spans';
import { circleCells, circleSpans, expandLine, line4, outlineCells, rectCells, rectSpans, type CellLink } from './shapes';

/** The drag shapes a tool can lay or take back by dragging a box out. */
export type DragShapeKind = 'line' | 'rect' | 'circle';

/**
 * The cells a drag shape covers — one builder, so a ghost and the commit behind it cannot draw
 * different figures, and so the eraser takes back exactly the shape the brush lays.
 *
 * `brushSize` widens a line only: a rectangle and a circle are the size they were dragged out to.
 * With `outline`, a rectangle or circle is its edge alone (`outlineCells`); a line is unchanged.
 */
export function dragShapeCells(
  shape: DragShapeKind, origin: MacroCoord, end: MacroCoord, brushSize: number, outline?: CellLink,
): MacroCoord[] {
  switch (shape) {
    case 'line': return expandLine(line4(origin.x, origin.y, end.x, end.y), brushSize);
    case 'rect': return outlined(rectCells(origin, end), outline);
    case 'circle': return outlined(circleCells(origin, Math.abs(end.x - origin.x), Math.abs(end.y - origin.y)), outline);
  }
}

const outlined = (cells: MacroCoord[], outline: CellLink | undefined): MacroCoord[] => (outline ? outlineCells(cells, outline) : cells);

/** The same figure as row spans, for a preview that must not expand a map-size drag to a cell list.
 *  A line has no span form (it is not row-convex), so it is built as cells and left to the caller. */
export function dragShapeSpans(
  shape: 'rect' | 'circle', origin: MacroCoord, end: MacroCoord,
): RowSpan[] {
  return shape === 'rect'
    ? rectSpans(origin, end)
    : circleSpans(origin, Math.abs(end.x - origin.x), Math.abs(end.y - origin.y));
}

/** Shift-constrained shape endpoint (relative to the drag origin):
 *  - 'line'  snaps to the nearest of horizontal, vertical, or 45-degree diagonal
 *  - 'rect' / 'circle' snap to a perfect square / round circle (equal extents)
 *  Pure and unit-tested; the tools call it only while Shift is held. */
export function snapShapeEnd(
  origin: MacroCoord,
  end: MacroCoord,
  mode: DragShapeKind,
): MacroCoord {
  const dx = end.x - origin.x, dy = end.y - origin.y;
  const adx = Math.abs(dx), ady = Math.abs(dy);
  const sx = dx < 0 ? -1 : 1, sy = dy < 0 ? -1 : 1;
  if (mode === 'line') {
    // octant snap: within ~22.5 degrees of an axis -> that axis, else diagonal.
    // tan(22.5) ~= 0.4142, so the shorter leg must be under 0.4142x the longer.
    const T = 0.4142;
    if (ady <= adx * T) return { x: end.x, y: origin.y };          // horizontal
    if (adx <= ady * T) return { x: origin.x, y: end.y };          // vertical
    const d = Math.max(adx, ady);
    return { x: origin.x + sx * d, y: origin.y + sy * d };         // diagonal
  }
  // rect + circle: equal extents on both axes, following the drag direction
  const d = Math.max(adx, ady);
  return { x: origin.x + sx * d, y: origin.y + sy * d };
}
