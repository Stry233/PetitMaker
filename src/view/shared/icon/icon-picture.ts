/*
 * The decoded pictures icons draw from, for the renderers and samplers that read pixels. An icon drawn
 * whole loads its own picture; a packed one is cut from its atlas into a canvas the size of its frame,
 * so nothing that scales or mipmaps it reaches a neighbour. An atlas decodes when an icon in it is first
 * asked for, one atlas at a time, and is let go once the frames asked for until then are cut: only the
 * cuts stay, as much memory as the icons' own pictures would take.
 */
import type { IconArt, IconFrame } from '../../../assets/icon-urls';
import { holdFailedImage } from '../../../platform/async/art-retry';
import { loadImage } from '../../../platform/async/load-image';

export type IconPicture = HTMLImageElement | HTMLCanvasElement;

/** Each packed icon's cut: the canvas it lands on, 0 by 0 until its atlas has decoded, kept for the
 *  page. An icon drawn whole is not kept: its picture stays in the browser's cache, and each caller
 *  keeps what it makes of it. */
const cuts = new Map<IconArt, HTMLCanvasElement>();
const cutDone = new Set<IconArt>();
const pending = new Map<IconArt, Promise<IconPicture | null>>();
/** The cuts waiting on an atlas's decode, by the atlas's address. */
const decoding = new Map<string, Array<{ art: IconArt; frame: IconFrame; canvas: HTMLCanvasElement; done: (ok: boolean) => void }>>();
/** The cuts of an atlas whose load failed, by its address, made when a retry lands it. */
const late = new Map<string, Array<{ art: IconArt; frame: IconFrame; canvas: HTMLCanvasElement }>>();
const lateListeners = new Set<(arts: readonly IconArt[]) => void>();

/** Told the icons whose cuts a retry has just made, their atlas having failed at first; returns the unsubscribe. */
export function onLateCuts(listener: (arts: readonly IconArt[]) => void): () => void {
  lateListeners.add(listener);
  return () => { lateListeners.delete(listener); };
}

/** A packed icon's cut, once it has been made; undefined for an icon drawn whole. */
export function iconCut(art: IconArt): HTMLCanvasElement | undefined {
  return cutDone.has(art) ? cuts.get(art) : undefined;
}

/** The canvas a packed icon's cut lands on, 0 by 0 until it has, so a texture made on it before then
 *  turns into the icon in place; undefined for an icon drawn whole. Asking starts the cut. */
export function frameCanvas(art: IconArt): HTMLCanvasElement | undefined {
  void loadIconPicture(art);
  return cuts.get(art);
}

/**
 * `art`'s picture once it has decoded, or null where its load failed. A failure is not remembered for
 * an icon drawn whole, so the next ask loads again; a packed icon's cut is asked for once, and where
 * its atlas failed it is made when the art recovery's retry lands the atlas (`onLateCuts`).
 */
export function loadIconPicture(art: IconArt): Promise<IconPicture | null> {
  const cut = iconCut(art);
  if (cut) return Promise.resolve(cut);
  let load = pending.get(art);
  if (load) return load;
  const { frame } = art;
  if (frame) {
    if (cuts.has(art)) return Promise.resolve(null);
    const canvas = document.createElement('canvas');
    canvas.width = 0;
    canvas.height = 0;
    cuts.set(art, canvas);
    load = cutFrame(art, frame, canvas).then((ok) => {
      if (ok) cutDone.add(art);
      return ok ? canvas : null;
    });
  } else {
    load = loadImage(art.url, { crossOrigin: 'anonymous' }).catch(() => null);
  }
  const settled = load.then((picture) => { pending.delete(art); return picture; });
  pending.set(art, settled);
  return settled;
}

/** A decoded atlas and the release of its pixels. */
interface Atlas { picture: CanvasImageSource; release: () => void }

/** Decodes the atlas at `url`. A data URI decodes to an ImageBitmap where the engine has one, whose
 *  pixels `close` frees at once; elsewhere (Safari before 15) to an image, freed when it is collected.
 *  A file whose load fails is held for the art recovery's retry, which hands it to `landed`. */
function decodeAtlas(url: string, landed: (image: HTMLImageElement) => void): Promise<Atlas> {
  const comma = url.indexOf(',');
  const dataUri = /^data:[^,]*;base64,/.test(url.slice(0, comma + 1));
  if (!dataUri) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      let first = true;
      image.onload = () => {
        if (first) resolve({ picture: image, release: () => {} });
        else landed(image);
        first = false;
      };
      image.onerror = () => {
        if (first) reject(new Error('Atlas failed to load'));
        first = false;
        holdFailedImage(image);
      };
      image.src = url;
    });
  }
  if (typeof createImageBitmap !== 'function') return loadImage(url).then((image) => ({ picture: image, release: () => {} }));
  const text = atob(url.slice(comma + 1));
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  const type = url.slice('data:'.length, url.indexOf(';'));
  return createImageBitmap(new Blob([bytes], { type })).then((bitmap) => ({ picture: bitmap, release: () => bitmap.close() }));
}

/** The decode the next atlas waits for, so a map asking for icons of every atlas holds one decoded at a time. */
let previous: Promise<void> = Promise.resolve();

/** Makes the cuts of a failed atlas that a retry has just landed, and tells who draws them. */
function landLate(url: string, image: HTMLImageElement): void {
  const waiting = late.get(url);
  if (!waiting) return;
  late.delete(url);
  const made: IconArt[] = [];
  for (const { art, frame, canvas } of waiting) if (cutOut(image, frame, canvas)) { cutDone.add(art); made.push(art); }
  for (const listener of lateListeners) listener(made);
}

/** Cuts `art`'s frame out of its atlas; false where the atlas failed, its cut then made if a retry lands it. */
function cutFrame(art: IconArt, frame: IconFrame, canvas: HTMLCanvasElement): Promise<boolean> {
  const url = art.url;
  return new Promise((done) => {
    const batch = decoding.get(url);
    if (batch) { batch.push({ art, frame, canvas, done }); return; }
    const cutsOfSheet = [{ art, frame, canvas, done }];
    decoding.set(url, cutsOfSheet);
    const settle = (sheet: Atlas | null): void => {
      decoding.delete(url);
      if (!sheet) late.set(url, [...(late.get(url) ?? []), ...cutsOfSheet]);
      for (const waiting of cutsOfSheet) waiting.done(sheet ? cutOut(sheet.picture, waiting.frame, waiting.canvas) : false);
      sheet?.release();
    };
    previous = previous.then(() => decodeAtlas(url, (image) => landLate(url, image)).then(settle, () => settle(null)));
  });
}

function cutOut(sheet: CanvasImageSource, { x, y, w, h }: IconFrame, canvas: HTMLCanvasElement): boolean {
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) return false;
  g.drawImage(sheet, x, y, w, h, 0, 0, w, h);
  return true;
}
