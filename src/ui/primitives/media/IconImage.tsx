/*
 * An icon drawn into a box `width` by `height` CSS px, fitted as `fit` says and centred: a whole
 * picture as an image, a packed icon's frame as a CSS sprite of its atlas. The sprite paints only the
 * part of the box the frame covers, so no neighbour in the atlas shows beside it. `style` dresses the
 * box (its place, its turn, a plate behind a transparent print). Until a frame's atlas has arrived, a
 * plain block in a trace of the surface's ink (`color`) stands where the frame will draw, and the frame
 * fades in over it as the atlas arrives.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type RefObject } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import type { IconArt, IconFrame } from '../../../assets/icon-urls';
import { holdFailedImage } from '../../../platform/async/art-retry';
import { ICON_WAIT_INK } from '../../design/tokens';
import { cssMotion } from '../../design/motion';

interface Props {
  art: IconArt;
  width: number;
  height: number;
  fit?: 'contain' | 'cover';
  /** Told the picture's own size in pixels once known: at once for a frame, on load for a picture. */
  onSize?: (size: { w: number; h: number }) => void;
  /** `lazy` paints a picture once its box comes near the viewport, a frame's atlas once it comes near its scroller's view. */
  loading?: 'lazy' | 'eager';
  decoding?: 'async' | 'auto';
  style?: CSSProperties;
}

/** Where a frame's drawn rectangle meets the box, and the atlas laid under it, in CSS px. */
function spriteOf(frame: IconFrame, width: number, height: number, fit: 'contain' | 'cover'): CSSProperties {
  const scale = (fit === 'cover' ? Math.max : Math.min)(width / frame.w, height / frame.h);
  const dw = frame.w * scale, dh = frame.h * scale;
  const ox = (width - dw) / 2, oy = (height - dh) / 2;
  const left = Math.max(0, ox), top = Math.max(0, oy);
  return {
    position: 'absolute', left, top, width: Math.min(width, dw), height: Math.min(height, dh),
    backgroundRepeat: 'no-repeat',
    backgroundSize: `${frame.sheetW * scale}px ${frame.sheetH * scale}px`,
    backgroundPosition: `${ox - left - frame.x * scale}px ${oy - top - frame.y * scale}px`,
  };
}

/** Each atlas's custom property on the document root, named on first use and set before the first
 *  sprite of it paints, then kept for the page: every sprite names the one value, so an atlas's
 *  address, a data URI of some hundred kilobytes, is held and parsed once rather than per sprite. */
const sheetVars = new Map<string, { name: string; set: boolean; painted: boolean }>();
function sheetVar(url: string): { name: string; set: boolean; painted: boolean } {
  let entry = sheetVars.get(url);
  if (!entry) { entry = { name: `--icon-sheet-${sheetVars.size}`, set: false, painted: false }; sheetVars.set(url, entry); }
  return entry;
}

/** The size of each whole picture once it has loaded, by address, kept for the page. */
const loadedSizes = new Map<string, { w: number; h: number }>();

/** The picture's own size in pixels where it is known before it draws: a frame's at once, a whole
 *  picture's once any box has loaded it. A box mounting later takes it, so its first frame draws the
 *  picture, as a morph copying the box as it mounts shows it. */
export function knownIconSize(art: IconArt): { w: number; h: number } | undefined {
  return art.frame ? { w: art.frame.w, h: art.frame.h } : loadedSizes.get(art.url);
}

/** Each atlas's arrival, by address, kept for the page: `arrived` once its picture has loaded, and
 *  who to tell when it does. A failed load stays waiting and is asked again by the next sprite set or
 *  the art recovery's retry. */
const sheetLoads = new Map<string, { asked: boolean; arrived: boolean; tell: Set<() => void> }>();
function sheetLoad(url: string): { asked: boolean; arrived: boolean; tell: Set<() => void> } {
  let load = sheetLoads.get(url);
  if (!load) { load = { asked: false, arrived: false, tell: new Set() }; sheetLoads.set(url, load); }
  return load;
}

/** Loads the atlas at `url` once, to learn when it has arrived; the sprites' background shares the load. */
function askSheet(url: string): void {
  const load = sheetLoad(url);
  if (load.asked || load.arrived) return;
  load.asked = true;
  const arrive = (): void => {
    if (load.arrived) return;
    load.arrived = true;
    paintSheet(url);
    for (const tell of load.tell) tell();
  };
  if (typeof Image === 'undefined') { arrive(); return; }
  const img = new Image();
  img.decoding = 'async';
  img.onload = arrive;
  img.onerror = () => { load.asked = false; holdFailedImage(img); };
  img.src = url;
  // A picture already in memory has loaded before its load event: its sprites draw at once, unfaded.
  if (img.complete && img.naturalWidth > 0) arrive();
}

/** Whether the atlas at `url` has arrived; true where there is no atlas to wait for. */
function useSheetArrived(url: string | null): boolean {
  const subscribe = useCallback((tell: () => void) => {
    if (!url) return () => {};
    const { tell: told } = sheetLoad(url);
    told.add(tell);
    return () => { told.delete(tell); };
  }, [url]);
  const arrived = (): boolean => (url ? sheetLoad(url).arrived : true);
  return useSyncExternalStore(subscribe, arrived, arrived);
}

/** Sets the atlas at `url` on the document root once a sprite has asked for it and it has arrived, so
 *  the sprites' background reads a loaded picture: a background whose load failed is not asked again. */
function paintSheet(url: string): void {
  const sheet = sheetVars.get(url);
  if (!sheet?.set || !sheetLoad(url).arrived || sheet.painted) return;
  sheet.painted = true;
  document.documentElement.style.setProperty(sheet.name, `url("${url}")`);
}

