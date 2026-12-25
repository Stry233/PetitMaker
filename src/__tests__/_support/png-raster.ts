/**
 * A dependency-free PNG codec for tests and internal scripts: it reads through the app's own PNG
 * reader (`io/share/raster/png-pixels.ts`), writes 8-bit RGBA as the pixels a canvas emits, and opens
 * a share image's bytes through the same raster entry the import takes.
 */
import { concatBytes } from '../../core/base/bytes';
import { DEFAULT_LIMITS, type ShareLimits } from '../../io/share/errors';
import { ImportError } from '../../io/save/admission/import-error';
import { CompressionMethod, deflate } from '../../io/share/codec/zlib';
import { readPngPixels } from '../../io/share/raster/png-pixels';
import { buildChunk, ihdrBytes, PNG_SIGNATURE } from '../../io/share/raster/png-chunks';
import { importFromRaster, type ImportResult } from '../../io/share';

export interface RasterImage { width: number; height: number; data: Uint8Array } // RGBA, length w*h*4

/** Decode a PNG to straight RGBA through the app's own PNG reader, the one the import takes for a
 *  PNG that fits at native size. Throws ImportError for bytes it refuses. */
export async function decodePng(bytes: Uint8Array, limits: ShareLimits = DEFAULT_LIMITS): Promise<RasterImage> {
  const { pixels, width, height } = await readPngPixels(bytes, limits.maxRasterPixels ?? 64 * 1024 * 1024);
  return { width, height, data: pixels };
}

/** Encode straight RGBA to an 8-bit type-6 PNG (filter 0 per scanline; deflate handles the
 *  compression). Lossless: the exact RGBA samples round-trip through decodePng. */
export async function encodePng(img: RasterImage): Promise<Uint8Array> {
  const { width, height, data } = img;
  const stride = width * 4;
  const raw = new Uint8Array(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + stride)] = 0; // filter: None
    raw.set(data.subarray(y * stride, (y + 1) * stride), y * (1 + stride) + 1);
  }
  const idat = await deflate(raw, CompressionMethod.Deflate);
  const parts = [new Uint8Array(PNG_SIGNATURE), buildChunk('IHDR', ihdrBytes(width, height)), buildChunk('IDAT', idat), buildChunk('IEND', new Uint8Array(0))];
  return concatBytes(parts);
}

/** The map a share image's PNG bytes carry, decoded here in place of the browser's decoder. */
export async function importFromBytes(input: ArrayBuffer | Uint8Array, limits: ShareLimits = DEFAULT_LIMITS): Promise<ImportResult> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let img: RasterImage;
  try {
    img = await decodePng(bytes, limits);
  } catch (e) {
    if (e instanceof ImportError) return { ok: false, error: e };
    throw e;
  }
  return importFromRaster(img.data, img.width, img.height);
}
