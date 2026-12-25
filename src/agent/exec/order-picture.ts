/**
 * The pictures a user gives with an order, made in the page: one they chose, read by the import's own
 * reader, or the view on screen. Either is redrawn at most `ORDER_PICTURE_PX` on its long side as a
 * JPEG data URL, which holds nothing a file carried beside its pixels, and is kept with the page alone.
 */
import { CAPTURE_MATTE } from '../../assets/brand-palette';
import { host } from '../../editor/host/host';
import { IMAGE_ACCEPT } from '../../io/import/kind';
import { readRasterImage } from '../../io/import/raster';
import { loadImage } from '../../platform/async/load-image';
import { ORDER_PICTURE_PX, type OrderPicture } from '../core/types';

/** The picture types the field takes. */
export const ORDER_PICTURE_ACCEPT = IMAGE_ACCEPT;
const TYPES: ReadonlySet<string> = new Set(ORDER_PICTURE_ACCEPT.split(','));

/** The largest file read as a picture: a bound on what is decoded for an order, apart from the import
 *  limit of the files the app writes. */
const ORDER_PICTURE_MAX_BYTES = 32 * 1024 * 1024;

/** That size in MB, for the line that says so. */
export const ORDER_PICTURE_MAX_MB = ORDER_PICTURE_MAX_BYTES / (1024 * 1024);

/** A JPEG at this quality keeps a 1024 px picture near a tenth of its PNG. */
const JPEG_QUALITY = 0.82;

/** Why a chosen file gave no picture: not one of the types taken, larger than the import reads, or not decodable. */
export type OrderPictureFault = 'type' | 'size' | 'unreadable';


/** `source` drawn at most `ORDER_PICTURE_PX` on its long side over the capture matte, since a JPEG holds no transparency. */
function redraw(source: CanvasImageSource, width: number, height: number): string | null {
  const scale = Math.min(1, ORDER_PICTURE_PX / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = CAPTURE_MATTE;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    return url.startsWith('data:image/jpeg') ? url : null;
  } catch {
    return null;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/** The picture in `file`, redrawn for an order, or why it gave none. */
export async function pictureFromFile(file: Blob): Promise<{ picture: OrderPicture } | { fault: OrderPictureFault }> {
  if (!TYPES.has(file.type)) return { fault: 'type' };
  if (file.size > ORDER_PICTURE_MAX_BYTES) return { fault: 'size' };
  let stage: HTMLCanvasElement | undefined;
  try {
    const read = await readRasterImage(file);
    stage = document.createElement('canvas');
    stage.width = read.width;
    stage.height = read.height;
    const ctx = stage.getContext('2d');
    if (!ctx) return { fault: 'unreadable' };
    // The reader's own buffer is drawn as it is: a copy of it would hold a large picture a third time.
    const pixels = new Uint8ClampedArray(read.pixels.buffer as ArrayBuffer, read.pixels.byteOffset, read.pixels.byteLength);
    ctx.putImageData(new ImageData(pixels, read.width, read.height), 0, 0);
    const image = redraw(stage, read.width, read.height);
    return image === null ? { fault: 'unreadable' } : { picture: { from: 'file', image } };
  } catch {
    return { fault: 'unreadable' };
  } finally {
    if (stage) stage.width = stage.height = 0;
  }
}

/** The map as the view on screen frames it, in 2D or 3D, redrawn for an order; null with no view to read. */
export async function pictureOfView(): Promise<OrderPicture | null> {
  try {
    const shot = host.captureView(ORDER_PICTURE_PX);
    if (shot === null || shot === '') return null;
    const source = typeof shot === 'string' ? await loadImage(shot) : shot;
    const image = redraw(source, source.width, source.height);
    return image === null ? null : { from: 'view', image };
  } catch {
    return null;
  }
}
