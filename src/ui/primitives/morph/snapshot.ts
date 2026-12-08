/** What a morph reads of a piece as it stands and the copies it stands back in its place: measured
 *  pieces, snapshots of their content, and the stand-ins that fade out where they stood. */
import { effectiveZoom, ownZoom, visualRect, type VisualRect } from '../../design/visual-rect';
import { drawn, type ClipWindow } from './geometry';
import type { Ink } from './ink';
import { isStandIn, MORPH_STAND_IN_ATTR, OWN_ATTRS, OWN_MARKED } from './vocabulary';

/** A piece as it stood before the re-arrangement, with what it needs to stand there again on its way out. */
export interface Was {
  el: HTMLElement;
  box: VisualRect;
  parent: HTMLElement | null;
  /** The product of its own and its ancestors' `zoom`: screen px per px of its own. */
  scale: number;
  opacity: string;
  z: string;
  /** For a piece whose parent left with it: the parent's type and colour, the custom properties set
   *  on its ancestors and their zoom, which a layer of its own stands in for. */
  inherited: { zoom: number; style: [string, string][] };
  /** For content shown in one arrangement: the scroller or clip around it, outside which a copy of it
   *  stands to fade out where it is still on the page but no longer shown. */
  clip?: Element | null;
  /** For a piece whose content re-flows: a copy of each child as it stood, to fade out in its place. */
  content?: Was[];
  /** For such a piece: where its drawn descendants stood, as shares of its box (`layoutShares`). */
  shares?: number[];
  /** For content shown in one arrangement: the piece it stands in. */
  piece?: HTMLElement | null;
  /** The outermost layer the piece stands in that has a rung of its own, and that rung. */
  layer?: { el: HTMLElement; z: number } | null;
  /** For a riding piece: what it rides (`MORPH_RIDE_ATTR`), the edges it holds to, and a copy of it as
   *  it stood, to cross over from. */
  ride?: { on: string; at: string | null; copy: HTMLElement };
  /** For a piece holding a face (`MORPH_FACE_ATTR`): where the face stood. */
  face?: VisualRect;
  /** The picture its face, or the piece itself, showed, by its source; null for none. */
  picture?: string | null;
  /** For a piece set off from where the screen drew it (`morphFrom`): `box` is its face's where it has one. */
  seen?: boolean;
  /** For a word inked otherwise in each arrangement (`MORPH_INK_ATTR`): the ink it stood in. */
  ink?: Ink;
  /** For such a piece: a copy of what drew it there, as it stood. */
  drew?: Was;
  /** In a lifting scope: what the scrollers and clips around the piece showed of it (`windowOf`). */
  window?: ClipWindow | null;
}

/** The picture `el` shows, by its source: its own where it is one, else the topmost inside it (a
 *  picture is drawn over its plate). */
export function pictureOf(el: Element): string | null {
  const all = el.querySelectorAll('img');
  const img = el instanceof HTMLImageElement ? el : all[all.length - 1];
  return img?.getAttribute('src') ?? null;
}

function inheritedOf(el: HTMLElement): Was['inherited'] {
  const zoom = el.parentElement ? effectiveZoom(el.parentElement) : 1;
  const vars = new Map<string, string>();
  for (let node = el.parentElement; node; node = node.parentElement) {
    for (let i = 0; i < node.style.length; i++) {
      const name = node.style[i]!;
      if (name.startsWith('--') && !vars.has(name)) vars.set(name, node.style.getPropertyValue(name));
    }
  }
  const parent = el.parentElement ? getComputedStyle(el.parentElement) : null;
  const type: [string, string][] = parent
    ? [['color', parent.color], ['font-family', parent.fontFamily], ['font-size', parent.fontSize], ['font-weight', parent.fontWeight], ['line-height', parent.lineHeight]]
    : [];
  return { zoom, style: [...type, ...vars] };
}

/** How strongly a piece is drawn: its opacity, none where it stands hidden (a veiled control). */
export const shownOpacity = (style: CSSStyleDeclaration) => (style.visibility === 'hidden' ? '0' : style.opacity);

export function wasOf(el: HTMLElement, box: VisualRect): Was {
  const style = getComputedStyle(el);
  const inherited = inheritedOf(el);
  return { el, box, parent: el.parentElement, scale: inherited.zoom * ownZoom(el), opacity: shownOpacity(style), z: style.zIndex, inherited };
}

/** The outermost element between `el` (itself included) and the body with a z-index of its own. */
export function layerOf(el: HTMLElement): { el: HTMLElement; z: number } | null {
  let found: { el: HTMLElement; z: number } | null = null;
  for (let n: HTMLElement | null = el; n && n !== document.body; n = n.parentElement) {
    const z = Number(getComputedStyle(n).zIndex);
    if (Number.isFinite(z) && getComputedStyle(n).position !== 'static') found = { el: n, z };
  }
  return found;
}

