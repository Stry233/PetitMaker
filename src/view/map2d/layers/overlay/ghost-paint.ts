/**
 * The strokes the placement ghost and the preview card share: a ghost's footprint and outline, a
 * trimmed cell in the shape its trim leaves, and edge strokes. Each paints into the Graphics handed
 * to it.
 */
import type * as PIXI from 'pixi.js-legacy';
import { QUADRANT_PX, TILE_SIZE } from '../../geometry/world';
import { drawRoadShape, drawTrimmedBlock } from '../../draw/trim-shapes';
import { cellKey } from '../../../../core/grid/rect';
import type { GhostCell, GhostRequest, TrimmedCell } from '../../../../tools/pointer/runtime';
import { ghostOutline, ghostPlan } from '../../../shared/overlay/ghost-geometry';
import { mergeCellSpans, spansWithout, type CellSpan, type EdgeSegment } from '../../../../core/grid/cell-spans';
import type { Shift } from './paint';

/** The parts of a ghost request the painters read, past the `clear` request. */
export type DrawnGhost = Exclude<GhostRequest, { kind: 'clear' }>;

/** The cells on the ghost's own grid, merged into row spans, with the trimmed ones left out to be
 *  drawn in their own shape. Merged spans because a large drag shape holds tens of thousands of
 *  cells, and one rect per cell would tessellate that many Graphics rects per pointer move. */
export function ghostFootprint(p: DrawnGhost): { own: GhostCell[]; across: GhostCell[]; trim: TrimmedCell[]; spans: CellSpan[] } {
  // Cells naming another grid draw beside the shape as their own plain footprint; the card,
  // the trim and the outline belong to the cells on the ghost's own grid.
  const { own, across, trim } = ghostPlan(p.kind === 'cells' ? p.cells : [], p.grid, p.trim ?? []);
  const trimmed = new Set(trim.map((t) => cellKey(t.x, t.y)));
  const spans: CellSpan[] = p.kind === 'spans'
    ? spansWithout(p.spans, trim).map((sp) => ({ ...sp, grid: p.grid }))
    : mergeCellSpans(own.filter((c) => !trimmed.has(cellKey(c.x, c.y))).map(({ x, y }) => ({ x, y, grid: p.grid })));
  return { own, across, trim, spans };
}

/** The outline of the ghost's own cells, its trimmed cells in their own shape. */
export function ghostEdges(p: DrawnGhost, own: readonly GhostCell[], trim: readonly TrimmedCell[]): EdgeSegment[] {
  return ghostOutline(p.kind === 'spans' ? { spans: p.spans } : { cells: own }, trim);
}

/** One trimmed cell in the shape the trim leaves it: a road tile through the road painter the
 *  committed tile goes through, a block through its quadrants (`patch` picks the inner fan
 *  winding for a Γ fillet, as the committed terrain draws it). */
export function paintTrimmedCell(g: PIXI.Graphics, t: TrimmedCell, shift: Shift, fill: { color: number; alpha: number }): void {
  if (t.road) {
    const box = { x: t.x * TILE_SIZE + shift.x, y: t.y * TILE_SIZE + shift.y, w: TILE_SIZE, h: TILE_SIZE };
    drawRoadShape(g, t.corners, t.road, box, fill);
    return;
  }
  const block = { bx: t.x * TILE_SIZE + shift.x, by: t.y * TILE_SIZE + shift.y, halfSize: QUADRANT_PX };
  drawTrimmedBlock(g, t.corners, block, { ...fill, patchOnly: t.patch });
}

/** Strokes `edges` in `line`, leaving the line style set. `scale` is the side of the edges' grid
 *  cells in map cells. */
export function strokeEdges(
  g: PIXI.Graphics, edges: readonly EdgeSegment[], shift: Shift, scale: number, line: { width: number; color: number; alpha: number },
): void {
  const px = scale * TILE_SIZE;
  g.lineStyle(line.width, line.color, line.alpha);
  for (const e of edges) {
    g.moveTo(e.ax * px + shift.x, e.ay * px + shift.y);
    g.lineTo(e.bx * px + shift.x, e.by * px + shift.y);
  }
}
