/** The animations that draw one piece from where it stood into its box: its move, a card's content
 *  carried at an even scale, and a stretched plate's corners. */
import { effectiveZoom, visualRect, type VisualRect } from '../../design/visual-rect';
import { offsetWithin } from '../scroll/scroll-geometry';
import { clips } from './clip';
import { drawn, type Origin } from './geometry';
import { isStandIn } from './vocabulary';

/** Where every move ends: no transform of the morph's own. */
export const MORPH_REST = 'translate(0px, 0px) scale(1)';

/** The transform a copy wears, followed by a space, for a move written after it; empty for none. A
 *  copy's own transform never changes, so a move written after it draws what one added to it would, and
 *  the compositor runs it through a busy main thread, where Chromium runs an added move on the main
 *  thread alone, lagging the pieces it travels with. */
export function copyTransform(el: HTMLElement): string {
  const own = getComputedStyle(el).transform;
  return !own || own === 'none' ? '' : `${own} `;
}

/** How far a `translate` of one px in a piece's own space moves it on screen, read off a probe. */
export const PROBE_PX = 100;

/** How many steps a card's content counter-scale is sampled in: its scale is the ratio of two lerps,
 *  which keyframes interpolate only piecewise. */
const CARD_STEPS = 8;

/** A card's direct child, carried at its content's even scale: where it stood laid out and the screen px
 *  per px of its own; `stood` for a copy of its old content, carried on the same path from the size it
 *  stood at, so the two stay one over the other as they crossfade. */
export interface CardKid { el: HTMLElement; box: VisualRect; k: number; origin: Origin | null; stood?: boolean }

/** Runs `read` with `anims` set past their end, where they draw nothing, and puts them back. */
export function bare<T>(anims: Animation[], read: () => T): T {
  const at = anims.map((anim) => anim.currentTime);
  for (const anim of anims) anim.currentTime = Number(anim.effect?.getComputedTiming().endTime ?? 0);
  try {
    return read();
  } finally {
    anims.forEach((anim, i) => { anim.currentTime = at[i] ?? 0; });
  }
}

/** A piece a pass draws, followed while it runs: the box the layout gives it, the screen px per px of
 *  its own on each axis, its transform origin where it wears no transform of its own, the zoom a card's
 *  content stood at as a share of its own, its animations, and its layout as `layoutIn` reads it. */
export interface Carried {
  el: HTMLElement; box: VisualRect; kx: number; ky: number; origin: Origin | null;
  /** For a piece a lifting scope draws by a copy (`el`): the piece itself, whose layout it follows. */
  real?: HTMLElement;
  /** Its `MorphShape`, read off the piece, which a copy does not wear. */
  shape: string | null;
  /** A card's: the screen px per px of its own it stood at, its content's zoom as a share of its own, and
   *  whether that content starts within the old outline (`playMorph`'s `fitCards`). */
  wasScale: number | null; content: number; fit: boolean;
  kids: CardKid[]; anims: Animation[]; layout: string;
  /** Where its scope's frame stood drawn, screen px, when `box` was read; null for the page's pieces. */
  frameAt: VisualRect | null;
  /** The box its move starts from, in screen px, and the move's length. */
  start: { left: number; top: number; width: number; height: number }; duration: number;
  /** The pass's time its current move set off at: 0, or when a move all but run was re-aimed. */
  since: number;
}

/** Starts the animations that draw `piece` from `start` (its top left corner and its scale per axis)
 *  into its box, a card's `kids` carried at their even scale. */
export function movePiece(
  piece: Carried, { left, top, sx, sy }: { left: number; top: number; sx: number; sy: number }, kids: CardKid[], timing: { duration: number; easing: string },
): Animation[] {
  const { el, box, kx, ky, origin } = piece;
  const tx = (left - box.left) / kx, ty = (top - box.top) / ky;
  const anims: Animation[] = [];
  if (origin) {
    // A piece with no transform of its own takes the move alone, which the compositor can run through
    // a busy main thread: its own origin is folded into the translation, so it still scales from its
    // top left corner.
    anims.push(el.animate([{ transform: `translate(${tx - origin.x * (1 - sx)}px, ${ty - origin.y * (1 - sy)}px) scale(${sx}, ${sy})` }, { transform: MORPH_REST }], timing));
  } else {
    // Added to the transform it wears, scaled from its top left corner, which the translation is
    // measured to; the origin animation holds that corner for exactly as long.
    if (sx !== 1 || sy !== 1) anims.push(el.animate([{ transformOrigin: '0px 0px' }, { transformOrigin: '0px 0px' }], { duration: timing.duration }));
    anims.push(el.animate([{ transform: `translate(${tx}px, ${ty}px) scale(${sx}, ${sy})` }, { transform: MORPH_REST }], { ...timing, composite: 'add' }));
  }
  if (kids.length) anims.push(...carryContent(el, box, kids, { sx, sy, content: piece.content, fit: piece.fit }, timing));
  if (piece.shape === 'fill') {
    const round = roundCorners(el, sx, sy, timing);
    if (round) anims.push(round);
  }
  return anims;
}

const CORNERS = ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'] as const;

/**
 * A rounded plate stretched from `sx`, `sy` of its box keeps round corners: each corner's radius runs
 * against the plate's scale on each axis, sampled in `CARD_STEPS` on the move's own curve, so the drawn
 * corner stays the radius it wears. Null for a plate with square corners or no stretch.
 */
