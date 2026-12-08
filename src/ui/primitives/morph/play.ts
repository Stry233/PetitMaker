/** Plays a morph: draws every piece from where its first reading found it to where the new
 *  arrangement lays it out, each step of a reading of the page a function of its own. */
import { isMotionReduced } from '../../../platform/channels/motion-state';
import { easingCss, fadeShares, outSeconds, seconds } from '../../design/motion';
import type { MotionId } from '../../design/motion/registry';
import { effectiveZoom, visualRect, type VisualRect } from '../../design/visual-rect';
import { clipCache, cutOff, ownSize, windowOf, type ClipCache } from './clip';
import { allFinished, follow, passClock, timelineNow, type Pass } from './follow';
import {
  carried, cutOf, cutStyle, drawn, opacityOf, outside, ridePoint, shareIn, shifted, startAround, startOf, uncut,
  type Box, type ClipWindow, type Origin, type Travel,
} from './geometry';
import { inkOf, inkTravel } from './ink';
import { measure, shownContent } from './measure';
import { bare, bareOrigin, cardKids, copyTransform, layoutIn, MORPH_REST, movePiece, PROBE_PX, type CardKid, type Carried } from './moves';
import {
  endPass, guidesOf, land, liftRungOf, lower, marked, page, placeLayouts, raise, setUndrawn, startPass, type MorphFirst, type MorphRun, type Scope,
} from './scope';
import { contentMoved, copyOf, drawnKids, layerOf, pictureOf, shownOpacity, snapshot, standIn, wasOf, type Was } from './snapshot';
import {
  isStandIn, MORPH_ANIMATION, MORPH_CUT_ATTR, MORPH_FACE_ATTR, MORPH_INK_ATTR, MORPH_OVER_ATTR, MORPH_PIECE_ATTR, MORPH_RIDE_AT_ATTR,
  MORPH_RIDE_ATTR, MORPH_SHAPE_ATTR, MORPHING_ATTR,
} from './vocabulary';

/** A morph confined to one element: its pieces wear `MORPH_PIECE_ATTR`, and its passes neither end
 *  the page's nor tell its followers. With `lift`, each piece that travels is drawn by a copy of it
 *  standing in a layer of its own over the element's surface, its scrollers and every clip around
 *  them, on the element's own rung, while the piece itself stands hidden in its place until the pass
 *  lands or ends: nothing a piece passes cuts it, and nothing changes the element's scrolling. */
interface MorphScope {
  /** Measures the pieces in `root`, those outside its own box (scrolled out of view) left to arrive;
   *  null under reduced motion, which re-arranges at once. */
  measure(root: HTMLElement): MorphFirst | null;
  /** Plays a pass, which settles once it has run or a later pass or `stop` ended it. */
  play(first: MorphFirst, motion: MotionId): MorphRun;
  /** Ends a running pass at once, for a host that unmounts. */
  stop(): void;
}

/**
 * A morph scoped to the root it measures. `lift` draws its travelling pieces as copies in a layer over
 * every clip; `carried: false` measures them where the page draws them rather than carrying them with
 * the root, for a root whose top moves as it changes height (a panel standing on its foot), where a
 * carry would set its pieces off that far from where they stood.
 */
export function morphScope({ lift = false, carried = true }: { lift?: boolean; carried?: boolean } = {}): MorphScope {
  let root: HTMLElement | null = null;
  let last: MorphRun = { settled: Promise.resolve() };
  const scope: Scope = {
    within: () => root, attr: MORPH_PIECE_ATTR, holder: () => root, clip: () => (root ? visualRect(root) : null), frame: () => (carried ? root : null),
    tell: (run) => { last = run; }, running: [], leaving: [], retire: null, pieces: [], raised: [], clock: null, lift, lifted: { layers: [], hides: [] },
  };
  return {
    measure(el) {
      if (isMotionReduced()) return null;
      root = el;
      return measure(scope);
    },
    play(first, motion) {
      playMorph(first, motion);
      return last;
    },
    stop() {
      endPass(scope);
      root?.removeAttribute(MORPHING_ATTR);
    },
  };
}

let additive: boolean | null = null;
/** Whether the engine adds an animated transform to the one a piece already wears (Chromium 103,
 *  Safari 16, Firefox 104); an older one would replace it, so it re-arranges without a morph. */
function addsTransforms(): boolean {
  if (additive === null) {
    try {
      additive = typeof KeyframeEffect === 'function' && new KeyframeEffect(null, [], { composite: 'add' }).composite === 'add';
    } catch {
      additive = false;
    }
  }
  return additive;
}

/** What a pass has already drawn, so a second reading adds only what changed since. */
interface Drawn {
  pieces: Map<string, HTMLElement>; arrived: Set<HTMLElement>; crossfaded: Set<HTMLElement>;
  left: Set<string>; shownIn: Set<HTMLElement>; shownOut: Set<string>; kids: Set<HTMLElement>;
  landed: Set<HTMLElement>;
}

/** One play of a morph: its first reading, its timing, and what it has started and drawn. */
interface Play {
  first: MorphFirst; scope: Scope; motion: MotionId; fitCards: boolean;
  /** How far the window was resized since `first`, per axis. */
  across: { x: number; y: number };
  /** How far a scoped morph's frame has moved since the measure, which carries what it holds: a piece
   *  starts, and one that left fades, where it stood in the frame. */
  lag: { dx: number; dy: number };
  duration: number; out: number;
  /** Every move and fade runs on the travel's own curve. */
  easing: string;
  shares: { out: number; in: number };
  /** A scoped piece that arrives out of view has nothing to show, so it takes no animation. */
  clip: VisualRect | null;
  /** The rung a lifting scope's copies stand on: its element's own, over everything inside it. */
  liftRung: number | null;
  started: Animation[]; followed: Carried[]; done: Drawn;
  /** Ids of the riding pieces whose new self stands where its old self stood beside what it rides, so
   *  it rides whole and nothing crosses over. */
  solid: Set<string>;
}

