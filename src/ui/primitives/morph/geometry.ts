/** The pure geometry of a morph: where a piece starts, where a riding piece holds, how a clip window
 *  cuts a box, and boxes carried, shifted and blended. It reads nothing of the page. */
import type { VisualRect } from '../../design/visual-rect';

/** Where a piece standing in `box` is drawn at a morph's start, and the scale per axis that takes it
 *  there: its old box `was`, read through its `shape`. */
export function startOf(was: VisualRect, box: VisualRect, shape: string | null): { left: number; top: number; sx: number; sy: number } {
  if (shape === 'fill' || shape === 'card') return { left: was.left, top: was.top, sx: was.width / box.width, sy: was.height / box.height };
  const s = shape === 'span-start' || shape === 'span-centre'
    ? was.height / box.height
    : shape === 'fit'
      ? Math.min(was.width / box.width, was.height / box.height)
      : Math.sqrt((was.width * was.height) / (box.width * box.height));
  const left = shape === 'span-start' ? was.left : was.left + was.width / 2 - (s * box.width) / 2;
  return { left, top: was.top + was.height / 2 - (s * box.height) / 2, sx: s, sy: s };
}

/** A box's corner and size, in screen px. */
export type Box = { left: number; top: number; width: number; height: number };

/** Where a piece standing in `box` starts so that its face, standing in `face`, starts where `startOf`
 *  draws it from `was`: scaled with the face from the piece's top left corner. */
export function startAround(was: VisualRect, box: VisualRect, face: VisualRect, shape: string | null): { left: number; top: number; sx: number; sy: number } {
  const f = startOf(was, face, shape);
  return { left: f.left - f.sx * (face.left - box.left), top: f.top - f.sy * (face.top - box.top), sx: f.sx, sy: f.sy };
}

/** What the scrollers and clips around a piece show of it along one axis: the edges of the box they
 *  leave it, and the fade each draws inward from that edge, in screen px. */
export interface Edges { lo: number; hi: number; fadeLo: number; fadeHi: number }

/** What the scrollers and clips around a piece show of it, along each axis. */
export interface ClipWindow { x: Edges; y: Edges }

/** The edges both `a` and `b` leave, each with the fade of the one setting it. */
export function tighter(a: Edges, b: Edges): Edges {
  const lo = b.lo > a.lo ? { lo: b.lo, fadeLo: b.fadeLo } : { lo: a.lo, fadeLo: a.fadeLo };
  const hi = b.hi < a.hi ? { hi: b.hi, fadeHi: b.fadeHi } : { hi: a.hi, fadeHi: a.fadeHi };
  return { ...lo, ...hi };
}

/** The four edges `animations.css` cuts a box by along one axis: transparent from the first to clear at
 *  the second, clear to the third, transparent at the fourth, in the box's own px. `start` and `size`
 *  are where the box stands on screen along the axis and `own` its own px across it; an edge past the
 *  box stands just outside it, so a cut moving in from there travels only over the box. */
function cutEdges(e: Edges, start: number, size: number, own: number): [number, number, number, number] {
  const k = own / size;
  let [a, b, c, d] = [(e.lo - start) * k, (e.lo + e.fadeLo - start) * k, (e.hi - e.fadeHi - start) * k, (e.hi - start) * k];
  if (b <= 0) [a, b] = [-1 - (b - a), -1];
  if (c >= own) [c, d] = [own + 1, own + 1 + (d - c)];
  return [a, b, c, d];
}

/** A cut along both axes, in a box's own px (`cutEdges`). */
interface Cut { x: [number, number, number, number]; y: [number, number, number, number] }

/** How `win` cuts a box standing on `box` on screen, `own` px of its own across; null where it shows
 *  all of it. */
