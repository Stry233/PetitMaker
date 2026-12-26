// A PNG's samples exactly as the file stores them, read without a canvas. Browsers colour-manage a
// PNG on decode (Chromium always converts a file tagged with gAMA and cHRM, Firefox on a profiled
// display), shifting nearly every pixel of a share image by up to nine levels; this reader ignores
// every colour chunk, so the share decoder sees the same pixels on every device.
import { crc32 } from '../../../core/base/crc32';
import { ImportError } from '../../save/admission/import-error';
import { CompressionMethod, inflate, inflateEach } from '../codec/zlib';
import { PNG_SIGNATURE, opensPng } from './png-chunks';

/** Straight (not premultiplied) RGBA, four bytes a pixel, rows top to bottom. */
interface PngPixels {
  pixels: Uint8Array;
  width: number;
  height: number;
  /** The file embeds an ICC or CICP colour profile, so its samples may be in another colour space
   *  than sRGB and the browser's colour-managed reading is the other candidate. */
  profiled: boolean;
}

interface Chunk { type: string; data: Uint8Array }

/** Every chunk through IEND, each CRC checked. */
function readChunks(bytes: Uint8Array): Chunk[] {
  if (!opensPng(bytes)) throw new ImportError('not-an-image', 'Not a PNG.');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: Chunk[] = [];
  let p = PNG_SIGNATURE.length;
  while (p + 8 <= bytes.length) {
    const len = dv.getUint32(p, false);
    const type = String.fromCharCode(bytes[p + 4]!, bytes[p + 5]!, bytes[p + 6]!, bytes[p + 7]!);
    const crcAt = p + 8 + len;
    if (crcAt + 4 > bytes.length) throw new ImportError('corrupt', 'Truncated PNG chunk.');
    if (dv.getUint32(crcAt, false) >>> 0 !== crc32(bytes.subarray(p + 4, crcAt))) throw new ImportError('corrupt', `Bad CRC in ${type} chunk.`);
    chunks.push({ type, data: bytes.subarray(p + 8, crcAt) });
    p = crcAt + 4;
    if (type === 'IEND') return chunks;
  }
  throw new ImportError('corrupt', 'PNG ends before IEND.');
}

/** Channels per pixel and the bit depths the PNG specification allows, by colour type. */
const COLOUR_TYPES: Record<number, { channels: number; depths: readonly number[] }> = {
  0: { channels: 1, depths: [1, 2, 4, 8, 16] },
  2: { channels: 3, depths: [8, 16] },
  3: { channels: 1, depths: [1, 2, 4, 8] },
  4: { channels: 2, depths: [8, 16] },
  6: { channels: 4, depths: [8, 16] },
};

/** Adam7's passes as [x0, y0, dx, dy]; a file that is not interlaced is one pass over every pixel. */
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const;
const PROGRESSIVE = [[0, 0, 1, 1]] as const;

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** A PNG's header and the chunks its pixels are read from. */
interface OpenedPng {
  width: number;
  height: number;
  depth: number;
  colourType: number;
  interlaced: boolean;
  channels: number;
  palette: Uint8Array | undefined;
  trns: Uint8Array | undefined;
  profiled: boolean;
  /** The image data stream, its chunks joined. */
  idat: Uint8Array;
  /** Bits a pixel takes in the file, and the whole bytes a filter reaches back by. */
  pixelBits: number;
  bpp: number;
}

/** Opens `bytes` as a PNG of at most `maxPixels` pixels; throws `ImportError` for bytes that are not
 *  a PNG, a damaged or truncated one, a format outside the specification, or one past `maxPixels`. */
