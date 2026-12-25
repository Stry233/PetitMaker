/**
 * A picture from its painter to a PNG the app hands over, checked first: a canvas the browser lost
 * encodes as a full-size empty file without any error, so every picture is read back through the
 * import's own reader, must not be one colour throughout, and must give back the share code it
 * carries. A picture failing that is painted once more in the smallest tiles, and refused after.
 */
import { canvasSurface, needsBanding, renderBanded, type BandSurface, type BandWindow } from '../large/banded';
import { deviceCanvasLimits, lowerCanvasLimits } from '../large/canvas-limits';
import type { CanvasLimits } from '../layout/sizing';
import { readRasterImage } from '../../import/raster';
import { importFromRaster } from '../../share';

/** Why a produced picture is not handed over: the browser could not read it back, it is one colour
 *  throughout, or the share code it carries does not read back as what it was built from. */
type PictureFault = 'unreadable' | 'blank' | 'code-unread';

/** What share code a picture carries, as the import reads it back. */
type PictureCode = 'map' | 'blueprints' | null;

type PictureReader = (blob: Blob) => Promise<{ pixels: Uint8Array; width: number; height: number }>;

export class PictureFaultError extends Error {
  constructor(readonly fault: PictureFault) {
    super(`The exported picture failed its check: ${fault}.`);
    this.name = 'PictureFaultError';
  }
}

/** Whether every pixel of `rgba` is the same. */
function oneColour(rgba: Uint8Array): boolean {
  if (rgba.byteOffset % 4 === 0) {
    const words = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.byteLength >> 2);
    const first = words[0];
    for (let i = 1; i < words.length; i++) if (words[i] !== first) return false;
    return true;
  }
  for (let i = 4; i < rgba.length; i++) if (rgba[i] !== rgba[i & 3]) return false;
  return true;
}

/** What is wrong with `blob` as a picture carrying `code`, read as an import of it reads it; null
 *  when nothing is. */
export async function pictureFault(blob: Blob, code: PictureCode, read: PictureReader = readRasterImage): Promise<PictureFault | null> {
  let raster: Awaited<ReturnType<PictureReader>>;
  try {
    raster = await read(blob);
  } catch {
    return 'unreadable';
  }
  if (raster.pixels.length === 0 || oneColour(raster.pixels)) return 'blank';
  if (code === null) return null;
  const result = await importFromRaster(raster.pixels, raster.width, raster.height).catch(() => null);
  return result?.ok && result.kind === code ? null : 'code-unread';
}

interface EncodePictureArgs {
  width: number;
  height: number;
  /** This device's canvas ceiling. */
  limits: CanvasLimits;
  /** Paints the composition; `window` is the part a tile shows, absent on one canvas. */
  paint: (ctx: CanvasRenderingContext2D, window?: BandWindow) => void | Promise<void>;
  /** The share code the picture must give back. */
  code: PictureCode;
  signal?: AbortSignal;
  /** How far a tiled picture has come. */
  onProgress?: (fraction: number) => void;
  /** Test seams: the tile surface and the reading of the finished file. */
  surface?: (w: number, h: number) => BandSurface;
  read?: PictureReader;
}

/** One canvas painted and encoded, or null where the browser lost it or encoded nothing. */
async function oneCanvas(args: EncodePictureArgs): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  try {
    canvas.width = args.width;
    canvas.height = args.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    await args.paint(ctx);
    if (ctx.isContextLost?.()) return null;
    // The painted canvas is encoded as it stands; a round trip through ImageData would copy every pixel twice.
    return await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/png'); });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function inTiles(args: EncodePictureArgs, limits: CanvasLimits): Promise<Blob> {
  return renderBanded({
    width: args.width, height: args.height, limits, signal: args.signal, paint: args.paint,
    surface: args.surface ?? canvasSurface, ...(args.onProgress ? { onProgress: args.onProgress } : {}),
  });
}

/** The picture `args.paint` draws as a checked PNG. Throws `PictureFaultError` where neither one
 *  attempt nor a second in the smallest tiles gave a picture that passes `pictureFault`; a failed
 *  attempt lowers this session's canvas ceiling, so the next export starts in small tiles. */
export async function encodePicture(args: EncodePictureArgs): Promise<Blob> {
  const check = async (blob: Blob | null): Promise<PictureFault | null> => (blob ? pictureFault(blob, args.code, args.read) : 'unreadable');
  const first = needsBanding(args, args.limits) ? await inTiles(args, args.limits) : await oneCanvas(args);
  const fault = await check(first);
  if (!fault) return first!;
  console.error(`[export] the picture failed its check (${fault}); painting it again in smaller tiles`);
  lowerCanvasLimits();
  const floor = deviceCanvasLimits();
  const again = await inTiles(args, { maxDim: Math.min(floor.maxDim, args.limits.maxDim), maxArea: Math.min(floor.maxArea, args.limits.maxArea) });
  const still = await check(again);
  if (!still) return again;
  throw new PictureFaultError(still);
}
