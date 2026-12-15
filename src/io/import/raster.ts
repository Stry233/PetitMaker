import { DEFAULT_LIMITS } from '../share/errors';
import { layoutWithinDevice } from '../export/canvas-limits';
import { pngSize } from '../share/raster/png-chunks';
import { loadImage } from '../../platform/async/load-image';

/** Dimensions that fit the pixel limit and this device's canvas ceiling. */
function fittedSize(width: number, height: number, maxSide: number): { width: number; height: number } {
  return layoutWithinDevice((device) => {
    const area = Math.min(DEFAULT_LIMITS.maxRasterPixels ?? Infinity, device.maxArea);
    const scale = Math.min(1, Math.sqrt(area / (width * height)), Math.min(device.maxDim, maxSide) / Math.max(width, height));
    return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
  });
}

/** Decodes at native resolution, or smaller when the image is larger than the browser can hold; the
 *  share code is built to survive the resize, and the returned pixel buffer belongs to the caller. */
export async function readRasterImage(file: Blob, maxSide = Infinity): Promise<{ pixels: Uint8Array; width: number; height: number }> {
  // A PNG names its size in the header, so an oversized one can be decoded straight to the smaller
  // bitmap without ever holding the full-size pixels; any other file leaves the size to the decoder.
  let resize: ImageBitmapOptions | undefined;
  const named = await pngSize(file);
  if (named) {
    const { width, height } = fittedSize(named.width, named.height, maxSide);
    if (width !== named.width || height !== named.height) resize = { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' };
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
  const { width, height } = fittedSize(sourceW, sourceH, maxSide);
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
    return { pixels: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height };
  } finally {
    release();
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}
