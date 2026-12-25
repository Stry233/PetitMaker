import { DEFAULT_LIMITS } from '../share/errors';
import { deviceCanvasLimits } from '../export/large/canvas-limits';
import { pngSize } from '../share/raster/png-chunks';
import { readPngPixels } from '../share/raster/png-pixels';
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
}

/** The scale that fits `width` by `height` under the pixel limit and this device's canvas ceiling; 1 when it already fits. */
function fitScale(width: number, height: number): number {
  const device = deviceCanvasLimits();
  const area = Math.min(DEFAULT_LIMITS.maxRasterPixels ?? Infinity, device.maxArea);
  return Math.min(1, Math.sqrt(area / (width * height)), device.maxDim / Math.max(width, height));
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
      if (own.profiled) read.asShown = () => readThroughBrowser(file, named);
      return read;
    }
  }
  return readThroughBrowser(file, named);
}

/** The browser's decoding through a 2D canvas, which colour-manages what it reads. */
async function readThroughBrowser(file: Blob, named: { width: number; height: number } | null): Promise<RasterRead> {
  // A PNG names its size in the header, so an oversized one can be decoded straight to the smaller
  // bitmap without ever holding the full-size pixels; any other file leaves the size to the decoder.
  let resize: ImageBitmapOptions | undefined;
  if (named) {
    const scale = fitScale(named.width, named.height);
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
  const scale = fitScale(sourceW, sourceH);
  const width = Math.max(1, Math.floor(sourceW * scale)), height = Math.max(1, Math.floor(sourceH * scale));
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
    return { pixels, width, height, ...(width < sourceW || resize ? { scaled: true as const } : {}) };
  } finally {
    release();
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}