/**
 * Draws each piece from its box in `first` to where it stands now on `motion`, as its `MorphShape`
 * says: by default it moves its centre and scales evenly by the ratio of the two areas, so its content
 * never stretches, and its own opacity runs from the one it stood at. A window resized since `first`
 * (a turned device) carries the old centres across in proportion. A leaving piece fades out over the
 * motion's `outShare`, and an arriving one fades in over the rest. A re-flowing piece's old content
 * (`MORPH_REFLOW_ATTR`) fades out over `outShare` as its new content fades in, which carries
 * everything inside it; inside any other piece, content only one arrangement shows fades the same way.
 * Call it once the new arrangement is committed, before the frame that paints it.
 * `held` stands every piece where it stood until a later call plays the same `first`: the new
 * arrangement is committed but the window has not yet turned to it. `late` reads the page again a
 * frame on and sets off on the frame after, for what the commits size observers make after the
 * re-arrangement add, remove or re-flow. `fitCards` starts a card's content no larger than its old
 * outline holds it, so a card turning to another arrangement keeps its foot inside its outline (UI-28);
 * without it the content starts at the zoom it stood at, over its old content's copy, and the outline
 * cuts off what stands past it (an input mode's re-size, UI-27).
 */
export function playMorph(
  first: MorphFirst, motion: MotionId, { held = false, late = false, fitCards = true }: { held?: boolean; late?: boolean; fitCards?: boolean } = {},
): void {
  const { scope } = first;
  const settle = startPass(scope);
  if (scope === page) placeLayouts();
  if (!held) scope.holder()?.removeAttribute(MORPHING_ATTR);
  if (typeof Element.prototype.animate !== 'function' || !addsTransforms()) {
    if (scope === page) setUndrawn(false);
    if (!held) settle(Promise.resolve());
    return;
  }
  const play = startPlay(first, motion, fitCards);
  const { started, followed } = play;
  reconcile(play);
  hold(play);
  if (scope === page) setUndrawn(false);
  scope.pieces = followed;
  // Whether the pass has set off and the timeline's time it did: until then, and for as long as a held
  // pass waits, what it adds stands paused with the rest; after, it runs, whatever its moves' clock.
  const pass: Pass = { off: false, at: null, timed: false };
  let following = false;
  const watch = () => {
    if (following || !followed.length) return;
    following = true;
    follow(scope, started, followed, { motion, duration: play.duration, easing: play.easing, out: play.out, pass });
  };
  watch();
  if (held) return;
  if (!started.length && !late) { settle(Promise.resolve()); return; }
  const landing = watchLanding(play, pass);
  const go = () => {
    if (scope.running !== started) return;
    pass.off = true;
    pass.at = timelineNow();
    for (const anim of started) anim.play();
    scope.clock = null;
    passClock(scope);
    const finished = allFinished(started);
    // A pass that has run carries nothing: a seat read inside a piece it drew (`restingRect`) is read
    // where the page lays it out again, so later resizes move the character with it.
    void finished.then(() => { landing?.disconnect(); if (scope.running === started) { scope.pieces = []; lower(scope); land(scope); } });
    settle(finished);
  };
  // A late pass reads the page again on the next frame, after the commits the first frame's size
  // observers make, and sets off on the one after, so the frame that lays out what it adds moves nothing.
  const again = () => {
    if (scope.running !== started) return;
    reconcile(play);
    hold(play);
    watch();
    requestAnimationFrame(go);
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(late ? again : go);
  else go();
}

/** Sets up a play of `first` and makes its animations the scope's running ones. */
function startPlay(first: MorphFirst, motion: MotionId, fitCards: boolean): Play {
  const { scope } = first;
  const across = { x: window.innerWidth / first.view.w, y: window.innerHeight / first.view.h };
  const duration = seconds(motion) * 1000;
  const out = outSeconds(motion) * 1000;
  const easing = easingCss(motion);
  const clip = scope.clip?.() ?? null;
  const started: Animation[] = [];
  scope.running = started;
  const done: Drawn = {
    pieces: new Map(), arrived: new Set(), crossfaded: new Set(), left: new Set(), shownIn: new Set(), shownOut: new Set(), kids: new Set(),
    landed: new Set(),
  };
  const shares = fadeShares(motion);
  const liftRung = scope.lift ? liftRungOf(scope) : null;
  return {
    first, scope, motion, fitCards, across, lag: { dx: 0, dy: 0 }, duration, out, easing, shares, clip, liftRung,
    started, followed: [], done, solid: new Set(),
  };
}

/** Where `box`, measured before the re-arrangement, stands now: carried with its frame and across a
 *  resized window. */
const placeOf = (play: Play, box: VisualRect) => carried(shifted(box, play.lag.dx, play.lag.dy), play.across);

/** Stands every animation the pass started where it stands, under the morph's id: every piece stands
 *  where it stood through the frame that lays out and paints the new arrangement, which can take far
 *  longer than a frame, and travels from the next one on, so none of the motion is spent inside it. */
function hold({ started }: Play): void {
  for (const anim of started) { anim.id = MORPH_ANIMATION; if (anim.playState !== 'paused') anim.pause(); }
}

function fadeIn(
  { started, duration, easing }: Play, el: HTMLElement, { delay = 0, length = duration - delay }: { delay?: number; length?: number } = {},
): Animation {
  const anim = el.animate([{ opacity: 0, offset: 0 }], { duration: length, delay, easing, fill: 'backwards' });
  started.push(anim);
  return anim;
}

/** Fades in what only the new arrangement has where it stands, after `shares.in` of the travel, on
 *  the travel's own clock and curve. */
function arrive({ started, duration, easing, shares }: Play, el: HTMLElement): Animation {
  const anim = el.animate([{ opacity: 0, offset: 0 }, { opacity: 0, offset: shares.in }], { duration, easing });
  started.push(anim);
  return anim;
}

/** Takes a stand-in away once `anim` has faded it out. */
function goes({ scope, started }: Play, el: HTMLElement, anim: Animation): Animation {
  const gone = () => { el.remove(); scope.leaving = scope.leaving.filter((g) => g !== el); };
  anim.finished.then(gone, () => {});
  scope.leaving.push(el);
  started.push(anim);
  return anim;
}

const fadeOut = (play: Play, was: Was, el: HTMLElement) =>
  goes(play, el, was.el.animate([{ opacity: was.opacity }, { opacity: 0 }], { duration: play.out, easing: play.easing, fill: 'forwards' }));

/** Fades out what only the old arrangement had where it stood, over the first `shares.out` of the
 *  travel, on the travel's own clock and curve. */
const leave = (play: Play, was: Was, el: HTMLElement) => goes(play, el, was.el.animate(
  [{ opacity: String(opacityOf(was.opacity)), offset: 0 }, { opacity: 0, offset: play.shares.out }, { opacity: 0, offset: 1 }],
  { duration: play.duration, easing: play.easing, fill: 'forwards' },
));

/** Fades a re-flowing piece's old content out where it stood, carried with the piece (a card's along
 *  its content's path, `CardKid.stood`), as its new content fades in, inside `into`: the piece, or
 *  the copy a lifting scope draws it by. `under` is the scale `into` is drawn at as they stand in,
 *  which their zoom undoes: `restand` puts each box back where it stood under that scale, but would
 *  leave its type drawn that much smaller. Returns the copies standing in and their fades. */
function crossfade(
  play: Play, was: Was, el: HTMLElement, into: HTMLElement,
  { shift = { dx: 0, dy: 0 }, under = 1 }: { shift?: { dx: number; dy: number }; under?: number } = {},
): { copy: HTMLElement; fade: Animation }[] {
  play.done.crossfaded.add(el);
  play.done.crossfaded.add(into);
  const copies = was.content!.map((copy) => {
    copy.el.style.zoom = String(copy.scale / (effectiveZoom(into) * under));
    // Stood back in the piece itself, it keeps the type and custom properties its own parent gave it.
    for (const [name, value] of copy.inherited.style) if (!copy.el.style.getPropertyValue(name)) copy.el.style.setProperty(name, value);
    const stood: Was = { ...copy, parent: into };
    const fade = fadeOut(play, stood, standIn(stood, shifted(placeOf(play, copy.box), shift.dx, shift.dy)));
    return { copy: copy.el, fade };
  });
  fadeKids(play, into);
  return copies;
}

/** Fades in a re-flowing piece's new content it has not yet faded. */
function fadeKids(play: Play, el: HTMLElement): void {
  const { done, out } = play;
  for (const kid of drawnKids(el)) {
    if (done.kids.has(kid) || done.landed.has(kid)) continue;
    done.kids.add(kid);
    fadeIn(play, kid, { length: out });
  }
}

const within = (set: Set<HTMLElement>, el: Element) => { for (const piece of set) if (piece.contains(el)) return true; return false; };

/** Draws `el` by a copy standing on `box` in the lifted layer, hiding it until the pass lands. */
function liftOut({ scope, liftRung, duration, out }: Play, el: HTMLElement, box: VisualRect): HTMLElement {
  const copy = snapshot(el);
  const layer = standIn({ ...wasOf(el, box), el: copy, parent: null, z: String(liftRung) }, box);
  scope.lifted.layers.push(layer);
  scope.lifted.hides.push(el.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 2 * duration + out }));
  return copy;
}

