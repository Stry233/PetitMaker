// @vitest-environment jsdom
/** Oversized rasters are decoded smaller rather than refused: the share code survives resizing, a 150-megapixel export does not fit in memory. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readRasterImage } from '../../../io/import/raster';
import { DEFAULT_LIMITS } from '../../../io/share/errors';
import { stubCanvasContext } from '../../_support/canvas-context';
import { buildPng, type PngSpec } from '../share/raster/png-writer';

/** A PNG whose header names the given size, carrying only what the reader looks at (jsdom's Blob has no arrayBuffer). */
function pngFile(width: number, height: number): Blob {
  const bytes = new Uint8Array(24);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return { size: 24, type: 'image/png', slice: () => ({ arrayBuffer: async () => bytes.buffer }) } as unknown as Blob;
}
type BitmapCall = [Blob, ImageBitmapOptions | undefined];

function fakeCanvas(): void {
  stubCanvasContext({
    drawImage: vi.fn(),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  });
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** A browser that colour-manages what it decodes, as Chromium does with a PNG's gAMA and cHRM: every
 *  sample it hands back is a few levels off the file's. */
function colourManagingBrowser(): void {
  stubCanvasContext({
    drawImage: vi.fn(),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(9) }),
  });
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 6, height: 4, close: vi.fn() })));
}

const TAGGED: PngSpec = {
  width: 6, height: 4, colourType: 3, depth: 4, interlace: false, colourChunks: ['gAMA', 'cHRM'],
  palette: Array.from({ length: 16 }, (_, i) => [i * 16, 255 - i * 16, i * 3]), alphas: [205],
  samples: (x, y) => [(x + y * 6) % 16],
};

describe('readRasterImage', () => {
  it('asks the decoder for a smaller bitmap when a PNG header announces more pixels than the limit', async () => {
    fakeCanvas();
    const bitmap = vi.fn(
      async (_file: Blob, opts?: ImageBitmapOptions) => ({ width: opts?.resizeWidth ?? 10848, height: opts?.resizeHeight ?? 13825, close: vi.fn() }),
    );
    vi.stubGlobal('createImageBitmap', bitmap);
    const out = await readRasterImage(pngFile(10848, 13825));
    const opts = (bitmap.mock.calls[0] as unknown as BitmapCall)[1]!;
    expect(opts.resizeQuality).toBe('high');
    expect(opts.resizeWidth! * opts.resizeHeight!).toBeLessThanOrEqual(DEFAULT_LIMITS.maxRasterPixels!);
    expect(opts.resizeWidth! / opts.resizeHeight!).toBeCloseTo(10848 / 13825, 2);
    expect(out.width).toBe(opts.resizeWidth);
  });

  it('decodes a small PNG at its native size', async () => {
    fakeCanvas();
    const bitmap = vi.fn(async () => ({ width: 640, height: 480, close: vi.fn() }));
    vi.stubGlobal('createImageBitmap', bitmap);
    const out = await readRasterImage(pngFile(640, 480));
    expect((bitmap.mock.calls[0] as unknown as BitmapCall)[1]).toBeUndefined();
    expect([out.width, out.height]).toEqual([640, 480]);
  });

  it('reads a PNG as its file stores it, whatever the browser would make of its colour chunks', async () => {
    colourManagingBrowser();
    const bytes = await buildPng(TAGGED);
    const out = await readRasterImage(new Blob([bytes], { type: 'image/png' }));
    const want = new Uint8Array(6 * 4 * 4);
    for (let i = 0; i < 24; i++) want.set([...TAGGED.palette![i % 16]!, i % 16 === 0 ? 205 : 255], i * 4);
    expect([out.width, out.height]).toEqual([6, 4]);
    expect(out.pixels).toEqual(want);
  });

  it('leaves a PNG it cannot read to the browser', async () => {
    colourManagingBrowser();
    const bytes = await buildPng(TAGGED);
    bytes[bytes.length - 20] = bytes[bytes.length - 20]! ^ 1;
    const out = await readRasterImage(new Blob([bytes], { type: 'image/png' }));
    expect(out.pixels.every((v) => v === 9)).toBe(true);
  });

  it('scales a decoded bitmap of unknown size down onto the canvas instead of refusing it', async () => {
    fakeCanvas();
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 12000, height: 12000, close: vi.fn() })));
    const out = await readRasterImage({ size: 3, type: 'image/jpeg' } as unknown as Blob);
    expect(out.width * out.height).toBeLessThanOrEqual(DEFAULT_LIMITS.maxRasterPixels!);
    expect(out.width).toBe(out.height);
  });
});