function openPng(bytes: Uint8Array, maxPixels: number): OpenedPng {
  const chunks = readChunks(bytes);
  const ihdr = chunks[0];
  if (ihdr?.type !== 'IHDR' || ihdr.data.length !== 13) throw new ImportError('corrupt', 'PNG does not open with its header.');
  const hv = new DataView(ihdr.data.buffer, ihdr.data.byteOffset, ihdr.data.byteLength);
  const width = hv.getUint32(0, false), height = hv.getUint32(4, false);
  const depth = ihdr.data[8]!, colourType = ihdr.data[9]!, interlace = ihdr.data[12]!;
  const kind = COLOUR_TYPES[colourType];
  if (!kind || !kind.depths.includes(depth) || ihdr.data[10] !== 0 || ihdr.data[11] !== 0 || interlace > 1) {
    throw new ImportError('decode-failed', `Unsupported PNG format (colour type ${colourType}, bit depth ${depth}, interlace ${interlace}).`);
  }
  if (width === 0 || height === 0 || width * height > maxPixels) throw new ImportError('corrupt', 'PNG dimensions out of range.');

  const palette = chunks.find((c) => c.type === 'PLTE')?.data;
  if (colourType === 3 && !palette) throw new ImportError('corrupt', 'Palette PNG without PLTE.');
  const trns = chunks.find((c) => c.type === 'tRNS')?.data;
  const profiled = chunks.some((c) => c.type === 'iCCP' || c.type === 'cICP');

  let idatLength = 0;
  for (const c of chunks) if (c.type === 'IDAT') idatLength += c.data.length;
  if (idatLength === 0) throw new ImportError('corrupt', 'PNG without image data.');
  const idat = new Uint8Array(idatLength);
  { let o = 0; for (const c of chunks) if (c.type === 'IDAT') { idat.set(c.data, o); o += c.data.length; } }
  const pixelBits = kind.channels * depth;
  return {
    width, height, depth, colourType, interlaced: interlace === 1, channels: kind.channels,
    palette, trns, profiled, idat, pixelBits, bpp: Math.max(1, pixelBits >> 3),
  };
}

type PixelWriter = (target: Uint8Array, o: number, line: Uint8Array, col: number) => void;

/** Writes pixel `col` of an unfiltered scanline to `target` at `o` as straight RGBA; 16-bit samples round to 8 bits. */
function pixelWriter({ depth, colourType, channels, palette, trns }: OpenedPng): PixelWriter {
  const sampleMax = (1 << Math.min(depth, 8)) - 1;
  const trnsKey = trns && (colourType === 0 || colourType === 2)
    ? Array.from({ length: trns.length >> 1 }, (_, i) => (trns[2 * i]! << 8) | trns[2 * i + 1]!)
    : null;

  /** Sample `c` of pixel `col` in `line`, at full precision. */
  function sample(line: Uint8Array, col: number, c: number): number {
    if (depth === 8) return line[col * channels + c]!;
    if (depth === 16) { const i = (col * channels + c) * 2; return (line[i]! << 8) | line[i + 1]!; }
    const bit = col * depth;
    return (line[bit >> 3]! >> (8 - depth - (bit & 7))) & sampleMax;
  }

  function to8(v: number): number {
    return depth === 16 ? Math.round(v / 257) : depth < 8 ? Math.round((v * 255) / sampleMax) : v;
  }

  return (target, o, line, col) => {
    if (colourType === 3) {
      const index = sample(line, col, 0);
      if (index * 3 + 2 >= palette!.length) throw new ImportError('corrupt', 'Palette index out of range.');
      target[o] = palette![index * 3]!; target[o + 1] = palette![index * 3 + 1]!; target[o + 2] = palette![index * 3 + 2]!;
      target[o + 3] = trns && index < trns.length ? trns[index]! : 255;
    } else if (colourType === 0 || colourType === 4) {
      const g = sample(line, col, 0);
      target[o] = target[o + 1] = target[o + 2] = to8(g);
      target[o + 3] = colourType === 4 ? to8(sample(line, col, 1)) : trnsKey && g === trnsKey[0] ? 0 : 255;
    } else {
      const r = sample(line, col, 0), g = sample(line, col, 1), b = sample(line, col, 2);
      target[o] = to8(r); target[o + 1] = to8(g); target[o + 2] = to8(b);
      target[o + 3] = colourType === 6 ? to8(sample(line, col, 3)) : trnsKey && r === trnsKey[0] && g === trnsKey[1] && b === trnsKey[2] ? 0 : 255;
    }
  };
}