/** Where `win`, measured before the re-arrangement, stands now (`placeOf`). */
function placedWindow(play: Play, win: ClipWindow | null | undefined): ClipWindow | null {
  if (!win) return null;
  const { x, y } = win;
  const at = placeOf(play, { x: x.lo, y: y.lo, left: x.lo, top: y.lo, right: x.hi, bottom: y.hi, width: x.hi - x.lo, height: y.hi - y.lo });
  return { x: { ...win.x, lo: at.left, hi: at.right }, y: { ...win.y, lo: at.top, hi: at.bottom } };
}

/** Cuts a lifted copy travelling from `from` to `to` on screen as the scrollers around its piece cut
 *  and fade it at each end, `was` before the re-arrangement and `now` after: the cut travels with it
 *  on the travel's clock and curve, so it sets off and lands as its piece shows. */
function cutTravel(play: Play, copy: HTMLElement, { from, to }: Travel, { was, now }: { was: ClipWindow | null | undefined; now: ClipWindow | null }): void {
  const own = ownSize(copy);
  if (!own) return;
  const a = cutOf(placedWindow(play, was), from, own), b = cutOf(now, to, own);
  if (!a && !b) return;
  copy.setAttribute(MORPH_CUT_ATTR, '');
  play.started.push(copy.animate([cutStyle(a ?? uncut(own)), cutStyle(b ?? uncut(own))], { duration: play.duration, easing: play.easing, fill: 'forwards' }));
}

/** Cuts a stand-in on the lifted rung as the scrollers around its piece cut it where it stood. */
function cutStood(play: Play, stood: Was, box: Box): void {
  if (play.liftRung === null || stood.parent) return;
  const own = ownSize(stood.el);
  const cut = own ? cutOf(placedWindow(play, stood.window), box, own) : null;
  if (!cut) return;
  stood.el.setAttribute(MORPH_CUT_ATTR, '');
  for (const [name, value] of Object.entries(cutStyle(cut))) stood.el.style.setProperty(name, value);
}