export function cutOf(win: ClipWindow | null | undefined, box: Box, own: { w: number; h: number }): Cut | null {
  if (!win) return null;
  const cut = { x: cutEdges(win.x, box.left, box.width, own.w), y: cutEdges(win.y, box.top, box.height, own.h) };
  return cut.x[1] > 0 || cut.x[2] < own.w || cut.y[1] > 0 || cut.y[2] < own.h ? cut : null;
}

/** A cut that shows all of a box `own` px of its own across. */
export const uncut = (own: { w: number; h: number }): Cut => ({ x: [-2, -1, own.w + 1, own.w + 2], y: [-2, -1, own.h + 1, own.h + 2] });

/** The custom properties `animations.css` draws `cut` from. */
export function cutStyle(cut: Cut): Record<string, string> {
  const out: Record<string, string> = {};
  (['x', 'y'] as const).forEach((axis) => cut[axis].forEach((v, i) => { out[`--morph-cut-${axis}${i}`] = `${v}px`; }));
  return out;
}

export const drawn = (box: VisualRect) => box.width > 0 && box.height > 0;
export const outside = (box: VisualRect, clip: VisualRect) =>
  box.right <= clip.left || box.left >= clip.right || box.bottom <= clip.top || box.top >= clip.bottom;

/** A computed opacity as a number; an engine that computes none draws it whole. */
export const opacityOf = (v: string) => (v === '' ? 1 : Number(v));

/** Where a riding piece holds to `box`: the edges `at` names, else its `share` of the box per axis. */
export function ridePoint(box: VisualRect, at: string | null, share: { x: number; y: number }): { x: number; y: number } {
  const edges = at?.split(' ') ?? [];
  const sx = edges.includes('left') ? 0 : edges.includes('right') ? 1 : share.x;
  const sy = edges.includes('top') ? 0 : edges.includes('bottom') ? 1 : share.y;
  return { x: box.left + sx * box.width, y: box.top + sy * box.height };
}

/** Where the centre of `of` stands across `box` per axis, kept to the box's own edges. */
export function shareIn(box: VisualRect, of: VisualRect): { x: number; y: number } {
  const clamp = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);
  return { x: clamp((of.left + of.width / 2 - box.left) / box.width), y: clamp((of.top + of.height / 2 - box.top) / box.height) };
}

/** `box` moved by `dx`, `dy`. */
export function shifted(box: VisualRect, dx: number, dy: number): VisualRect {
  const left = box.left + dx, top = box.top + dy;
  return { x: left, y: top, left, top, width: box.width, height: box.height, right: left + box.width, bottom: top + box.height };
}

/** `box` with its centre carried across a window resized by `across`, its size kept. */
export function carried(box: VisualRect, across: { x: number; y: number }): VisualRect {
  const left = (box.left + box.width / 2) * across.x - box.width / 2;
  const top = (box.top + box.height / 2) * across.y - box.height / 2;
  // Field by field: a DOMRect's fields are accessors, which a spread does not copy.
  return { x: left, y: top, left, top, width: box.width, height: box.height, right: left + box.width, bottom: top + box.height };
}

/** Where a piece is drawn as its move starts and where it lands, in screen px. */
export interface Travel { from: Box; to: Box }

export const lerpBox = (t: Travel, p: number): Box => ({
  left: t.from.left + (t.to.left - t.from.left) * p, top: t.from.top + (t.to.top - t.from.top) * p,
  width: t.from.width + (t.to.width - t.from.width) * p, height: t.from.height + (t.to.height - t.from.height) * p,
});

/** How much of `word` `plate` stands under, as a share of the word's area. */
export function under(word: Box, plate: Box): number {
  const w = Math.min(word.left + word.width, plate.left + plate.width) - Math.max(word.left, plate.left);
  const h = Math.min(word.top + word.height, plate.top + plate.height) - Math.max(word.top, plate.top);
  return w > 0 && h > 0 && word.width > 0 && word.height > 0 ? (w * h) / (word.width * word.height) : 0;
}

/** Where a transform scales an element from, in its own px from its top left corner. */
export interface Origin { x: number; y: number }