/** How many of a piece's descendants its content's layout is read off, for a cheap comparison. */
const SHARED_MOST = 4000;

/** Where a piece's first descendants stand inside its box, as shares of it, the drawn ones only,
 *  stand-ins and what they hold left out. */
export function layoutShares(el: HTMLElement, box: { left: number; top: number; width: number; height: number }): number[] {
  const out: number[] = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => (isStandIn(n as Element) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walk.nextNode(), seen = 0; n && seen < SHARED_MOST; n = walk.nextNode(), seen++) {
    const r = (n as Element).getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    out.push((r.left - box.left) / box.width, (r.top - box.top) / box.height, r.width / box.width, r.height / box.height);
  }
  return out;
}

/** Whether a piece's content stands otherwise inside it than it stood: another count of drawn
 *  descendants, or one moved or resized by more than a pixel at the piece's size. Raw rects on both
 *  sides, which share one zoom convention. */
export function contentMoved(was: Was, el: HTMLElement): boolean {
  const before = was.shares ?? [];
  const raw = el.getBoundingClientRect();
  const now = layoutShares(el, raw);
  if (now.length !== before.length) return true;
  return now.some((v, i) => Math.abs(v - before[i]!) * (i % 2 === 0 ? raw.width : raw.height) > 1);
}

/** A piece's drawn children, those of a child that draws no box of its own (`display: contents`)
 *  standing in for it. */
export function drawnKids(el: Element): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const kid of el.children) {
    if (!(kid instanceof HTMLElement) || isStandIn(kid)) continue;
    if (getComputedStyle(kid).display === 'contents') out.push(...drawnKids(kid));
    else if (drawn(visualRect(kid))) out.push(kid);
  }
  return out;
}

/** Takes every mark in `root`'s subtree off, itself included. */
function unmark(root: HTMLElement): void {
  for (const el of [root, ...root.querySelectorAll(OWN_MARKED)]) for (const attr of OWN_ATTRS) el.removeAttribute(attr);
}

/** A copy of `el` as it shows now, inert and unmarked, its scrollers where they stood: a canvas with
 *  the pixels it shows (`copyCanvas`), a video as the frame it shows (its poster while it has none),
 *  neither playing. */
export function snapshot(el: HTMLElement): HTMLElement {
  let copy = el.cloneNode(true) as HTMLElement;
  const lived = [el, ...el.querySelectorAll<HTMLElement>('*')];
  const copied = [copy, ...copy.querySelectorAll<HTMLElement>('*')];
  const scrolls: Scrolled[] = [];
  const media: [HTMLCanvasElement | HTMLVideoElement, HTMLElement][] = [];
  unmark(copy);
  copied.forEach((twin, i) => {
    const live = lived[i]!;
    if (live.scrollTop || live.scrollLeft) scrolls.push([twin, live.scrollLeft, live.scrollTop]);
    if (live instanceof HTMLCanvasElement || live instanceof HTMLVideoElement) media.push([live, twin]);
  });
  for (const [live, twin] of media) {
    if (live instanceof HTMLCanvasElement) { copyCanvas(twin as HTMLCanvasElement, live); continue; }
    const video = twin as HTMLVideoElement;
    video.removeAttribute('autoplay');
    video.preload = 'none';
    for (const source of video.querySelectorAll('source')) source.remove();
    // HAVE_CURRENT_DATA: the frame it shows can be drawn.
    if (live.readyState < 2 || !live.videoWidth) continue;
    const frame = document.createElement('canvas');
    for (const { name, value } of [...video.attributes]) if (!['src', 'poster', 'preload', 'width', 'height'].includes(name)) frame.setAttribute(name, value);
    if (!paint(frame, live, live.videoWidth, live.videoHeight)) continue;
    if (video === copy) copy = frame;
    else video.replaceWith(frame);
  }
  if (scrolls.length) scrolledIn.set(copy, scrolls);
  return copy;
}

/** A scroller in a copy, with where its original stood scrolled to. */
type Scrolled = [HTMLElement, number, number];
/** The scrollers in each copy, scrolled once the copy stands on the page: a clone starts unscrolled. */
const scrolledIn = new WeakMap<HTMLElement, Scrolled[]>();

/** Draws a canvas's pixels into its copy at one px per CSS px of the box it stands in, since the copy
 *  is drawn on the measure's frame and a full device-resolution read there costs that frame. A WebGL
 *  canvas stays a blank copy: what `drawImage` reads of it outside the frame it drew is unreliable. */