/** How a piece that left fades out in a lifting scope where its parent left with it: on the lifted
 *  rung, as everything travelling with it does, rather than on the page under the surface it stood on. */
const onLiftedRung = ({ liftRung }: Play, was: Was): Was =>
  (liftRung !== null && !was.parent?.isConnected ? { ...was, parent: null, z: String(liftRung) } : was);

/** One reading of the page by a pass: the pieces and guides it shows now, those the pass has not yet
 *  drawn with their boxes, those whose content re-flowed, and where the scope's frame stands. */
interface Reading {
  now: Map<string, HTMLElement>; guides: Map<string, HTMLElement>; boxes: Map<string, VisualRect>;
  fresh: [string, HTMLElement][]; reflowing: Set<HTMLElement>;
  frame: HTMLElement | null; frameAt: VisualRect | null; clips: ClipCache;
}

/** A piece found now that stood in `first`, read before any animation starts. */
interface PieceRead {
  /** It travels to a face from a piece that was that picture alone; `crosses` where the picture differs. */
  toFace: boolean; crosses: boolean;
  el: HTMLElement; was: Was; box: VisualRect; content: number; origin: Origin | null; opacity: string;
  layer: { el: HTMLElement; z: number } | null; layout: string; shape: string | null; start: { left: number; top: number; sx: number; sy: number };
  /** What the scrollers around it show of it now (`windowOf`). */
  cut: ClipWindow | null;
}

/** A riding piece found now: where it starts, as far from where it stands as what it rides moves. */
interface RiderRead { id: string; el: HTMLElement; box: VisualRect; dx: number; dy: number; crosses: boolean; guided: boolean; cut: ClipWindow | null }

/** What `probeMoving` read of the pieces that move. */
interface Probed { origins: (Origin | null)[]; kidsOf: CardKid[][]; probed: VisualRect[]; placed: VisualRect[] }

/** A stand-in travelling around a piece (`Was.face`, `Was.drew`): it stays about it as it goes from
 *  `from` to `to`, in screen px. */
interface Trail { el: HTMLElement; from: Box; to: Box }

/** What a reading found to draw, and what draws each piece: itself, or its copy in the lifted layer. */
interface Plan {
  reads: PieceRead[]; arrivals: HTMLElement[]; trails: Trail[]; riders: RiderRead[];
  targets: HTMLElement[]; riderTargets: HTMLElement[]; lifted: boolean[];
}

/** Draws what the page shows now and the pass has not drawn yet. */
function reconcile(play: Play): void {
  const reading = readPage(play);
  const found = readFresh(play, reading);
  const plan = liftCopies(play, found);
  arriveAroundFaces(play, plan);
  liftRiders(play, plan);
  const probed = probeMoving(play, plan);
  cutCopies(play, plan);
  for (const el of plan.arrivals) arrive(play, el);
  carryTrails(play, plan.trails);
  const stoodIn = standOldCardContent(play, reading, plan);
  movePieces(play, reading, plan, probed, stoodIn);
  inkWords(play, reading, plan);
  carryRiders(play, plan, probed);
  crossfadeReflowed(play, reading, plan);
  crossRiders(play, reading);
  leaveRemoved(play, reading);
  if (play.scope.presence) fadePresence(play);
}

/** Reads the pieces and guides the page shows now, before anything moves a piece: those the pass has
 *  not drawn, whose content stands otherwise inside it, and where the scope's frame stands. */
function readPage(play: Play): Reading {
  const { scope, first, done, followed } = play;
  const now = marked(scope);
  const guides = guidesOf(scope);
  const boxes = new Map<string, VisualRect>();
  const fresh: [string, HTMLElement][] = [];
  for (const [id, el] of now) if (done.pieces.get(id) !== el) { fresh.push([id, el]); boxes.set(id, visualRect(el)); }
  // Read before anything moves a piece: whose content stands otherwise inside it. A piece the pass
  // already carries is read with its moves set aside.
  const reflowing = new Set<HTMLElement>();
  for (const [id, el] of now) {
    const was = first.pieces.get(id);
    if (!was?.content?.length || done.crossfaded.has(el)) continue;
    const carriedNow = done.pieces.get(id) === el ? followed.find((p) => (p.real ?? p.el) === el) : undefined;
    const moved = carriedNow
      ? bare(carriedNow.anims, () => drawn(visualRect(el)) && contentMoved(was, el))
      : !!boxes.get(id) && drawn(boxes.get(id)!) && contentMoved(was, el);
    if (moved) reflowing.add(el);
  }
  const frame = scope.frame?.() ?? null;
  const frameAt = frame ? visualRect(frame) : null;
  play.lag = frameAt && first.frame ? { dx: frameAt.left - first.frame.left, dy: frameAt.top - first.frame.top } : { dx: 0, dy: 0 };
  return { now, guides, boxes, fresh, reflowing, frame, frameAt, clips: clipCache() };
}

/** Where the piece or guide `id` that pieces ride stands laid out now, or null where it stands nowhere. */
function anchorNow({ scope, followed }: Play, { boxes, guides }: Reading, id: string): VisualRect | null {
  const carriedNow = followed.find((p) => (p.real ?? p.el).getAttribute(scope.attr) === id);
  if (carriedNow) return carriedNow.box;
  const box = boxes.get(id) ?? (guides.get(id) ? visualRect(guides.get(id)!) : null);
  return box && drawn(box) ? box : null;
}

