import type { MacroCoord } from '../types';
import { cellsBounds, snapHalf } from '../../grid/rect';
import { gridSize } from '../../grid/grid-convert';
import type { GridId } from '../../grid/grids';
import { GRIDS, PLACEMENT_GRID, TERRAIN_GRID } from '../../game/profile';
import { wholeCellsInRegion } from '../../grid/footprint';

/** A box by its edge coordinates in cell units, cell (x, y) spanning [x, x + 1). */
export interface CellEdges { left: number; top: number; right: number; bottom: number }

/** The fixed endpoint and original axis survive a drag through a one-cell span. `pointer` is the
 *  moved endpoint's cell corner, rounded to the half-cell lattice. */
function resizeMeasurement(points: readonly [MacroCoord, MacroCoord], endpoint: 0 | 1, pointer: MacroCoord): [MacroCoord, MacroCoord] {
  const next: [MacroCoord, MacroCoord] = [{ ...points[0] }, { ...points[1] }];
  const fixed = points[endpoint === 0 ? 1 : 0];
  next[endpoint] = points[0].y === points[1].y
    ? { x: snapHalf(pointer.x), y: fixed.y }
    : { x: fixed.x, y: snapHalf(pointer.y) };
  return next;
}

/** `resizeMeasurement` with the moved end's cell kept on a `width` by `height` map. */
export function resizeMeasurementOn(
  size: { width: number; height: number }, points: readonly [MacroCoord, MacroCoord], endpoint: 0 | 1, cell: MacroCoord,
): [MacroCoord, MacroCoord] {
  return resizeMeasurement(points, endpoint, {
    x: Math.max(0, Math.min(size.width - 1, cell.x)),
    y: Math.max(0, Math.min(size.height - 1, cell.y)),
  });
}

/** Inclusive cell extents of cells of `grid`, in map cells: cells 0 through 83 occupy 84 cells, not
 *  83 centre-to-centre intervals. A measurement's cells sit at half-cell corners on the placement grid. */
export function cellEdges(cells: readonly MacroCoord[], grid: GridId = PLACEMENT_GRID): CellEdges | null {
  const box = cellsBounds(cells);
  const s = gridSize(grid);
  return box && { left: box.x * s, top: box.y * s, right: (box.x + box.w) * s, bottom: (box.y + box.h) * s };
}

/** The edges, in map cells, a region of terrain cells is measured by: the cells drawn, or with
 *  `wholeCells` the whole object-grid cells inside them (`wholeCellsInRegion`). */
export function regionEdges(cells: readonly MacroCoord[], wholeCells: boolean): CellEdges | null {
  if (wholeCells) {
    const r = wholeCellsInRegion(cells);
    return r && { left: r.x, top: r.y, right: r.x + r.w, bottom: r.y + r.h };
  }
  const drawn = cellEdges(cells, TERRAIN_GRID);
  const { offset } = GRIDS[TERRAIN_GRID];
  return drawn && { left: drawn.left + offset.x, top: drawn.top + offset.y, right: drawn.right + offset.x, bottom: drawn.bottom + offset.y };
}

/** A measurement's ruler, in css px at the cell size it is drawn for (the view's own on screen, so
 *  the ruler keeps its size at every zoom), outward from the measured cells' edge: where its line
 *  stands, a cell's and a fifth cell's bead radius, how far its end bars reach, and its count's
 *  letter size and the room the badge takes round the text. Below `everyCellFromPx` css px a cell
 *  only every fifth cell keeps a bead. A badge that would take more than `labelShare` of the
 *  measurement's length stands outside the line, `awayGap` clear of the end bars' reach. `rim` and
 *  `beadEdge` are the widths of the badge's and a bead's outline. A ruler that reads a frame's own
 *  size stands `frameGap` off the frame, so its bars and its badge on the line leave a gap to the
 *  frame's outline and selection border. */
