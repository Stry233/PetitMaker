/** A PNG's pixels are read as the file stores them, in every format the specification allows, and
 *  never through a colour conversion its colour chunks would ask a browser for. */
import { describe, expect, it } from 'vitest';
import { readPngPixels, readPngScaled } from '../../../../io/share/raster/png-pixels';
import { ImportError } from '../../../../io/save/admission/import-error';
import { buildPng, type PngSpec } from './png-writer';

const MAX = 64 * 1024 * 1024;

/** Samples at full precision for pixel (x, y): varied enough that a misplaced pixel or channel shows. */
function samplesAt(spec: Pick<PngSpec, 'colourType' | 'depth'>, x: number, y: number): number[] {
  const max = 2 ** spec.depth - 1;
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[spec.colourType];
  return Array.from({ length: channels }, (_, c) => (x * 7 + y * 13 + c * 29 + ((x * y) >> 1)) % (max + 1));
}

function to8(v: number, depth: number): number {
  return depth === 16 ? Math.round(v / 257) : depth < 8 ? Math.round((v * 255) / (2 ** depth - 1)) : v;
}

const PALETTE = Array.from({ length: 256 }, (_, i) => [(i * 37) & 255, (i * 91 + 7) & 255, (255 - i * 13) & 255]);

/** The RGBA a reader must produce for `spec`, computed straight from the samples. */
function expected(spec: PngSpec): Uint8Array {
  const out = new Uint8Array(spec.width * spec.height * 4);
  for (let y = 0; y < spec.height; y++) {
    for (let x = 0; x < spec.width; x++) {
      const s = spec.samples(x, y), o = (y * spec.width + x) * 4;
      const d = spec.depth;
      let rgba: number[];
      if (spec.colourType === 3) rgba = [...PALETTE[s[0]!]!, spec.alphas?.[s[0]!] ?? 255];
      else if (spec.colourType === 0) rgba = [to8(s[0]!, d), to8(s[0]!, d), to8(s[0]!, d), spec.transparent?.[0] === s[0] ? 0 : 255];
      else if (spec.colourType === 4) rgba = [to8(s[0]!, d), to8(s[0]!, d), to8(s[0]!, d), to8(s[1]!, d)];
      else if (spec.colourType === 2) rgba = [to8(s[0]!, d), to8(s[1]!, d), to8(s[2]!, d), spec.transparent?.every((v, i) => v === s[i]) ? 0 : 255];
      else rgba = s.map((v) => to8(v, d));
      out.set(rgba, o);
    }
  }
  return out;
}

function specOf(colourType: PngSpec['colourType'], depth: number, width = 13, height = 9, interlace = false): PngSpec {
  const spec: PngSpec = { width, height, colourType, depth, interlace, samples: (x, y) => samplesAt({ colourType, depth }, x, y) };
  if (colourType === 3) {
    spec.palette = PALETTE.slice(0, 2 ** depth);
    spec.alphas = Array.from({ length: Math.min(5, 2 ** depth) }, (_, i) => i * 50);
  }
  if (colourType === 0) spec.transparent = [samplesAt(spec, 1, 0)[0]!];
  if (colourType === 2) spec.transparent = samplesAt(spec, 2, 1);
  return spec;
}

const FORMATS: [PngSpec['colourType'], number][] = [
  [0, 1], [0, 2], [0, 4], [0, 8], [0, 16], [2, 8], [2, 16], [3, 1], [3, 2], [3, 4], [3, 8], [4, 8], [4, 16], [6, 8], [6, 16],
];