function anchorWas(play: Play, id: string): VisualRect | null {
  const box = play.first.pieces.get(id)?.box ?? play.first.guides.get(id) ?? null;
  return box ? placeOf(play, box) : null;
}

/** What the scrollers around `el` show of it once settled, where a lifting scope may draw it by a copy. */
const windowNow = (play: Play, reading: Reading, el: Element) =>
  (play.liftRung !== null ? windowOf(el, play.scope.within(), 'target', reading.clips) : null);

/** Reads every piece the pass has not drawn yet, before any animation starts (a read after one starts
 *  recalculates the page's style, once per piece if they interleave), standing back what leaves. */
function readFresh(play: Play, reading: Reading): Pick<Plan, 'reads' | 'arrivals' | 'trails' | 'riders'> {
  const { first, done, clip, liftRung, solid } = play;
  const { now, guides, boxes, fresh, frame, clips } = reading;
  const reads: PieceRead[] = [];
  const arrivals: HTMLElement[] = [];
  const trails: Trail[] = [];
  const riders: RiderRead[] = [];
  for (const [id, el] of fresh) {
    done.pieces.set(id, el);
    const box = boxes.get(id)!;
    if (!drawn(box)) continue;
    const was = first.pieces.get(id);
    // Lifted, a piece travelling to where its scroller cuts it off would vanish as it lands: it fades
    // out where it stood instead, as one only the old arrangement had.
    if (was && !was.ride && liftRung !== null && cutOff(el, clips)) {
      done.left.add(id);
      const stood = was.el.isConnected ? { ...was, el: snapshot(was.el) } : onLiftedRung(play, was);
      const host = standIn(stood, placeOf(play, was.box));
      cutStood(play, stood, placeOf(play, was.box));
      leave(play, stood, host);
      continue;
    }
    const on = el.getAttribute(MORPH_RIDE_ATTR);
    if (on !== null) {
      if (clip && outside(box, clip)) continue;
      const from = anchorWas(play, on), to = anchorNow(play, reading, on);
      const at = el.getAttribute(MORPH_RIDE_AT_ATTR);
      const share = to ? shareIn(to, box) : { x: 0.5, y: 0.5 };
      const a = from && to ? ridePoint(from, at, share) : null, b = to ? ridePoint(to, at, share) : null;
      const dx = a && b ? a.x - b.x : 0, dy = a && b ? a.y - b.y : 0;
      // Its old self stood where its new self starts, at its size: it rides whole.
      const stood = was ? placeOf(play, was.box) : null;
      const whole = !!stood && !!a && Math.abs(stood.left - (box.left + dx)) < 1 && Math.abs(stood.top - (box.top + dy)) < 1
        && Math.abs(stood.width - box.width) < 1 && Math.abs(stood.height - box.height) < 1;
      if (whole) solid.add(id);
      riders.push({ id, el, box, dx, dy, crosses: !whole, guided: !now.has(on) && guides.has(on), cut: windowNow(play, reading, el) });
      continue;
    }
    if (!was) {
      if (!done.arrived.has(el) && (!clip || !outside(box, clip))) { done.arrived.add(el); arrivals.push(el); }
      continue;
    }
    // Between a piece with a face and one without, the picture travels between the face's box and the
    // other piece's, and the piece with the face travels around it.
    const face = liftRung !== null || was.seen ? el.querySelector<HTMLElement>(`[${MORPH_FACE_ATTR}]`) : null;
    const faceBox = face ? visualRect(face) : null;
    const facing = liftRung !== null && (was.face !== undefined) !== (faceBox !== null && drawn(faceBox));
    const toFace = facing && !was.face;
    // The same picture travels as itself; anything else crosses over from the old one as it departs.
    const crosses = facing && (was.picture == null || was.picture !== pictureOf(toFace ? face! : el));
    const shape = el.getAttribute(MORPH_SHAPE_ATTR);
    // Its face sets off from the face's old box, where it travels to its face or the screen drew it.
    const start = toFace || (was.seen && faceBox && drawn(faceBox))
      ? startAround(placeOf(play, was.box), box, faceBox!, face!.getAttribute(MORPH_SHAPE_ATTR))
      : startOf(placeOf(play, facing ? was.face! : was.box), box, shape);
    const from = { left: start.left, top: start.top, width: start.sx * box.width, height: start.sy * box.height };
    if (facing && (was.face || crosses)) {
      done.left.add(id);
      const own = was.el.isConnected ? { ...was, el: snapshot(was.el) } : was;
      // A piece leaving its face travels over every clip; an old picture crossing over stands where it
      // stood, on the lifted rung where its parent left with it.
      const stood = !was.face && own.parent?.isConnected ? own : { ...own, parent: null, z: String(liftRung) };
      const host = standIn(stood, placeOf(play, was.box));
      cutStood(play, stood, placeOf(play, was.box));
      if (was.face) trails.push({ el: stood.el, from, to: box });
      leave(play, stood, host);
    }
    // What drew it where it sets off from travels around it, standing where it stood over the page, once.
    const drew = was.drew;
    if (drew) {
      was.drew = undefined;
      const host = standIn(drew, drew.box);
      trails.push({ el: drew.el, from, to: box });
      leave(play, drew, host);
    }
    if (toFace) done.arrived.add(el);
    reads.push({
      toFace, crosses, el, was, box, content: shape === 'card' ? was.scale / effectiveZoom(el) : 1, origin: bareOrigin(el),
      opacity: shownOpacity(getComputedStyle(el)), layer: was.layer ? layerOf(el) : null, layout: layoutIn(el, frame), shape, start,
      cut: windowNow(play, reading, el),
    });
  }
  return { reads, arrivals, trails, riders };
}

