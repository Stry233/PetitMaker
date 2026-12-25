/** The first reading of a morph: every piece where it stands before the re-arrangement, and the
 *  boxes the screen last showed the page's pieces in. */
import { isMotionReduced, onReducedMotionChange } from '../../../platform/channels/motion-state';
import { subscribeViewportSize } from '../../../platform/device/viewport/viewport-space';
import { scaleMovingNow } from '../../design/scale';
import { onUiZoomSpan } from '../../design/ui-zoom-anim';
import { visualRect, type VisualRect } from '../../design/visual-rect';
import { clipAround, clipCache, cutOff, windowOf } from './clip';
import { drawn, outside, shifted } from './geometry';
import { inkOf } from './ink';
import { guidesOf, marked, onMorph, page, pageMorphCarrying, setUndrawn, type MorphFirst, type Scope } from './scope';
import { contentOf, layerOf, layoutShares, pictureOf, snapshot, wasOf, type Was } from './snapshot';
import { MORPH_ATTR, MORPH_FACE_ATTR, MORPH_INK_ATTR, MORPH_RIDE_AT_ATTR, MORPH_RIDE_ATTR, MORPHING_ATTR, reflows } from './vocabulary';

/** Measures every piece where it stands now, a running morph included, and holds CSS transitions in
 *  pieces still until `playMorph`. Call it before the re-arrangement reaches the DOM. Null under
 *  reduced motion, which re-arranges at once. */
export function measureMorph(): MorphFirst | null {
  if (isMotionReduced()) return null;
  setUndrawn(true);
  return measure(page);
}

/** Every piece of `scope` drawn on screen and inside its `clip`, where it has one: one outside it
 *  arrives as a piece found only after. */
export function measure(scope: Scope): MorphFirst {
  const pieces = new Map<string, Was>();
  // How far each piece stood from where it is laid out now; content inside it stood as far off.
  const shifts = new Map<HTMLElement, { dx: number; dy: number }>();
  const clip = scope.clip?.() ?? null;
  // A window resized since the screen last showed the page (a turn the device reported before any
  // frame drew the old arrangement at the new size) lays out boxes no frame showed: the pieces start
  // from where they were last shown, in the window they were shown in.
  const view = { w: window.innerWidth, h: window.innerHeight };
  const last = scope === page && shownBoxes && (shownBoxes.view.w !== view.w || shownBoxes.view.h !== view.h) ? shownBoxes : null;
  const clips = clipCache();
  for (const [id, el] of marked(scope)) {
    const live = visualRect(el);
    // A piece a running lifted pass draws by a copy stands where that copy is drawn.
    const copy = scope.lift ? scope.pieces.find((p) => p.real === el && p.el.isConnected)?.el : undefined;
    const box = copy ? visualRect(copy) : (last?.boxes.get(id) ?? live);
    if (!drawn(box) || !drawn(live)) continue;
    if (clip && outside(box, clip)) continue;
    // A lifted copy is drawn over every clip, so a piece its scroller wholly cuts off was not shown: it arrives.
    if (scope.lift && !copy && cutOff(el, clips)) continue;
    const was = wasOf(el, box);
    const { dx, dy } = { dx: box.left - live.left, dy: box.top - live.top };
    shifts.set(el, { dx, dy });
    const face = el.querySelector(`[${MORPH_FACE_ATTR}]`);
    const faceBox = face ? visualRect(face) : null;
    if (faceBox && drawn(faceBox)) was.face = shifted(faceBox, dx, dy);
    if (scope.lift) was.picture = pictureOf(was.face ? face! : el);
    if (scope.lift && el.hasAttribute(MORPH_INK_ATTR)) was.ink = inkOf(getComputedStyle(copy ?? el));
    // A copy drawn over every clip by a running pass shows all of itself.
    if (scope.lift) was.window = copy ? null : windowOf(el, scope.within(), 'shown', clips);
    if (scope === page) was.layer = layerOf(el);
    const on = el.getAttribute(MORPH_RIDE_ATTR);
    if (on !== null) was.ride = { on, at: el.getAttribute(MORPH_RIDE_AT_ATTR), copy: snapshot(el) };
    else if (reflows(el)) {
      was.content = contentOf(el).map((copy) => ({ ...copy, box: shifted(copy.box, dx, dy) }));
      was.shares = layoutShares(el, el.getBoundingClientRect());
    }
    pieces.set(id, was);
  }
  const shown = new Map<string, Was>();
  for (const [id, { el, clip: around }] of shownContent(scope)) {
    const piece = el.closest<HTMLElement>(`[${scope.attr}]`);
    let outer: HTMLElement | null = piece;
    for (let n = piece; n; n = n.parentElement?.closest<HTMLElement>(`[${scope.attr}]`) ?? null) outer = n;
    const d = (outer && shifts.get(outer)) ?? { dx: 0, dy: 0 };
    shown.set(id, { ...wasOf(el, shifted(visualRect(el), d.dx, d.dy)), clip: around, piece: outer });
  }
  const guides = new Map<string, VisualRect>();
  for (const [id, el] of guidesOf(scope)) {
    const box = visualRect(el);
    if (drawn(box)) guides.set(id, box);
  }
  scope.holder()?.setAttribute(MORPHING_ATTR, '');
  const frame = scope.frame?.() ?? null;
  return { pieces, shown, guides, view: last ? last.view : view, scope, frame: frame ? visualRect(frame) : null };
}

