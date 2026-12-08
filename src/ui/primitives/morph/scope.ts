/** The morph's passes: where a morph looks for its pieces, what its running pass holds, and what the
 *  page's morph tells the surfaces placed from its pieces. */
import { createSignal } from '../../../core/base/signal';
import { z as rungs } from '../../design/styles';
import { visualRect, type VisualRect } from '../../design/visual-rect';
import { drawn } from './geometry';
import type { Carried } from './moves';
import { layerOf, type Was } from './snapshot';
import { MORPH_ATTR, MORPH_GUIDE_ATTR, MORPH_PRESENCE_ATTR, MORPH_RAISED_ATTR, MORPH_Z_VAR, MORPHING_ATTR } from './vocabulary';

/** Whether the page's morph has measured its pieces and not yet played: a commit now is one it
 *  carries, so a piece's own reflow lands at once rather than travelling a second time. */
export function pageMorphing(): boolean {
  return typeof document !== 'undefined' && document.documentElement.hasAttribute(MORPHING_ATTR);
}

/** The pieces measured before a re-arrangement, by id, the content shown in only one arrangement that
 *  stood shown, by id, and the window they were measured in. */
export interface MorphFirst {
  pieces: Map<string, Was>; shown: Map<string, Was>; view: { w: number; h: number }; scope: Scope;
  /** The boxes of the guides pieces ride, by id (`MORPH_GUIDE_ATTR`). */
  guides: Map<string, VisualRect>;
  /** Where a scoped morph's frame stood drawn as its pieces were measured (`Scope.frame`). */
  frame: VisualRect | null;
}

/** One pass of a morph, told as `playMorph` starts it: it settles once every animation of it has
 *  finished or been cancelled, a held pass once a later pass or `stopMorph` retires it. A newer pass
 *  is always told before an older one settles. */
export interface MorphRun { settled: Promise<void> }

const morphs = createSignal<MorphRun | null>(null);

/** Calls `tell` each time a morph pass starts, held and with nothing to draw included, for a surface
 *  placed from a piece (the character, who holds her place until the newest run settles). */
export function onMorph(tell: (run: MorphRun) => void): () => void {
  return morphs.subscribe((run) => { if (run) tell(run); });
}

const layouts = new Set<() => void>();

/** Places every surface placed from a piece's box (`onMorphLayout`). */
export function placeLayouts(): void {
  for (const place of layouts) place();
}

/** Calls `place` just before a morph measures where its pieces end, and again each time the pass
 *  re-aims a piece a later commit moved, for a piece placed from another piece's box (the character on
 *  her seat), so it stands at its new place when measured and ends where it rests. */
export function onMorphLayout(place: () => void): () => void {
  layouts.add(place);
  return () => { layouts.delete(place); };
}

/** Where a morph looks for its pieces and what its running pass holds. */
export interface Scope {
  /** The subtree searched, and the attribute naming a piece in it. */
  within: () => ParentNode | null;
  attr: string;
  /** The attribute naming content only one arrangement shows, where the scope fades it. */
  presence?: string;
  /** Wears `MORPHING_ATTR` from the first measure to the second. */
  holder: () => Element | null;
  /** The box a scoped morph's pieces are seen in; one outside it neither leaves nor arrives. */
  clip?: () => VisualRect | null;
  /** The element a scoped morph's pieces are laid out in: a move of it (a panel a finger resizes) carries
   *  them as it carries the rest of its content, and a running pass follows only what moves inside it. */
  frame?: () => HTMLElement | null;
  /** Tells followers a pass started: the page's, and a scoped morph's own `play`. */
  tell?: (run: MorphRun) => void;
  running: Animation[];
  /** What the running morph stood back in to fade out, removed when it has. */
  leaving: HTMLElement[];
  /** Settles the current pass's run: a held one, or one whose animations have not started. */
  retire: (() => void) | null;
  /** The pieces the running pass draws, with the boxes the layout gives them. */
  pieces: Carried[];
  /** Layers the running pass stands on a higher rung. */
  raised: HTMLElement[];
  /** The running pass's clock (null while it is held): one of its moves on the time they set off at
   *  (`passClock`), whose start the compositor gives it, as it gives the others theirs. */
  clock: Animation | null;
  /** Whether its travelling pieces are drawn as copies in a lifted layer (`morphScope`'s `lift`). */
  lift?: boolean;
  /** What the running pass lifted: the layers its copies stand in, and the animations hiding the
   *  pieces they stand for; both go as the pass lands or ends. */
  lifted: { layers: HTMLElement[]; hides: Animation[] };
}

export const page: Scope = {
  within: () => (typeof document === 'undefined' ? null : document), attr: MORPH_ATTR, presence: MORPH_PRESENCE_ATTR,
  holder: () => document.documentElement, tell: (run) => morphs.emit(run), running: [], leaving: [], retire: null, pieces: [], raised: [], clock: null,
  lifted: { layers: [], hides: [] },
};

/** Starts a pass: ends the one before and tells the followers of the new run, whose `settled`
 *  resolves through the returned function. */
export function startPass(scope: Scope): (done: Promise<unknown>) => void {
  endPass(scope);
  let resolve!: () => void;
  const settled = new Promise<void>((r) => { resolve = r; });
  scope.retire = resolve;
  scope.tell?.({ settled });
  return (done) => { void done.then(resolve, resolve); };
}