const still = ({ start: { left, top, sx, sy }, box }: { start: { left: number; top: number; sx: number; sy: number }; box: VisualRect }) =>
  Math.abs(left - box.left) < 0.5 && Math.abs(top - box.top) < 0.5 && Math.abs(sx - 1) < 0.005 && Math.abs(sy - 1) < 0.005;

/** Where a read piece's move starts, as a box in screen px. */
const startBox = ({ start, box }: PieceRead): Box => ({ left: start.left, top: start.top, width: start.sx * box.width, height: start.sy * box.height });

/** A lifting scope draws each piece that travels by a copy in its lifted layer; one standing still
 *  stays itself. The copies share one rung, so the later drawn stands over the earlier: a piece marked
 *  to travel over the rest is drawn last. */
function liftCopies(play: Play, { reads, arrivals, trails, riders }: Pick<Plan, 'reads' | 'arrivals' | 'trails' | 'riders'>): Plan {
  const over = (read: PieceRead) => (read.el.hasAttribute(MORPH_OVER_ATTR) ? 1 : 0);
  const lifts = new Map<PieceRead, HTMLElement>();
  if (play.liftRung !== null) {
    for (const read of [...reads].sort((a, b) => over(a) - over(b))) if (!still(read)) lifts.set(read, liftOut(play, read.el, read.box));
  }
  const targets = reads.map((read) => lifts.get(read) ?? read.el);
  return { reads, arrivals, trails, riders, targets, riderTargets: [], lifted: [] };
}

/** A piece travelling to its face arrives around it late, the face showing all the way; a picture
 *  crossing over fades in from its departure. */
function arriveAroundFaces(play: Play, { reads, targets }: Plan): void {
  reads.forEach((read, i) => {
    const target = targets[i]!;
    const face = read.toFace ? target.querySelector<HTMLElement>(`[${MORPH_FACE_ATTR}]`) : null;
    for (let n = face; n && n !== target && n.parentElement; n = n.parentElement) {
      for (const kin of n.parentElement.children) if (kin !== n && kin instanceof HTMLElement) arrive(play, kin);
    }
    if (read.crosses) fadeIn(play, face ?? target, { length: play.out });
  });
}

/** Draws each riding piece that moves by a copy in a lifting scope's layer. */
function liftRiders(play: Play, plan: Plan): void {
  const { reads, targets, riders } = plan;
  plan.riderTargets = riders.map(({ el, box, dx, dy }) =>
    (play.liftRung !== null && (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5) ? liftOut(play, el, box) : el));
  plan.lifted = targets.map((t, i) => t !== reads[i]!.el);
}

/** Reads, for every piece that moves, its origin and a card's children before anything moves it, then
 *  how far a `translate` of one px in its own space moves it on screen, all probed together. */
function probeMoving({ duration }: Play, { reads, targets, riders, riderTargets, lifted }: Plan): Probed {
  const shift = `translate(${PROBE_PX}px, ${PROBE_PX}px)`;
  const moving = [...targets, ...riderTargets];
  // A copy wears no transform of its own, and a card's children are read off what is drawn.
  const origins = targets.map((t, i) => (lifted[i] ? bareOrigin(t) : reads[i]!.origin));
  const kidsOf = targets.map((t, i) => (reads[i]!.shape === 'card' ? cardKids(t) : []));
  const probes = moving.map((el) => {
    const probe = el.animate([{ transform: shift }, { transform: shift }], { duration, composite: 'add' });
    probe.pause();
    return probe;
  });
  const probed = moving.map((el) => visualRect(el));
  const placed = moving.map((_, i) => (i < targets.length ? reads[i]!.box : riders[i - targets.length]!.box));
  for (const probe of probes) probe.cancel();
  return { origins, kidsOf, probed, placed };
}

/** Cuts each lifted copy as the scrollers around its piece cut it at either end of its travel. */
function cutCopies(play: Play, { reads, targets, riders, riderTargets, lifted }: Plan): void {
  reads.forEach((read, i) => {
    if (lifted[i]) cutTravel(play, targets[i]!, { from: startBox(read), to: read.box }, { was: read.was.window, now: read.cut });
  });
  riders.forEach(({ id, el, box, dx, dy, cut }, j) => {
    const target = riderTargets[j]!, from = { left: box.left + dx, top: box.top + dy, width: box.width, height: box.height };
    if (target !== el) cutTravel(play, target, { from, to: box }, { was: play.first.pieces.get(id)?.window, now: cut });
  });
}

/** A stand-in travelling around a piece (one that left its face, or what drew it where it set off) is
 *  carried with it: scaled with it from its own top left corner, after the transform it wears (a
 *  carried copy is placed by one), it stands about the piece as it stood on every frame. */
function carryTrails({ started, duration, easing }: Play, trails: Trail[]): void {
  const trailAt = trails.map(({ el }) => ({ at: visualRect(el), w: parseFloat(el.style.width), h: parseFloat(el.style.height), own: copyTransform(el) }));
  trails.forEach(({ el, from, to }, i) => {
    const { at, w, h, own } = trailAt[i]!;
    const sx = to.width / from.width, sy = to.height / from.height;
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;
    // Screen px per px of its own.
    const kx = w > 0 ? at.width / w : 1, ky = h > 0 ? at.height / h : 1;
    const tx = (to.left - at.left - sx * (from.left - at.left)) / kx, ty = (to.top - at.top - sy * (from.top - at.top)) / ky;
    el.style.transformOrigin = '0px 0px';
    const frames = [{ transform: `${own}${MORPH_REST}` }, { transform: `${own}translate(${tx}px, ${ty}px) scale(${sx}, ${sy})` }];
    started.push(el.animate(frames, { duration, easing, fill: 'forwards' }));
  });
}