/** Asks for `art`'s atlas on the document root, where it is a frame. */
function setSheet(art: IconArt): void {
  const sheet = art.frame ? sheetVar(art.url) : null;
  if (!sheet) return;
  sheet.set = true;
  askSheet(art.url);
  paintSheet(art.url);
}

/** Loads ahead each whole picture not loaded yet, once per address. */
const preloads = new Map<string, Promise<void>>();

/** Readies `arts` before any box draws them, so a box mounting later draws its picture from its
 *  first frame (`knownIconSize`): a frame's atlas is set on the root at once, a whole picture loaded
 *  and its size kept. Settles once every picture has loaded or failed. */
export function preloadIcons(arts: readonly IconArt[]): Promise<void> {
  const waits: Promise<void>[] = [];
  for (const art of arts) {
    if (art.frame) { setSheet(art); continue; }
    if (loadedSizes.has(art.url) || typeof Image === 'undefined') continue;
    let wait = preloads.get(art.url);
    if (!wait) {
      const img = new Image();
      wait = new Promise<void>((done) => {
        img.onload = () => { loadedSizes.set(art.url, { w: img.naturalWidth, h: img.naturalHeight }); done(); };
        img.onerror = () => { preloads.delete(art.url); done(); };
      });
      img.decoding = 'async';
      img.src = art.url;
      preloads.set(art.url, wait);
    }
    waits.push(wait);
  }
  return Promise.all(waits).then(() => undefined);
}

/** How near a lazy frame's box comes before its atlas paints: within a scroller, one scroller's length
 *  ahead on each side, so a shelf scrolled towards an atlas fetches it before its cards arrive. */
const LAZY_MARGIN = '100%';

/** The nearest ancestor of `el` that scrolls, whose box clips it; null where only the page does. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at && at !== document.body; at = at.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(at);
    if (/auto|scroll/.test(overflowX) || /auto|scroll/.test(overflowY)) return at;
  }
  return null;
}

/** Whether `ref`'s box has come near its scroller's view (or the viewport's), latched; at once where it
 *  is not lazy or nothing observes. A scroller clips what it holds, so the margin is the scroller's:
 *  a margin on the viewport never reaches a card scrolled out of its row. */
function useNear(ref: RefObject<HTMLElement | null>, lazy: boolean): boolean {
  const [near, setNear] = useState(!lazy);
  useEffect(() => {
    if (near) return undefined;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setNear(true); return undefined; }
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setNear(true); },
      { root: scrollerOf(el), rootMargin: LAZY_MARGIN });
    io.observe(el);
    return () => io.disconnect();
  }, [near, ref]);
  return near;
}

/** The waiting block's corner radius, as a share of its shorter side. */
const WAIT_ROUND = 1 / 6;

/** How the frame and its waiting block change over when the atlas arrives: a fade where the block was
 *  painted, at once where the atlas came before the box's first frame (one in the HTTP cache) or
 *  motion is reduced. */
function useArrival(arrived: boolean): string {
  const reduced = useReducedMotionConfig() === true;
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (arrived || waited || typeof requestAnimationFrame === 'undefined') return undefined;
    const frame = requestAnimationFrame(() => setWaited(true));
    return () => cancelAnimationFrame(frame);
  }, [arrived, waited]);
  return waited ? cssMotion('icon.arrive', ['opacity'], reduced) : 'none';
}

export function IconImage({ art, width, height, fit = 'contain', onSize, loading, decoding, style }: Props) {
  const { frame } = art;
  const told = useRef<IconArt | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const sheet = frame ? sheetVar(art.url) : null;
  // An atlas another sprite already set paints at once: its address is parsed, and a fresh box drawn
  // empty for a frame would show as a blank card to a morph that copies it as it mounts.
  const near = useNear(box, !!frame && loading === 'lazy' && !sheet?.set);
  const arrived = useSheetArrived(sheet ? art.url : null);
  const arrival = useArrival(arrived);
  useLayoutEffect(() => {
    if (near) setSheet(art);
  }, [art, near]);
  useEffect(() => {
    if (!frame || told.current === art) return;
    told.current = art;
    onSize?.({ w: frame.w, h: frame.h });
  }, [art, frame, onSize]);
  if (!frame || !sheet) {
    return (
      <img
        src={art.url} alt="" draggable={false} loading={loading} decoding={decoding}
        onLoad={(e) => {
          const size = { w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight };
          loadedSizes.set(art.url, size);
          onSize?.(size);
        }}
        style={{ width, height, objectFit: fit, ...style }}
      />
    );
  }
  const sprite = spriteOf(frame, width, height, fit);
  const { position, left, top, width: drawnW, height: drawnH } = sprite;
  const round = Math.min(Number(drawnW), Number(drawnH)) * WAIT_ROUND;
  return (
    <span ref={box} aria-hidden="true" data-icon-frame="" data-icon-arrived={arrived ? '' : undefined}
      style={{ display: 'block', position: 'relative', overflow: 'hidden', width, height, ...style }}>
      <span data-icon-wait="" style={{ position, left, top, width: drawnW, height: drawnH, borderRadius: round,
        backgroundColor: 'currentColor', opacity: arrived ? 0 : ICON_WAIT_INK, transition: arrival }} />
      <span data-icon-sprite="" style={{ ...sprite, opacity: arrived ? 1 : 0, transition: arrival, ...(near ? { backgroundImage: `var(${sheet.name})` } : {}) }} />
    </span>
  );
}