export const RULER = {
  line: 6, bead: 1.6, fifthBead: 2.6, endPast: 5, fontPx: 13, padX: 7, padY: 3, everyCellFromPx: 9,
  labelShare: 0.5, awayGap: 2, rim: 1.6, beadEdge: 0.9, frameGap: 12,
} as const;

/** How many cells apart a ruler drawn for `cellPixels` css px a cell keeps its beads. */
export function rulerBeadStep(cellPixels: number): 1 | 5 {
  return cellPixels >= RULER.everyCellFromPx ? 1 : 5;
}

/** A length readout's span on the outer edge of what it reads, in cells: from `from` along `along`
 *  for `cells`, `normal` pointing away from the box read. `standOff` is how far the ruler stands
 *  off that edge, in the ruler's css px; a measurement's lies on it. */
export interface RulerSpan {
  box: CellEdges;
  standOff?: number;
  value: number;
  from: MacroCoord;
  along: MacroCoord;
  normal: MacroCoord;
  cells: number;
}

/** The span that reads `box` along x (`level`) or along y, under or right of it, or with `flipped`
 *  over or left of it. */
function boxSpan(box: CellEdges, level: boolean, flipped: boolean): RulerSpan {
  const { left, top, right, bottom } = box;
  const s = flipped ? -1 : 1;
  if (level) {
    const from = { x: left, y: s > 0 ? bottom : top };
    return { box, value: snapHalf(right - left), from, along: { x: 1, y: 0 }, normal: { x: 0, y: s }, cells: right - left };
  }
  const from = { x: s > 0 ? right : left, y: top };
  return { box, value: snapHalf(bottom - top), from, along: { x: 0, y: 1 }, normal: { x: s, y: 0 }, cells: bottom - top };
}

/** A measurement's span: along the row or the column its two end cells share. */
export function rulerSpan(points: readonly [MacroCoord, MacroCoord], flipped = false): RulerSpan {
  return boxSpan(cellEdges(points)!, points[0].y === points[1].y, flipped);
}

/** The two spans that read a frame's own size, a zone's or a region's: its width under its lower
 *  edge and its height beside its right edge, each standing clear of the frame. */
export function edgeRulers(box: CellEdges): [RulerSpan, RulerSpan] {
  return [{ ...boxSpan(box, true, false), standOff: RULER.frameGap }, { ...boxSpan(box, false, false), standOff: RULER.frameGap }];
}

/** The point `alongCells` along a ruler and `outPx` css px out from where it stands (its edge, or
 *  `standOff` off it), at `cellPixels` css px a cell. */
export function rulerPoint(span: RulerSpan, alongCells: number, outPx: number, cellPixels: number): MacroCoord {
  const out = (outPx + (span.standOff ?? 0)) / cellPixels;
  return {
    x: span.from.x + span.along.x * alongCells + span.normal.x * out,
    y: span.from.y + span.along.y * alongCells + span.normal.y * out,
  };
}

/** A count's width in css px as its digits give it, the estimate hit tests, the make-way rule and a
 *  view that places a badge before it letters it share. */
export function rulerCountPx(value: number): number {
  return String(value).length * RULER.fontPx * 0.62;
}

/** A badge's css px across the ruler and along it, for a count `textPx` wide. On an upright ruler
 *  the badge is never narrower than tall. */
function badgePx(span: RulerSpan, textPx: number): { wPx: number; hPx: number; alongPx: number; acrossPx: number } {
  const hPx = RULER.fontPx * 1.3 + RULER.padY * 2;
  const level = span.along.x !== 0;
  const wPx = Math.max(textPx + RULER.padX * 2, level ? 0 : hPx);
  return { wPx, hPx, alongPx: level ? wPx : hPx, acrossPx: level ? hPx : wPx };
}

/** Whether a ruler drawn for `cellPixels` css px a cell stands its badge off its line: where the
 *  badge would take more than `RULER.labelShare` of the measurement's length, so the line, its bars
 *  and its beads stay in view. One rule on screen and in a picture. */