/** Sets the piece `id` of `first` off from `box`, in screen px, where the screen drew it rather than
 *  where it is laid out (a carried card's copy under the pointer as a release drops it among the
 *  others): its face (`MORPH_FACE_ATTR`) as it is drawn then, where it has one, else the piece; one
 *  measured nowhere, scrolled out of view, sets off from there too. `drew` is what drew it
 *  there (that copy, standing over the page): a copy of it travels around the piece, standing about it
 *  as it stood about `box` on every frame, and fades out early. Call it with the measure, before the
 *  re-arrangement reaches the DOM. */
export function morphFrom(first: MorphFirst, id: string, box: VisualRect, { drew }: { drew?: HTMLElement | null } = {}): void {
  const was = first.pieces.get(id);
  const el = was?.el ?? marked(first.scope).get(id);
  if (!el?.isConnected) return;
  const stood = drew?.isConnected ? { ...wasOf(drew, visualRect(drew)), el: snapshot(drew), parent: null } : undefined;
  first.pieces.set(id, { ...(was ?? wasOf(el, box)), box, seen: true, ...(stood ? { drew: stood } : {}) });
}

/** Each page piece's box as the screen last showed it, with the window it was shown in. */
let shownBoxes: { view: { w: number; h: number }; boxes: Map<string, VisualRect> } | null = null;

/**
 * Keeps the boxes the screen last showed the page's pieces in, for a turn whose resize lands before
 * the morph measures (`measure`). Read only when something that can move a piece changed: a style,
 * class or child list on a piece or around one, a piece's own size (content arriving or re-flowing
 * inside it, a font loading), a resize, a pass settling or the UI zoom landing, each read once at the
 * next frame, so an idle page reads nothing. Nothing is read while the UI zoom glides, whose writers
 * restyle the frame every frame, or under reduced motion, which measures nothing. Returns the stop
 * function.
 */
export function watchShownBoxes(): () => void {
  if (typeof MutationObserver !== 'function' || typeof requestAnimationFrame !== 'function') return () => {};
  let frame = 0;
  const read = () => {
    frame = 0;
    if (pageMorphCarrying() || scaleMovingNow() || isMotionReduced()) return;
    const boxes = new Map<string, VisualRect>();
    const pieces = marked(page);
    for (const [id, el] of pieces) boxes.set(id, visualRect(el));
    shownBoxes = { view: { w: window.innerWidth, h: window.innerHeight }, boxes };
    // Observed once each: observing again would report it again, and read again, every frame.
    const now = new Set(pieces.values());
    for (const el of sized) if (!now.has(el)) { sizes?.unobserve(el); sized.delete(el); }
    for (const el of now) if (!sized.has(el)) { sizes?.observe(el); sized.add(el); }
  };
  const ask = () => { if (!frame) frame = requestAnimationFrame(read); };
  const sized = new Set<HTMLElement>();
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(ask) : null;
  // Only a change on a piece or around one can move it; what changes inside a piece (a character's
  // pose, a clock's digits) leaves its box where it is. The pieces are those the last read found, and
  // any a child-list change adds.
  const marks = (node: Node) => node instanceof Element && (node.hasAttribute(MORPH_ATTR) || node.querySelector(`[${MORPH_ATTR}]`) !== null);
  const moves = (record: MutationRecord) => {
    const target = record.target;
    if (target instanceof Element && target.hasAttribute(MORPH_ATTR)) return true;
    for (const el of sized) if (target.contains(el)) return true;
    return record.type === 'childList' && [...record.addedNodes].some(marks);
  };
  const changes = new MutationObserver((records) => { if (records.some(moves)) ask(); });
  changes.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class'] });
  const offSize = subscribeViewportSize(ask);
  const settled = onMorph((run) => { void run.settled.then(ask); });
  const landed = onUiZoomSpan(ask);
  const unreduced = onReducedMotionChange(ask);
  ask();
  return () => {
    changes.disconnect();
    sizes?.disconnect();
    offSize();
    settled();
    landed();
    unreduced();
    if (frame) cancelAnimationFrame(frame);
    shownBoxes = null;
  };
}

/** The content of `scope` only one arrangement shows that is shown now, by id, with the clip around
 *  each. Rects are compared raw: an element and its clip share one zoom convention. */
export function shownContent(scope: Scope): Map<string, { el: HTMLElement; clip: Element | null }> {
  const out = new Map<string, { el: HTMLElement; clip: Element | null }>();
  const within = scope.within();
  if (!scope.presence || !within) return out;
  const cache = clipCache();
  for (const el of within.querySelectorAll<HTMLElement>(`[${scope.presence}]`)) {
    const id = el.getAttribute(scope.presence)!;
    const r = el.getBoundingClientRect();
    if (out.has(id) || !drawn(r)) continue;
    const around = clipAround(el, cache);
    if (around && outside(r, around.getBoundingClientRect())) continue;
    out.set(id, { el, clip: around });
  }
  return out;
}