/** A card's old content stands in before the card moves, as far from its new corner as it stood from
 *  its old one, so the card's start and its content's carry together draw it where it stood. */
function standOldCardContent(play: Play, { reflowing }: Reading, { reads, targets }: Plan): Map<HTMLElement, CardKid[]> {
  const stoodIn = new Map<HTMLElement, CardKid[]>();
  reads.forEach(({ el, was, box, shape }, i) => {
    if (!reflowing.has(el) || shape !== 'card') return;
    const into = targets[i]!;
    const stood = placeOf(play, was.box);
    // The card is the box its fixed copies stand in from the start, as its move would make it, without
    // a transform of its own that a re-aimed move would read; given back once the last has faded.
    const hint = into.style.willChange;
    into.style.willChange = 'transform';
    const copies = crossfade(play, was, el, into, { shift: { dx: box.left - stood.left, dy: box.top - stood.top } });
    void Promise.allSettled(copies.map(({ fade }) => fade.finished)).then(() => { into.style.willChange = hint; });
    stoodIn.set(el, copies.map(({ copy }) => ({ el: copy, box: visualRect(copy), k: effectiveZoom(copy), origin: bareOrigin(copy), stood: true })));
  });
  return stoodIn;
}

/** Starts each read piece's move and opacity, and follows it, a piece standing still included. */
function movePieces(
  play: Play, { frameAt }: Reading, { reads, targets, lifted }: Plan,
  { origins, kidsOf, probed, placed }: Probed, stoodIn: Map<HTMLElement, CardKid[]>,
): void {
  const { scope, started, followed, duration, easing, fitCards } = play;
  reads.forEach(({ el, was, box, content, opacity, layer, shape, start, layout }, i) => {
    const target = targets[i]!;
    const kids = [...kidsOf[i]!, ...(stoodIn.get(el) ?? [])];
    // A piece that drops to a lower layer stands on its old one while it is carried, so it never
    // passes under what it stood over.
    if (layer && was.layer && layer.z < was.layer.z) raise(scope, layer.el, was.layer.z);
    // Its own opacity (a tile behind a folded stack, a control veiled or unveiled) runs from the one it
    // stood at; one veiled now stays drawn while it fades, wherever what holds it is drawn.
    if (Math.abs(opacityOf(was.opacity) - opacityOf(opacity)) > 0.005) {
      const drawnOn = opacityOf(opacity) === 0 ? { visibility: 'inherit' } : {};
      const frames = [{ opacity: String(opacityOf(was.opacity)), ...drawnOn }, { opacity: String(opacityOf(opacity)), ...drawnOn }];
      started.push(target.animate(frames, { duration, easing }));
    }
    const kx = (probed[i]!.left - placed[i]!.left) / PROBE_PX;
    const ky = (probed[i]!.top - placed[i]!.top) / PROBE_PX;
    if (Math.abs(kx) < 1e-3 || Math.abs(ky) < 1e-3) return;
    const piece: Carried = {
      el: target, ...(lifted[i] ? { real: el } : {}), box, kx, ky, origin: origins[i]!, shape, wasScale: shape === 'card' ? was.scale : null, content,
      fit: fitCards, kids, anims: [], layout, frameAt, start: box, duration, since: 0,
    };
    // A piece standing still is followed too, so a later commit that lays it out elsewhere moves it on.
    followed.push(piece);
    if (still({ start, box })) return;
    piece.start = { left: start.left, top: start.top, width: start.sx * box.width, height: start.sy * box.height };
    piece.anims = movePiece(piece, start, kids, { duration, easing });
    started.push(...piece.anims);
  });
}

/** A word's copy is drawn in the ink it travels between, under the plate it travels on where it has one. */
function inkWords({ started, duration, easing }: Play, { now }: Reading, { reads, targets, lifted }: Plan): void {
  const travelOf = (read: PieceRead): Travel => ({ from: startBox(read), to: read.box });
  reads.forEach((read, i) => {
    if (!lifted[i] || !read.was.ink) return;
    const plateId = read.el.getAttribute(MORPH_INK_ATTR);
    const plateEl = plateId ? now.get(plateId) : undefined;
    const plate = plateEl ? reads.find((r) => r.el === plateEl) : undefined;
    const ink = { was: read.was.ink, now: inkOf(getComputedStyle(read.el)) };
    started.push(...inkTravel(targets[i]!, ink, { word: travelOf(read), plate: plate ? travelOf(plate) : null }, { duration, easing }));
  });
}

/** A riding piece is carried only as far as what it rides moves, on the travel's clock, crossing
 *  over where its place beside it changed. A lifted copy riding a piece has its move written after
 *  its own transform (`copyTransform`), so it keeps with that piece's; a live piece's move is added
 *  to the transform it wears, which may change under it, and so is one riding a guide, which keeps
 *  with the guide's own glide on the main thread. */
function carryRiders(play: Play, { targets, riders, riderTargets }: Plan, { probed, placed }: Probed): void {
  const { started, done, duration, easing } = play;
  const riderOwn = riderTargets.map((target, j) => (target === riders[j]!.el || riders[j]!.guided ? null : copyTransform(target)));
  riders.forEach(({ el, dx, dy, crosses }, j) => {
    const target = riderTargets[j]!, i = targets.length + j, own = riderOwn[j]!;
    done.arrived.add(el);
    if (crosses) arrive(play, target);
    const kx = (probed[i]!.left - placed[i]!.left) / PROBE_PX, ky = (probed[i]!.top - placed[i]!.top) / PROBE_PX;
    if ((Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) || Math.abs(kx) < 1e-3 || Math.abs(ky) < 1e-3) return;
    const frames = [{ transform: `${own ?? ''}translate(${dx / kx}px, ${dy / ky}px)` }, { transform: `${own ?? ''}translate(0px, 0px)` }];
    started.push(target.animate(frames, own === null ? { duration, easing, composite: 'add' } : { duration, easing }));
  });
}