/** Reads `bytes` as a PNG of at most `maxPixels` pixels: every colour type, bit depth, palette,
 *  tRNS transparency and Adam7 interlacing; 16-bit samples round to 8 bits. Throws `ImportError`
 *  for bytes that are not a PNG, a damaged or truncated one, or one past `maxPixels`. */
export async function readPngPixels(bytes: Uint8Array, maxPixels: number): Promise<PngPixels> {
  const png = openPng(bytes, maxPixels);
  const { width, height, depth, colourType, interlaced, pixelBits, bpp } = png;
  const passes = (interlaced ? ADAM7 : PROGRESSIVE).map(([x0, y0, dx, dy]) => {
    const w = Math.ceil((width - x0) / dx), h = Math.ceil((height - y0) / dy);
    return { x0, y0, dx, dy, w: w > 0 && h > 0 ? w : 0, h: w > 0 && h > 0 ? h : 0, rowBytes: Math.ceil((w * pixelBits) / 8) };
  });
  const rawLength = passes.reduce((sum, p) => sum + p.h * (1 + p.rowBytes), 0);
  // The stream's length is known exactly, so no ratio guard is needed to bound what it inflates to.
  const raw = await inflate(png.idat, CompressionMethod.Deflate, { maxBytes: rawLength, maxRatio: Infinity });
  if (raw.length < rawLength) throw new ImportError('corrupt', 'PNG image data ends early.');

  const out = new Uint8Array(width * height * 4);
  const writePixel = pixelWriter(png);
  let p = 0;
  for (const pass of passes) {
    if (!pass.w) continue;
    let prev = new Uint8Array(pass.rowBytes), cur = new Uint8Array(pass.rowBytes);
    for (let row = 0; row < pass.h; row++) {
      const filter = raw[p++]!;
      cur.set(raw.subarray(p, p + pass.rowBytes));
      p += pass.rowBytes;
      unfilter(filter, cur, prev, bpp);
      const y = pass.y0 + row * pass.dy;
      if (colourType === 6 && depth === 8 && !interlaced) out.set(cur, y * width * 4);
      else for (let col = 0; col < pass.w; col++) {
        const o = (y * width + pass.x0 + col * pass.dx) * 4;
        writePixel(out, o, cur, col);
      }
      [prev, cur] = [cur, prev];
    }
  }
  return { pixels: out, width, height, profiled: png.profiled };
}

/**
 * Reads `bytes` as a PNG of at most `maxPixels` pixels drawn `outWidth` by `outHeight`, no larger
 * than the file: each pixel is the mean of the file's pixels that fall on it. The file is inflated
 * and unfiltered a row at a time, so its pixels never stand whole in memory: a picture of 180
 * megapixels is 725 MB of them. Throws `ImportError` as `readPngPixels` does, and `decode-failed`
 * for an interlaced file, whose rows do not arrive in order, and where the browser cannot
 * decompress a piece at a time.
 */
