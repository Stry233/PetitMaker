import { DEFAULT_LIMITS } from '../share/errors';
import { CANVAS_FLOOR, ceilingFor } from '../export/large/canvas-limits';
import { codeCellAt } from '../export/layout/compose';
import { CANVAS_LIMITS, canvasFitScale } from '../export/layout/sizing';
import { MIN_MODULE_BASE } from '../share/glyph/geometry';
import { pngSize } from '../share/raster/png-chunks';
import { readPngPixels, readPngScaled } from '../share/raster/png-pixels';
import { readBlob } from '../save/admission/read-blob';
import { loadImage } from '../../platform/async/load-image';

/** An image's pixels as straight RGBA, a buffer the caller owns. */
interface RasterRead {
  pixels: Uint8Array;
  width: number;
  height: number;
  /** The browser's colour-managed reading, offered where the file embeds a colour profile and so the
   *  exact samples may be in another colour space than the code was drawn in. */
  asShown?: () => Promise<RasterRead>;
  /** Set when this reader drew the image smaller than the file holds it. */
  scaled?: true;
  /** The reading at the largest size this device reads a picture at, offered where this one was
   *  drawn smaller than that to spare memory: for a code that was found and could not be read. */
  larger?: () => Promise<RasterRead>;
}

/** The scale that fits `width` by `height` under the pixel limit and this device's canvas ceiling; 1 when it already fits. */
function fitScale(width: number, height: number): number {
  const device = ceilingFor(width, height);
  const area = Math.min(DEFAULT_LIMITS.maxRasterPixels ?? Infinity, device.maxArea);
  return Math.min(1, Math.sqrt(area / (width * height)), device.maxDim / Math.max(width, height));
}

/** The base cell, in px, a picture past the pixel limit keeps where it is read smaller than the
 *  limit allows: twice the smallest any export draws its code on. */
const SPARED_CELL = 2 * MIN_MODULE_BASE;

/** The scale a picture is first read at. One that fits is read whole. One past the limit is read no
 *  larger than its code needs: a code's cells grow with its picture's width, 96 px on a picture
 *  13,000 px wide where a standard export draws 12, so such a picture is read at the size that leaves
 *  them `SPARED_CELL`, never under the floor every device holds nor over `fitScale`. Three copies of a
 *  picture stand in memory while it is read, 800 MB at the pixel limit. */
function spareScale(width: number, height: number): number {
  const fit = fitScale(width, height);
  const cell = fit < 1 ? codeCellAt(width) : null;
  if (cell === null) return fit;
  return Math.min(fit, Math.max(canvasFitScale(width, height, CANVAS_FLOOR), SPARED_CELL / cell));
}

/** Reads a PNG that fits at native size from its bytes, exactly as stored and the same on every
 *  device; anything else, a PNG this reader refuses included, goes through the browser's decoder at
 *  native resolution, or smaller when the image is larger than the browser can hold, which the share
 *  code is built to survive. */
export async function readRasterImage(file: Blob): Promise<RasterRead> {
  const named = await pngSize(file);
  if (named && fitScale(named.width, named.height) >= 1) {
    const own = await readBlob(file, 'bytes').then((bytes) => readPngPixels(new Uint8Array(bytes), DEFAULT_LIMITS.maxRasterPixels ?? Infinity)).catch(() => null);
    if (own) {
      const read: RasterRead = { pixels: own.pixels, width: own.width, height: own.height };
      if (own.profiled) read.asShown = () => readThroughBrowser(file, named, fitScale);
      return read;
    }
  }
  return named ? readSmaller(file, named, spareScale) : readThroughBrowser(file, null, spareScale);
}

/**
 * A PNG that is not read whole, read at `scaleOf`'s size. Where its code's cells stay `SPARED_CELL` px
 * the mean of its pixels reads the code as surely as a finer filter does, and the file is read from
 * its rows, its pixels never whole in memory: the browser's decoder holds every one of them, 725 MB
 * of a 180-megapixel picture, before it draws them smaller. A picture with smaller cells, one past
 * any canvas a browser draws, and one the row reader refuses go through the browser.
 */
async function readSmaller(file: Blob, named: { width: number; height: number }, scaleOf: typeof fitScale): Promise<RasterRead> {
  const scale = scaleOf(named.width, named.height);
  const cell = codeCellAt(named.width);
  if (scale < 1 && cell !== null && cell * scale >= SPARED_CELL && named.width * named.height <= CANVAS_LIMITS.maxArea) {
    const width = Math.max(1, Math.floor(named.width * scale)), height = Math.max(1, Math.floor(named.height * scale));
    const own = await readBlob(file, 'bytes').then((bytes) => readPngScaled(new Uint8Array(bytes), CANVAS_LIMITS.maxArea, width, height)).catch(() => null);
    if (own) {
      const read: RasterRead = { pixels: own.pixels, width, height, scaled: true };
      if (own.profiled) read.asShown = () => readThroughBrowser(file, named, scaleOf);
      if (scale < fitScale(named.width, named.height)) read.larger = () => readSmaller(file, named, fitScale);
      return read;
    }
  }
  return readThroughBrowser(file, named, scaleOf);
}

/** The browser's decoding through a 2D canvas, which colour-manages what it reads. */
async function readThroughBrowser(file: Blob, named: { width: number; height: number } | null, scaleOf: typeof fitScale): Promise<RasterRead> {
  // A PNG names its size in the header, so an oversized one can be decoded straight to the smaller
  // bitmap without ever holding the full-size pixels; any other file leaves the size to the decoder.
  let resize: ImageBitmapOptions | undefined;
  if (named) {
    const scale = scaleOf(named.width, named.height);
    if (scale < 1) resize = { resizeWidth: Math.max(1, Math.floor(named.width * scale)), resizeHeight: Math.max(1, Math.floor(named.height * scale)), resizeQuality: 'high' };
  }
  let source: ImageBitmap | HTMLImageElement;
  let release: () => void;
  try {
    source = resize ? await createImageBitmap(file, resize) : await createImageBitmap(file);
    const bitmap = source;
    release = () => bitmap.close?.();
  } catch {
    const url = URL.createObjectURL(file);
    const image = await loadImage(url).catch((error: unknown) => { URL.revokeObjectURL(url); throw error; });
    source = image;
    release = () => { image.src = ''; URL.revokeObjectURL(url); };
  }
  const sourceW = 'naturalWidth' in source ? source.naturalWidth : source.width;
  const sourceH = 'naturalHeight' in source ? source.naturalHeight : source.height;
  // A decoder that ignored the resize, or a format without a readable header, is scaled onto the canvas instead.
  const scale = scaleOf(sourceW, sourceH);
  const width = Math.max(1, Math.floor(sourceW * scale)), height = Math.max(1, Math.floor(sourceH * scale));
  // The file's own size where its header names it: a bitmap decoded smaller is already at the read's scale.
  const whole = named ?? { width: sourceW, height: sourceH };
  const spared = scaleOf(whole.width, whole.height) < fitScale(whole.width, whole.height);
  let canvas: HTMLCanvasElement | undefined;
  try {
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(source, 0, 0, width, height);
    release();
    release = () => {};
    const { data } = ctx.getImageData(0, 0, width, height);
    const pixels = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return {
      pixels, width, height,
      ...(width < sourceW || resize ? { scaled: true as const } : {}),
      ...(spared ? { larger: () => (named ? readSmaller(file, named, fitScale) : readThroughBrowser(file, null, fitScale)) } : {}),
    };
  } finally {
    release();
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}
