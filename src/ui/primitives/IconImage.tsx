/*
 * An icon drawn into a box `width` by `height` CSS px, fitted as `fit` says and centred: a whole
 * picture as an image, a packed icon's frame as a CSS sprite of its atlas. The sprite paints only the
 * part of the box the frame covers, so no neighbour in the atlas shows beside it. `style` dresses the
 * box (its place, its turn, a plate behind a transparent print).
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { IconArt, IconFrame } from '../../assets/icon-urls';

interface Props {
  art: IconArt;
  width: number;
  height: number;
  fit?: 'contain' | 'cover';
  /** Told the picture's own size in pixels once known: at once for a frame, on load for a picture. */
  onSize?: (size: { w: number; h: number }) => void;
  /** `lazy` paints a picture, or a frame's atlas, only once its box comes near the viewport. */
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
const sheetVars = new Map<string, { name: string; set: boolean }>();
function sheetVar(url: string): { name: string; set: boolean } {
  let entry = sheetVars.get(url);
  if (!entry) { entry = { name: `--icon-sheet-${sheetVars.size}`, set: false }; sheetVars.set(url, entry); }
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

/** Sets `art`'s atlas on the document root, where it is a frame whose atlas is not set yet. */
function setSheet(art: IconArt): void {
  const sheet = art.frame ? sheetVar(art.url) : null;
  if (!sheet || sheet.set) return;
  sheet.set = true;
  document.documentElement.style.setProperty(sheet.name, `url("${art.url}")`);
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

/** How near the viewport a lazy frame's box comes before its atlas paints, as the browser defers a lazy image. */
const LAZY_MARGIN = '50%';

/** Whether `ref`'s box has come near the viewport, latched; at once where it is not lazy or nothing observes. */
function useNear(ref: RefObject<HTMLElement | null>, lazy: boolean): boolean {
  const [near, setNear] = useState(!lazy);
  useEffect(() => {
    if (near) return undefined;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setNear(true); return undefined; }
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setNear(true); }, { rootMargin: LAZY_MARGIN });
    io.observe(el);
    return () => io.disconnect();
  }, [near, ref]);
  return near;
}

export function IconImage({ art, width, height, fit = 'contain', onSize, loading, decoding, style }: Props) {
  const { frame } = art;
  const told = useRef<IconArt | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const sheet = frame ? sheetVar(art.url) : null;
  // An atlas another sprite already set paints at once: its address is parsed, and a fresh box drawn
  // empty for a frame would show as a blank card to a morph that copies it as it mounts.
  const near = useNear(box, !!frame && loading === 'lazy' && !sheet?.set);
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
  return (
    <span ref={box} aria-hidden="true" data-icon-frame="" style={{ display: 'block', position: 'relative', overflow: 'hidden', width, height, ...style }}>
      <span style={{ ...spriteOf(frame, width, height, fit), ...(near ? { backgroundImage: `var(${sheet.name})` } : {}) }} />
    </span>
  );
}