export async function readPngScaled(bytes: Uint8Array, maxPixels: number, outWidth: number, outHeight: number): Promise<PngPixels> {
  const png = openPng(bytes, maxPixels);
  const { width, height, depth, colourType, bpp } = png;
  if (png.interlaced) throw new ImportError('decode-failed', 'An interlaced PNG is not read a row at a time.');
  if (!(outWidth >= 1 && outWidth <= width && outHeight >= 1 && outHeight <= height)) throw new ImportError('decode-failed', 'A PNG is not read larger than its file.');
  const rowBytes = Math.ceil((width * png.pixelBits) / 8);

  const out = new Uint8Array(outWidth * outHeight * 4);
  /** Where each file column lands in a row of sums, and how many file pixels each output pixel of the row holds so far. */
  const lands = new Uint32Array(width);
  for (let x = 0; x < width; x++) lands[x] = Math.min(outWidth - 1, Math.floor((x * outWidth) / width)) * 4;
  const sums = new Float64Array(outWidth * 4);
  const counts = new Uint32Array(outWidth);
  const writePixel = pixelWriter(png);
  /** The channels a row's bytes hold a pixel in where they are RGB or RGBA bytes already, 0 otherwise. */
  const direct = depth === 8 && !png.trns && (colourType === 2 || colourType === 6) ? png.channels : 0;
  const rgba = direct ? null : new Uint8Array(width * 4);
  let prev = new Uint8Array(rowBytes), cur = new Uint8Array(rowBytes);
  let y = 0, filter = -1, filled = 0, outRow = 0;

  const settle = (row: number): void => {
    const base = row * outWidth * 4;
    for (let ox = 0; ox < outWidth; ox++) {
      const n = counts[ox]!, o = ox * 4;
      if (n) for (let c = 0; c < 4; c++) out[base + o + c] = Math.round(sums[o + c]! / n);
    }
    sums.fill(0);
    counts.fill(0);
  };

  const takeRow = (): void => {
    unfilter(filter, cur, prev, bpp);
    const row = Math.min(outHeight - 1, Math.floor((y * outHeight) / height));
    if (row !== outRow) { settle(outRow); outRow = row; }
    if (direct) {
      for (let x = 0, i = 0; x < width; x++, i += direct) {
        const o = lands[x]!;
        sums[o] = sums[o]! + cur[i]!;
        sums[o + 1] = sums[o + 1]! + cur[i + 1]!;
        sums[o + 2] = sums[o + 2]! + cur[i + 2]!;
        sums[o + 3] = sums[o + 3]! + (direct === 4 ? cur[i + 3]! : 255);
        counts[o >> 2] = counts[o >> 2]! + 1;
      }
    } else {
      for (let x = 0; x < width; x++) writePixel(rgba!, x * 4, cur, x);
      for (let x = 0, i = 0; x < width; x++, i += 4) {
        const o = lands[x]!;
        for (let c = 0; c < 4; c++) sums[o + c] = sums[o + c]! + rgba![i + c]!;
        counts[o >> 2] = counts[o >> 2]! + 1;
      }
    }
    [prev, cur] = [cur, prev];
    y++;
  };

  await inflateEach(png.idat, CompressionMethod.Deflate, height * (1 + rowBytes), (piece) => {
    let p = 0;
    while (p < piece.length && y < height) {
      if (filter < 0) { filter = piece[p++]!; filled = 0; continue; }
      const take = Math.min(rowBytes - filled, piece.length - p);
      cur.set(piece.subarray(p, p + take), filled);
      filled += take;
      p += take;
      if (filled === rowBytes) { takeRow(); filter = -1; }
    }
  });
  if (y < height) throw new ImportError('corrupt', 'PNG image data ends early.');
  settle(outRow);
  return { pixels: out, width: outWidth, height: outHeight, profiled: png.profiled };
}

/** Undoes one scanline's filter in place; `prev` is the line above in the same pass, zero for the first. */
function unfilter(filter: number, cur: Uint8Array, prev: Uint8Array, bpp: number): void {
  const n = cur.length;
  switch (filter) {
    case 0: return;
    case 1: for (let i = bpp; i < n; i++) cur[i] = (cur[i]! + cur[i - bpp]!) & 0xff; return;
    case 2: for (let i = 0; i < n; i++) cur[i] = (cur[i]! + prev[i]!) & 0xff; return;
    case 3:
      for (let i = 0; i < n; i++) cur[i] = (cur[i]! + (((i >= bpp ? cur[i - bpp]! : 0) + prev[i]!) >> 1)) & 0xff;
      return;
    case 4:
      for (let i = 0; i < n; i++) {
        const a = i >= bpp ? cur[i - bpp]! : 0, c = i >= bpp ? prev[i - bpp]! : 0;
        cur[i] = (cur[i]! + paeth(a, prev[i]!, c)) & 0xff;
      }
      return;
    default: throw new ImportError('corrupt', `Unknown PNG filter ${filter}.`);
  }
}