export function endPass(scope: Scope): void {
  for (const anim of scope.running) anim.cancel();
  scope.running = [];
  for (const el of scope.leaving) el.remove();
  scope.leaving = [];
  scope.retire?.();
  scope.retire = null;
  scope.pieces = [];
  scope.clock?.cancel();
  scope.clock = null;
  lower(scope);
  land(scope);
}

/** Shows the pieces the pass lifted again and takes their copies away, in one frame. */
export function land(scope: Scope): void {
  for (const hide of scope.lifted.hides) hide.cancel();
  for (const layer of scope.lifted.layers) layer.remove();
  scope.lifted = { layers: [], hides: [] };
}

/** Gives each layer the running pass raised back its own rung. */
export function lower(scope: Scope): void {
  for (const el of scope.raised) { el.removeAttribute(MORPH_RAISED_ATTR); el.style.removeProperty(MORPH_Z_VAR); }
  scope.raised = [];
}

/** Stands `el` on rung `z` until the pass lowers it, or on a higher one another piece raised it to. */
export function raise(scope: Scope, el: HTMLElement, z: number): void {
  if (scope.raised.includes(el) && Number(el.style.getPropertyValue(MORPH_Z_VAR)) >= z) return;
  el.style.setProperty(MORPH_Z_VAR, String(z));
  el.setAttribute(MORPH_RAISED_ATTR, '');
  if (!scope.raised.includes(el)) scope.raised.push(el);
}

/** Where `el` stands once the page's running morph has drawn the piece it is, or is inside, to that
 *  piece's box, in screen px: its drawn box carried with that piece's (or, inside a card, with the
 *  card's child it is in) from where it is drawn to its box. Outside a moving piece it is where `el` is
 *  drawn. For a surface placed from an element inside a piece (the character on her seat). */
export function restingRect(el: Element): VisualRect {
  const r = visualRect(el);
  const piece = page.pieces.find((p) => p.anims.length && p.el.contains(el));
  if (!piece) return r;
  if (piece.el === el) return piece.box;
  // A card's content scales apart from its outline: carried with the child of the card it is in.
  const kid = piece.kids.length ? piece.kids.find((k) => k.el.contains(el)) : null;
  const moving = kid ? kid.el : piece.el, b = kid ? kid.box : piece.box;
  if (piece.kids.length && !kid) return r;
  const d = visualRect(moving);
  if (!drawn(d)) return r;
  const sx = b.width / d.width, sy = b.height / d.height;
  const left = b.left + (r.left - d.left) * sx, top = b.top + (r.top - d.top) * sy, width = r.width * sx, height = r.height * sy;
  return { x: left, y: top, left, top, width, height, right: left + width, bottom: top + height };
}

/** Ends whatever morph is running or held, at once: its pieces stand where the layout puts them, its
 *  stand-ins are gone and transitions inside pieces run again. For a host that unmounts. */
export function stopMorph(): void {
  undrawn = false;
  endPass(page);
  document.documentElement.removeAttribute(MORPHING_ATTR);
}

export function marked(scope: Scope): Map<string, HTMLElement> {
  const out = new Map<string, HTMLElement>();
  const within = scope.within();
  if (!within) return out;
  for (const el of within.querySelectorAll<HTMLElement>(`[${scope.attr}]`)) {
    const outer = el.parentElement?.closest(`[${scope.attr}]`);
    if (outer && within.contains(outer)) continue;
    const id = el.getAttribute(scope.attr)!;
    if (!out.has(id)) out.set(id, el);
  }
  return out;
}

/** Set from the page's measure to the play that first draws its pieces where they stood. */
let undrawn = false;

export function setUndrawn(on: boolean): void {
  undrawn = on;
}

/** Whether the page's morph is carrying the chrome: measured and not yet played, held, or running. A
 *  surface's own glide of a size the re-arrangement changes stands down meanwhile, since the morph
 *  draws the change. */
export function pageMorphCarrying(): boolean {
  return undrawn || pageMorphing() || page.running.some((anim) => anim.playState === 'running' || anim.playState === 'paused');
}

/** Whether the page's morph has measured a re-arrangement it has not yet drawn: what stands laid out
 *  now is the new arrangement, which no frame shows, so a surface placed from a piece waits a frame. */
export function pageUndrawn(): boolean {
  return undrawn;
}

/** The guides in `scope`, by id. */
export function guidesOf(scope: Scope): Map<string, HTMLElement> {
  const out = new Map<string, HTMLElement>();
  for (const el of scope.within()?.querySelectorAll<HTMLElement>(`[${MORPH_GUIDE_ATTR}]`) ?? []) {
    const id = el.getAttribute(MORPH_GUIDE_ATTR)!;
    if (!out.has(id)) out.set(id, el);
  }
  return out;
}

/** The rung a lifting scope's layer stands on: that of the outermost layer its element stands in, over
 *  everything of that layer as it comes later on the page, or what a control opened stands on. */
export function liftRungOf(scope: Scope): number {
  const root = scope.holder();
  return (root instanceof HTMLElement ? layerOf(root)?.z : null) ?? rungs.opened;
}
