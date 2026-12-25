/** A PNG writer for any colour type, bit depth and interlace, written apart from the reader it
 *  tests: each scanline takes the filter its row number picks, so every filter is exercised. */
import { concatBytes } from '../../../../core/base/bytes';
import { CompressionMethod, deflate } from '../../../../io/share/codec/zlib';
import { buildChunk, PNG_SIGNATURE } from '../../../../io/share/raster/png-chunks';

export interface PngSpec {
  width: number;
  height: number;
  colourType: 0 | 2 | 3 | 4 | 6;
  depth: number;
  interlace: boolean;
  /** Pixel (x, y)'s samples at full precision, a palette index for colour type 3. */
  samples: (x: number, y: number) => number[];
  palette?: number[][];
  /** tRNS: one alpha per palette entry for colour type 3. */
  alphas?: number[];
  /** tRNS: the transparent grey or RGB sample for colour types 0 and 2. */
  transparent?: number[];
  /** Colour chunks to add before the image data, with plausible contents. */
  colourChunks?: ('gAMA' | 'cHRM' | 'sRGB' | 'iCCP')[];
}

const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

function u32(...values: number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const dv = new DataView(out.buffer);
  values.forEach((v, i) => dv.setUint32(i * 4, v, false));
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** One scanline of `xs` pixels packed at the spec's depth. */
function packLine(spec: PngSpec, y: number, xs: number[]): Uint8Array {
  const bits: number[] = [];
  for (const x of xs) for (const s of spec.samples(x, y)) bits.push(s);
  if (spec.depth === 16) return new Uint8Array(bits.flatMap((v) => [v >> 8, v & 255]));
  if (spec.depth === 8) return new Uint8Array(bits);
  const out = new Uint8Array(Math.ceil((bits.length * spec.depth) / 8));
  bits.forEach((v, i) => { const bit = i * spec.depth; out[bit >> 3]! |= v << (8 - spec.depth - (bit & 7)); });
  return out;
}

function filterLine(type: number, line: Uint8Array, prev: Uint8Array, bpp: number): Uint8Array {
  const out = new Uint8Array(line.length + 1);
  out[0] = type;
  for (let i = 0; i < line.length; i++) {
    const a = i >= bpp ? line[i - bpp]! : 0, b = prev[i]!, c = i >= bpp ? prev[i - bpp]! : 0;
    const predictor = [0, a, b, (a + b) >> 1, paeth(a, b, c)][type]!;
    out[i + 1] = (line[i]! - predictor) & 255;
  }
  return out;
}

export async function buildPng(spec: PngSpec): Promise<Uint8Array<ArrayBuffer>> {
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[spec.colourType];
  const bpp = Math.max(1, (channels * spec.depth) >> 3);
  const passes = spec.interlace ? ADAM7 : [[0, 0, 1, 1]];
  const lines: Uint8Array[] = [];
  for (const [x0, y0, dx, dy] of passes as [number, number, number, number][]) {
    const xs: number[] = [];
    for (let x = x0; x < spec.width; x += dx) xs.push(x);
    if (!xs.length) continue;
    let prev: Uint8Array | null = null;
    for (let y = y0; y < spec.height; y += dy) {
      const line = packLine(spec, y, xs);
      lines.push(filterLine(lines.length % 5, line, prev ?? new Uint8Array(line.length), bpp));
      prev = line;
    }
  }
  const ihdr = new Uint8Array(13);
  ihdr.set(u32(spec.width, spec.height));
  ihdr.set([spec.depth, spec.colourType, 0, 0, spec.interlace ? 1 : 0], 8);
  const chunks = [new Uint8Array(PNG_SIGNATURE), buildChunk('IHDR', ihdr)];
  for (const type of spec.colourChunks ?? []) {
    const data = {
      gAMA: u32(45455),
      cHRM: u32(31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000),
      sRGB: new Uint8Array([0]),
      iCCP: new Uint8Array([...'Display P3'].map((c) => c.charCodeAt(0)).concat([0, 0], [120, 156, 3, 0, 0, 0, 0, 1])),
    }[type];
    chunks.push(buildChunk(type, data));
  }
  if (spec.palette) chunks.push(buildChunk('PLTE', new Uint8Array(spec.palette.flat())));
  if (spec.alphas) chunks.push(buildChunk('tRNS', new Uint8Array(spec.alphas)));
  if (spec.transparent) chunks.push(buildChunk('tRNS', new Uint8Array(spec.transparent.flatMap((v) => [v >> 8, v & 255]))));
  const idat = await deflate(concatBytes(lines), CompressionMethod.Deflate);
  // Split the image data over two chunks, as large files do.
  const half = idat.length >> 1;
  chunks.push(buildChunk('IDAT', idat.subarray(0, half)), buildChunk('IDAT', idat.subarray(half)), buildChunk('IEND', new Uint8Array(0)));
  return concatBytes(chunks);
}