export function rulerLabelAway(span: RulerSpan, cellPixels: number): boolean {
  return badgePx(span, rulerCountPx(span.value)).alongPx > span.cells * cellPixels * RULER.labelShare;
}

/** A ruler's badge at `cellPixels` css px a cell: its centre and its size, in cells, for a count
 *  `textPx` css px wide. It stands on the line's middle, or where it makes way (`rulerLabelAway`)
 *  outside the line, facing its middle and clear of the end bars. Where it would cover `avoid` (a
 *  zone's caption that reaches past the zone) it stands past that box's far side instead. Where
 *  what it reads lies in `within`, the frame of the picture it is drawn in, it never stands past
 *  that frame, which would cut it; a ruler wholly outside the picture stays outside. */
export function rulerBadge(
  span: RulerSpan, cellPixels: number, textPx: number, avoid?: CellEdges | null, within?: CellEdges | null,
): { at: MacroCoord; w: number; h: number } {
  const { wPx, hPx, acrossPx } = badgePx(span, textPx);
  const w = wPx / cellPixels, h = hPx / cellPixels;
  // A box wider than the frame stands on the frame's middle.
  const hold = (c: number, half: number, from: number, to: number): number =>
    (to - from < half * 2 ? (from + to) / 2 : Math.min(to - half, Math.max(from + half, c)));
  const { box } = span;
  const pictured = !!within && box.left < within.right && box.right > within.left && box.top < within.bottom && box.bottom > within.top;
  const held = (p: MacroCoord): { at: MacroCoord; w: number; h: number } => ({
    at: pictured ? { x: hold(p.x, w / 2, within.left, within.right), y: hold(p.y, h / 2, within.top, within.bottom) } : p, w, h,
  });
  const out = rulerLabelAway(span, cellPixels) ? RULER.line + RULER.endPast + RULER.awayGap + acrossPx / 2 : RULER.line;
  const at = rulerPoint(span, span.cells / 2, out, cellPixels);
  if (!avoid || at.x + w / 2 <= avoid.left || at.x - w / 2 >= avoid.right || at.y + h / 2 <= avoid.top || at.y - h / 2 >= avoid.bottom) return held(at);
  // How far `avoid` reaches past the ruler's edge along its normal, in cells.
  const reach = span.normal.x !== 0
    ? (span.normal.x > 0 ? avoid.right - span.from.x : span.from.x - avoid.left)
    : (span.normal.y > 0 ? avoid.bottom - span.from.y : span.from.y - avoid.top);
  const past = Math.max(out, reach * cellPixels - (span.standOff ?? 0) + RULER.awayGap + acrossPx / 2);
  return held(rulerPoint(span, span.cells / 2, past, cellPixels));
}

/** Whether map point `p` lands on a ruler drawn at `cellPixels` css px a cell: on the measured cells,
 *  the strip its line, beads and end bars take, or its badge, whose text width is estimated from
 *  its digits. */
export function rulerHit(p: MacroCoord, span: RulerSpan, cellPixels: number): boolean {
  const { box } = span;
  if (p.x >= box.left && p.x <= box.right && p.y >= box.top && p.y <= box.bottom) return true;
  const reachPx = Math.max(RULER.line + RULER.fifthBead + 2, RULER.endPast + 4, 10);
  const alongP = (p.x - span.from.x) * span.along.x + (p.y - span.from.y) * span.along.y;
  const outP = ((p.x - span.from.x) * span.normal.x + (p.y - span.from.y) * span.normal.y) * cellPixels - (span.standOff ?? 0);
  if (alongP >= -0.2 && alongP <= span.cells + 0.2 && outP >= -2 && outP <= reachPx) return true;
  const badge = rulerBadge(span, cellPixels, rulerCountPx(span.value));
  const slop = 2 / cellPixels;
  return Math.abs(p.x - badge.at.x) <= badge.w / 2 + slop && Math.abs(p.y - badge.at.y) <= badge.h / 2 + slop;
}