/** Any other piece's old content stands in under its move's start, which carries it from the scale
 *  the piece starts at. */
function crossfadeReflowed(play: Play, { now, reflowing }: Reading, { reads, targets }: Plan): void {
  const { first, done, followed } = play;
  for (const [id, el] of now) {
    const was = first.pieces.get(id);
    if (!was || !reflowing.has(el) || done.crossfaded.has(el)) continue;
    const read = reads.findIndex((r) => r.el === el);
    const into = read >= 0 ? targets[read]! : el;
    const carrier = followed.find((p) => p.el === into);
    const under = carrier ? Math.sqrt((carrier.start.width / carrier.box.width) * (carrier.start.height / carrier.box.height)) : 1;
    crossfade(play, was, el, into, { under });
  }
}

/** A riding piece's old self crosses over: a copy of it, as it stood, rides what it rode to where
 *  that stands now, fading out where its new self fades in. */
function crossRiders(play: Play, reading: Reading): void {
  const { first, done, solid, liftRung, started, duration, easing } = play;
  const { now, guides } = reading;
  for (const [id, was] of first.pieces) {
    if (!was.ride || done.left.has(id) || solid.has(id)) continue;
    done.left.add(id);
    const box = placeOf(play, was.box);
    const from = anchorWas(play, was.ride.on), to = anchorNow(play, reading, was.ride.on);
    const stood: Was = liftRung === null
      ? { ...was, el: was.ride.copy, parent: was.el.isConnected ? was.parent : null }
      : { ...was, el: was.ride.copy, parent: null, z: String(liftRung) };
    const host = standIn(stood, box);
    cutStood(play, stood, box);
    leave(play, stood, host);
    if (!from || !to) continue;
    const share = shareIn(from, box);
    const a = ridePoint(from, was.ride.at, share), b = ridePoint(to, was.ride.at, share);
    const own = parseFloat(stood.el.style.width), k = own > 0 ? visualRect(stood.el).width / own : 1;
    if (Math.abs(b.x - a.x) < 0.5 && Math.abs(b.y - a.y) < 0.5) continue;
    const guided = !now.has(was.ride.on) && guides.has(was.ride.on), worn = guided ? '' : copyTransform(stood.el);
    const frames = [{ transform: `${worn}translate(0px, 0px)` }, { transform: `${worn}translate(${(b.x - a.x) / k}px, ${(b.y - a.y) / k}px)` }];
    started.push(stood.el.animate(frames, guided ? { duration, easing, composite: 'add' } : { duration, easing }));
  }
}

/** A piece the re-arrangement removed, at once or a commit later, fades out where it stood. */
function leaveRemoved(play: Play, { now }: Reading): void {
  const { first, done } = play;
  for (const [id, was] of first.pieces) {
    if (was.ride || now.has(id) || done.left.has(id) || was.el.isConnected) continue;
    done.left.add(id);
    const stood = onLiftedRung(play, was);
    const host = standIn(stood, placeOf(play, was.box));
    cutStood(play, stood, placeOf(play, was.box));
    leave(play, stood, host);
  }
}

/** Fades content only one arrangement shows: content inside an arriving piece arrives with it, and
 *  inside a re-flowing one the crossfade carries it. */
function fadePresence(play: Play): void {
  const { scope, first, done, out } = play;
  const shownNow = shownContent(scope);
  for (const [id, { el }] of shownNow) {
    if (first.shown.has(id) || done.shownIn.has(el) || within(done.arrived, el) || within(done.crossfaded, el) || within(done.landed, el)) continue;
    done.shownIn.add(el);
    fadeIn(play, el, { length: out });
  }
  for (const [id, was] of first.shown) {
    if (shownNow.has(id) || done.shownOut.has(id)) continue;
    done.shownOut.add(id);
    // Content that left with its piece fades inside that piece's stand-in, and content of a
    // re-flowing piece inside the copy of its old content.
    if (scope.leaving.some((gone) => gone.contains(was.el)) || (was.piece && done.crossfaded.has(was.piece))) continue;
    const copy = was.el.isConnected ? copyOf(was) : null;
    if (copy && !copy.parent) continue;
    const stood = copy ? copy.was : was;
    fadeOut(play, stood, standIn(stood, placeOf(play, was.box)));
  }
}

/** Content a carried piece mounts while the pass runs (a window's late controls) fades in over the
 *  departure share from where it lands, as the content it joins did. */
function watchLanding(play: Play, pass: Pass): MutationObserver | null {
  const { scope, started, followed, done, out } = play;
  const landing = typeof MutationObserver === 'function' ? new MutationObserver((records) => {
    if (scope.running !== started) { landing?.disconnect(); return; }
    const added = new Set<HTMLElement>();
    for (const r of records) for (const n of r.addedNodes) if (n instanceof HTMLElement && !isStandIn(n)) added.add(n);
    for (const el of added) {
      // Once for what lands together: the outermost of it, and inside a piece the pass carries.
      if (done.landed.has(el) || !followed.some((p) => p.el !== el && p.el.contains(el))) continue;
      let outer = false;
      for (let n = el.parentElement; n && !outer; n = n.parentElement) outer = added.has(n) || done.landed.has(n) || isStandIn(n);
      if (outer || !drawn(visualRect(el))) continue;
      done.landed.add(el);
      const anim = fadeIn(play, el, { length: out });
      anim.id = MORPH_ANIMATION;
      if (!pass.off) anim.pause();
    }
  }) : null;
  landing?.observe(document.body, { subtree: true, childList: true });
  return landing;
}