function roundCorners(el: HTMLElement, sx: number, sy: number, timing: { duration: number; easing: string }): Animation | null {
  if (sx === 1 && sy === 1) return null;
  const style = getComputedStyle(el);
  const radii = CORNERS.map((corner) => parseFloat(style[corner]) || 0);
  if (radii.every((r) => r === 0)) return null;
  const frames: Keyframe[] = [];
  for (let i = 0; i <= CARD_STEPS; i++) {
    const p = i / CARD_STEPS;
    const x = sx + (1 - sx) * p, y = sy + (1 - sy) * p;
    const frame: Keyframe = { offset: p };
    CORNERS.forEach((corner, k) => { frame[corner] = `${radii[k]! / x}px ${radii[k]! / y}px`; });
    frames.push(frame);
  }
  return el.animate(frames, timing);
}

/** Where the layout puts `el`, transforms aside: its offsets up its offset parents and its size; inside
 *  `frame`, from the frame's own place, so a frame moving with all it holds moves none of its pieces. */
export function layoutIn(el: HTMLElement, frame: HTMLElement | null): string {
  const own = offsetWithin(null, el), base = frame ? offsetWithin(null, frame) : { x: 0, y: 0 };
  return `${own.x - base.x},${own.y - base.y},${el.offsetWidth},${el.offsetHeight}`;
}

/** The transform origin of an element that wears no transform of its own, or null where it wears one,
 *  read before anything moves it. */
export function bareOrigin(el: HTMLElement): Origin | null {
  const style = getComputedStyle(el);
  const none = (v: string | undefined) => !v || v === 'none';
  if (!none(style.transform) || !none(style.translate) || !none(style.scale) || !none(style.rotate)) return null;
  const [x, y] = style.transformOrigin.split(' ').map((v) => parseFloat(v));
  return Number.isFinite(x) && Number.isFinite(y) ? { x: x!, y: y! } : null;
}

/** A card's children as they stand laid out, before anything moves them. */
export function cardKids(card: HTMLElement): CardKid[] {
  const kids: CardKid[] = [];
  for (const el of card.children) {
    // A stand-in fading inside the card is carried by its own fade, not counter-scaled.
    if (!(el instanceof HTMLElement) || isStandIn(el)) continue;
    const box = visualRect(el);
    if (drawn(box)) kids.push({ el, box, k: effectiveZoom(el), origin: bareOrigin(el) });
  }
  return kids;
}

/**
 * A card drawn from its old outline exactly (`sx`, `sy` of its own box) carries its content at an even
 * scale running from `content` to 1: each child takes the ratio of the two about the card's top left
 * corner, sampled in `CARD_STEPS`. With `fit` the scale starts no larger than the old outline holds the
 * content at, so all of it stands inside the outline the whole way (a sheet's foot as well as its head);
 * the card cuts off whatever stands past its outline: by its own overflow where it clips, or else by a
 * clip held for the motion, which repaints each frame.
 */
function carryContent(
  card: HTMLElement, box: VisualRect, kids: CardKid[], { sx, sy, content, fit }: { sx: number; sy: number; content: number; fit: boolean },
  timing: { duration: number; easing: string },
): Animation[] {
  const style = getComputedStyle(card);
  const started: Animation[] = [];
  const clipped = clips(style);
  if (!clipped) {
    const cut = `inset(0px round ${style.borderRadius || '0px'})`;
    started.push(card.animate([{ clipPath: cut }, { clipPath: cut }], { duration: timing.duration }));
  }
  // How far the content reaches from the card's top left corner, as shares of the old outline on each
  // axis. Content that fits the new box and starts within the old outline stays within it all the way;
  // a card that clips (a scroller) shows nothing past its own box, so its content reaches no further.
  let reach = 0;
  for (const { box: at, stood } of kids) {
    if (stood) continue;
    const right = clipped ? Math.min(at.right, box.right) : at.right;
    const bottom = clipped ? Math.min(at.bottom, box.bottom) : at.bottom;
    reach = Math.max(reach, (right - box.left) / box.width / sx, (bottom - box.top) / box.height / sy);
  }
  const from = fit && reach > 0 ? Math.min(content, 1 / reach) : content;
  const scales: { offset: number; x: number; y: number }[] = [];
  for (let i = 0; i <= CARD_STEPS; i++) {
    const p = i / CARD_STEPS;
    const c = from + (1 - from) * p;
    scales.push(i === CARD_STEPS ? { offset: 1, x: 1, y: 1 } : { offset: p, x: c / (sx + (1 - sx) * p), y: c / (sy + (1 - sy) * p) });
  }
  for (const { el, box: at, k, origin, stood } of kids) {
    // The card's top left corner, in the child's own px from its own.
    const ox = (box.left - at.left) / k, oy = (box.top - at.top) / k;
    // A copy of the old content stood at its old size, `1 / from` of the new content's at the start.
    const f = stood ? 1 / from : 1;
    const rest = (offset: number) => offset === 1 && f === 1;
    if (origin) {
      // A child with no transform of its own scales about its own origin, the translation holding
      // the card's corner still, so the compositor can run it.
      started.push(el.animate(scales.map(({ offset, x, y }) => ({
        offset, transform: rest(offset) ? MORPH_REST : `translate(${(ox - origin.x) * (1 - x * f)}px, ${(oy - origin.y) * (1 - y * f)}px) scale(${x * f}, ${y * f})`,
      })), timing));
    } else {
      started.push(el.animate([{ transformOrigin: `${ox}px ${oy}px` }, { transformOrigin: `${ox}px ${oy}px` }], { duration: timing.duration }));
      started.push(el.animate(scales.map(({ offset, x, y }) => ({ offset, transform: rest(offset) ? MORPH_REST : `translate(0px, 0px) scale(${x * f}, ${y * f})` })), { ...timing, composite: 'add' }));
    }
  }
  return started;
}