describe('readPngPixels', () => {
  it.each(FORMATS)('reads colour type %i at %i bits exactly, through every scanline filter', async (colourType, depth) => {
    const spec = specOf(colourType, depth);
    const read = await readPngPixels(await buildPng(spec), MAX);
    expect([read.width, read.height]).toEqual([13, 9]);
    expect(read.pixels).toEqual(expected(spec));
  });

  it.each(FORMATS)('reads colour type %i at %i bits interlaced as the same picture', async (colourType, depth) => {
    for (const [w, h] of [[13, 9], [1, 1], [3, 2], [9, 17]] as const) {
      const spec = specOf(colourType, depth, w, h, true);
      const read = await readPngPixels(await buildPng(spec), MAX);
      expect(read.pixels).toEqual(expected(spec));
    }
  });

  it('ignores gamma, chromaticity and sRGB chunks, and says when the file embeds a profile', async () => {
    const spec = specOf(6, 8);
    const plain = await readPngPixels(await buildPng(spec), MAX);
    const tagged = await readPngPixels(await buildPng({ ...spec, colourChunks: ['gAMA', 'cHRM', 'sRGB'] }), MAX);
    const profiled = await readPngPixels(await buildPng({ ...spec, colourChunks: ['iCCP'] }), MAX);
    expect(tagged.pixels).toEqual(plain.pixels);
    expect(profiled.pixels).toEqual(plain.pixels);
    expect([plain.profiled, tagged.profiled, profiled.profiled]).toEqual([false, false, true]);
  });

  it('refuses bytes that are not a whole PNG within the pixel limit', async () => {
    const good = await buildPng(specOf(2, 8));
    const badCrc = good.slice(); badCrc[40] = badCrc[40]! ^ 1;
    await expect(readPngPixels(new Uint8Array([1, 2, 3]), MAX)).rejects.toBeInstanceOf(ImportError);
    await expect(readPngPixels(badCrc, MAX)).rejects.toBeInstanceOf(ImportError);
    await expect(readPngPixels(good.subarray(0, good.length - 20), MAX)).rejects.toBeInstanceOf(ImportError);
    await expect(readPngPixels(good, 13 * 9 - 1)).rejects.toBeInstanceOf(ImportError);
  });
});

describe('readPngScaled', () => {
  it.each(FORMATS)('reads colour type %i at %i bits at its own size as the whole reading does', async (colourType, depth) => {
    const spec = specOf(colourType, depth);
    const read = await readPngScaled(await buildPng(spec), MAX, 13, 9);
    expect([read.width, read.height]).toEqual([13, 9]);
    expect(read.pixels).toEqual(expected(spec));
  });

  it.each([[6, 8], [2, 8], [3, 8], [0, 16]] as const)('draws colour type %i at %i bits smaller as the mean of the pixels on each of its own', async (colourType, depth) => {
    const spec = specOf(colourType, depth, 12, 8);
    const whole = expected(spec);
    const read = await readPngScaled(await buildPng(spec), MAX, 4, 2);
    const mean = new Uint8Array(4 * 2 * 4);
    for (let oy = 0; oy < 2; oy++) for (let ox = 0; ox < 4; ox++) for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (let y = oy * 4; y < oy * 4 + 4; y++) for (let x = ox * 3; x < ox * 3 + 3; x++) sum += whole[(y * 12 + x) * 4 + c]!;
      mean[(oy * 4 + ox) * 4 + c] = Math.round(sum / 12);
    }
    expect([read.width, read.height]).toEqual([4, 2]);
    expect(read.pixels).toEqual(mean);
  });

  it('reads a file whose data inflates through many pieces as the whole reading does', async () => {
    // Samples that do not compress, so the stream is fed in several slices and rows straddle pieces.
    let seed = 12345;
    const noise = (): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 16 & 255; };
    const spec: PngSpec = { width: 311, height: 257, colourType: 6, depth: 8, interlace: false, samples: () => [noise(), noise(), noise(), noise()] };
    const png = await buildPng(spec);
    expect(png.length).toBeGreaterThan(5 * 16 * 1024);
    const whole = await readPngPixels(png, MAX);
    expect((await readPngScaled(png, MAX, 311, 257)).pixels).toEqual(whole.pixels);
  });

  it('fills every pixel where the sizes do not divide', async () => {
    const spec: PngSpec = { width: 13, height: 9, colourType: 2, depth: 8, interlace: false, samples: () => [200, 100, 50] };
    const read = await readPngScaled(await buildPng(spec), MAX, 5, 4);
    expect(read.pixels).toEqual(Uint8Array.from({ length: 5 * 4 * 4 }, (_, i) => [200, 100, 50, 255][i % 4]!));
  });

  it('refuses an interlaced file, a size past the file, and bytes that are not a whole PNG within the pixel limit', async () => {
    const good = await buildPng(specOf(2, 8));
    await expect(readPngScaled(await buildPng(specOf(2, 8, 13, 9, true)), MAX, 6, 4)).rejects.toBeInstanceOf(ImportError);
    await expect(readPngScaled(good, MAX, 14, 9)).rejects.toBeInstanceOf(ImportError);
    await expect(readPngScaled(good, MAX, 0, 4)).rejects.toBeInstanceOf(ImportError);
    await expect(readPngScaled(good.subarray(0, good.length - 20), MAX, 6, 4)).rejects.toBeInstanceOf(ImportError);
    await expect(readPngScaled(good, 13 * 9 - 1, 6, 4)).rejects.toBeInstanceOf(ImportError);
  });
});