function copyCanvas(twin: HTMLCanvasElement, live: HTMLCanvasElement): void {
  // A canvas holding a WebGL context answers null, and the call creates nothing on it.
  if (!live.getContext('2d')) return;
  const w = live.offsetWidth, h = live.offsetHeight;
  if (!w || !h) return;
  twin.style.width = `${w}px`;
  twin.style.height = `${h}px`;
  paint(twin, live, Math.min(live.width, Math.ceil(w)), Math.min(live.height, Math.ceil(h)));
}

/** Draws `source` into `canvas` at `w` by `h` device px; false where it could not (a tainted or
 *  undrawable source, or no 2D context). */
function paint(canvas: HTMLCanvasElement, source: CanvasImageSource, w: number, h: number): boolean {
  if (!w || !h) return false;
  canvas.width = w;
  canvas.height = h;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(source, 0, 0, w, h);
    return true;
  } catch {
    return false;
  }
}

/** Copies of a piece's drawn children as they stand (`snapshot`). */
export function contentOf(piece: HTMLElement): Was[] {
  return drawnKids(piece).map((kid) => ({ ...wasOf(kid, visualRect(kid)), el: snapshot(kid) }));
}

/**
 * A copy of content still on the page that is no longer shown (cut off by its scroller, or renamed
 * for what it shows now), to fade out where it stood: standing outside the clip that hides it, so
 * that clip does not cut the copy too. Its parent is null where there is nowhere to stand it.
 */
export function copyOf(was: Was): { was: Was; parent: HTMLElement | null } {
  const copy = snapshot(was.el);
  const around = was.clip?.isConnected ? was.clip.parentElement : was.el.parentElement;
  return { was: { ...was, el: copy, parent: around }, parent: around };
}

/**
 * Stands a piece the re-arrangement removed back on `box`, inert and unmarked: in its old parent where
 * that stayed, so it keeps its zoom, type and stacking, or else in a layer of its own carrying what it
 * inherited. Returns what to remove once it has faded.
 */
export function standIn(was: Was, box: VisualRect): HTMLElement {
  const el = was.el;
  unmark(el);
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('inert', '');
  el.setAttribute(MORPH_STAND_IN_ATTR, '');
  let host = was.parent?.isConnected ? was.parent : null;
  let removable: HTMLElement = el;
  if (!host) {
    const layer = document.createElement('div');
    layer.setAttribute('aria-hidden', 'true');
    layer.style.cssText = `position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;zoom:${was.inherited.zoom};z-index:${was.z}`;
    for (const [name, value] of was.inherited.style) layer.style.setProperty(name, value);
    document.body.appendChild(layer);
    host = layer;
    removable = layer;
  }
  const own = { w: box.width / was.scale, h: box.height / was.scale, left: box.left / was.scale, top: box.top / was.scale };
  Object.assign(el.style, {
    position: 'fixed', left: `${own.left}px`, top: `${own.top}px`, right: 'auto', bottom: 'auto',
    margin: '0px', width: `${own.w}px`, height: `${own.h}px`, boxSizing: 'border-box', pointerEvents: 'none',
  });
  host.appendChild(el);
  restand(el, box, was.scale);
  for (const [scroller, left, top] of scrolledIn.get(el) ?? []) { scroller.scrollLeft = left; scroller.scrollTop = top; }
  return removable;
}

/** Stands a stand-in placed `position: fixed` on `box`: whatever its containing block, its zoom and the
 *  transform a running morph draws it under, one reading gives the screen px per px of its own on each
 *  axis. `scale` is the guess where it draws nothing. */
function restand(el: HTMLElement, box: VisualRect, scale = 1): void {
  Object.assign(el.style, restandStyle(el, box, scale));
}

/** The inline place `restand` writes, read without writing, so many stand-ins can be read before any moves. */
export function restandStyle(el: HTMLElement, box: VisualRect, scale = 1): Pick<CSSStyleDeclaration, 'left' | 'top' | 'width' | 'height'> {
  const px = (v: string) => parseFloat(v) || 0;
  const own = { left: px(el.style.left), top: px(el.style.top), w: px(el.style.width), h: px(el.style.height) };
  const at = visualRect(el);
  const kx = at.width > 0 && own.w > 0 ? at.width / own.w : scale;
  const ky = at.height > 0 && own.h > 0 ? at.height / own.h : scale;
  return {
    left: `${own.left + (box.left - at.left) / kx}px`, top: `${own.top + (box.top - at.top) / ky}px`,
    width: `${box.width / kx}px`, height: `${box.height / ky}px`,
  };
}
