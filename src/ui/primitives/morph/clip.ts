/** The scrollers and clips around a piece: which cut it off, and the window they leave it. */
import { visualRect } from '../../design/visual-rect';
import { scrollFadeOf } from '../scroll/scroll-fade';
import { outside, tighter, type ClipWindow } from './geometry';

/** What one reading of the page has learnt of its clips: whether each element cuts off what
 *  overflows it, and the nearest ancestor that does around each parent, so each style is read once. */
export interface ClipCache { cuts: Map<Element, boolean>; around: Map<Element, Element | null> }

export const clipCache = (): ClipCache => ({ cuts: new Map(), around: new Map() });

/** Whether an element cuts off what overflows it on either axis. */
export function clips(style: CSSStyleDeclaration): boolean {
  return [style.overflowX, style.overflowY, style.overflow].some((v) => !!v && v.split(' ').some((axis) => axis !== 'visible'));
}

function cutsOverflow(n: Element, cache: ClipCache): boolean {
  let cuts = cache.cuts.get(n);
  if (cuts === undefined) { cuts = clips(getComputedStyle(n)); cache.cuts.set(n, cuts); }
  return cuts;
}

/** What the scrollers and clips around `el` up to `stop` show of it: the box they all leave it, each
 *  edge faded as the one setting that edge fades it (`scroll/scroll-fade.ts`, `at` the fade it wears now or
 *  the one it settles to); null where none stands around it. */
export function windowOf(el: Element, stop: ParentNode | null, at: 'shown' | 'target', cache: ClipCache): ClipWindow | null {
  let win: ClipWindow | null = null;
  for (let n = el.parentElement; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    if (cutsOverflow(n, cache)) {
      const r = visualRect(n);
      // A fade is in the scroller's own px; its drawn width over its own gives screen px per one.
      const k = n.offsetWidth > 0 ? r.width / n.offsetWidth : 1;
      const fade = scrollFadeOf(n, at);
      const x = { lo: r.left, hi: r.right, fadeLo: (fade?.x.start ?? 0) * k, fadeHi: (fade?.x.end ?? 0) * k };
      const y = { lo: r.top, hi: r.bottom, fadeLo: (fade?.y.start ?? 0) * k, fadeHi: (fade?.y.end ?? 0) * k };
      win = win ? { x: tighter(win.x, x), y: tighter(win.y, y) } : { x, y };
    }
    if (n === stop) break;
  }
  return win;
}

/** The nearest ancestor of `el` that cuts off what overflows it. */
export function clipAround(el: Element, cache: ClipCache): Element | null {
  const parent = el.parentElement;
  // The page's own boxes clip nothing a fixed surface holds.
  if (!parent || parent === document.body || parent === document.documentElement) return null;
  const known = cache.around.get(parent);
  if (known !== undefined) return known;
  const found = cutsOverflow(parent, cache) ? parent : clipAround(parent, cache);
  cache.around.set(parent, found);
  return found;
}

/** Whether the scroller or clip around `el` wholly cuts it off; rects are compared raw, as an element
 *  and its clip share one zoom convention. */
export function cutOff(el: Element, cache: ClipCache): boolean {
  const around = clipAround(el, cache);
  return !!around && outside(el.getBoundingClientRect(), around.getBoundingClientRect());
}

/** A stand-in's own px across, as `standIn` sets them; null where it has none to cut. */
export function ownSize(el: HTMLElement): { w: number; h: number } | null {
  const w = parseFloat(el.style.width), h = parseFloat(el.style.height);
  // A piece wearing a mask of its own keeps it.
  return w > 0 && h > 0 && !el.style.maskImage && !el.style.webkitMaskImage ? { w, h } : null;
}
