// @vitest-environment jsdom
/** Oversized rasters are decoded smaller rather than refused: the share code survives resizing, a 150-megapixel export does not fit in memory. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readRasterImage } from '../../../io/import/raster';
import { __resetCanvasLimits, lowerCanvasLimits } from '../../../io/export/large/canvas-limits';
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

  // An iPhone ended the page while a 6,069-object map's share picture was read: the device's canvas
  // ceiling was probed with canvases of up to 16384 px a side, though every device holds this picture.
  it('reads a share picture any device can hold without allocating a canvas larger than the picture', async () => {
    __resetCanvasLimits();
    fakeCanvas();
    const sides: number[] = [];
    const width = vi.spyOn(HTMLCanvasElement.prototype, 'width', 'set');
    width.mockImplementation(function (this: HTMLCanvasElement, value: number) { sides.push(value); });
    vi.spyOn(HTMLCanvasElement.prototype, 'height', 'set').mockImplementation(function (this: HTMLCanvasElement, value: number) { sides.push(value); });
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 2423, height: 2556, close: vi.fn() })));
    const out = await readRasterImage({ size: 3, type: 'image/jpeg' } as unknown as Blob);
    expect([out.width, out.height]).toEqual([2423, 2556]);
    expect(Math.max(...sides)).toBe(2556);
  });

  // A computer's tab reached 1.9 GB and its graphics process 2.3 GB while a 181-megapixel share
  // picture was read: the device's ceiling was measured with canvases of 16384 px a side.
  it('reads a picture larger than every device holds without measuring the device on a larger canvas', async () => {
    __resetCanvasLimits();
    fakeCanvas();
    const widths = new WeakMap<HTMLCanvasElement, number>();
    const areas: number[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'width', 'set').mockImplementation(function (this: HTMLCanvasElement, value: number) { widths.set(this, value); });
    vi.spyOn(HTMLCanvasElement.prototype, 'height', 'set').mockImplementation(function (this: HTMLCanvasElement, value: number) { areas.push((widths.get(this) ?? 0) * value); });
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 13312, height: 13612, close: vi.fn() })));
    const out = await readRasterImage({ size: 3, type: 'image/jpeg' } as unknown as Blob);
    expect(out.width * out.height).toBeLessThanOrEqual(DEFAULT_LIMITS.maxRasterPixels!);
    // One canvas a pixel past the 4096 px every device holds tells the devices apart.
    expect(Math.max(...areas)).toBeLessThanOrEqual(Math.max(out.width * out.height, 4097 * 4097));
  });

  // A share picture's code cells grow with its width: 96 px on one 13,312 px wide, 12 px on a standard export.
  it('reads a picture past the pixel limit at the size its code needs, and offers the reading at the limit', async () => {
    __resetCanvasLimits();
    fakeCanvas();
    const asked: Array<ImageBitmapOptions | undefined> = [];
    vi.stubGlobal('createImageBitmap', vi.fn(async (_file: Blob, options?: ImageBitmapOptions) => {
      asked.push(options);
      return { width: options?.resizeWidth ?? 13312, height: options?.resizeHeight ?? 13612, close: vi.fn() };
    }));
    const out = await readRasterImage(pngFile(13312, 13612));
    expect(out.width * out.height).toBeLessThanOrEqual(4096 * 4096);
    expect(96 * out.width / 13312).toBeGreaterThanOrEqual(24);
    expect(out.scaled).toBe(true);
    const larger = await out.larger!();
    expect(larger.width).toBeGreaterThan(out.width);
    expect(larger.width * larger.height).toBeLessThanOrEqual(DEFAULT_LIMITS.maxRasterPixels!);
    expect(larger.larger).toBeUndefined();
    expect(asked.map((options) => options?.resizeWidth)).toEqual([out.width, larger.width]);
  });

  // An iPhone's page ended while a share picture of 181 megapixels was read: the browser's decoder
  // holds every pixel of a picture, 725 MB of that one, before it draws it smaller.
  it('reads a PNG that is not read whole from its rows, without the browser decoding it', async () => {
    __resetCanvasLimits();
    fakeCanvas();
    lowerCanvasLimits();
    const bitmaps = vi.fn();
    vi.stubGlobal('createImageBitmap', bitmaps);
    const spec: PngSpec = { width: 4200, height: 400, colourType: 2, depth: 8, interlace: false, samples: () => [200, 100, 50] };
    const out = await readRasterImage(new Blob([await buildPng(spec)], { type: 'image/png' }));
    expect([out.width, out.height]).toEqual([4096, 390]);
    expect(out.scaled).toBe(true);
    expect(Array.from(out.pixels.subarray(0, 8))).toEqual([200, 100, 50, 255, 200, 100, 50, 255]);
    expect(bitmaps).not.toHaveBeenCalled();
  });

  it('offers no larger reading of a picture that is read at the limit already', async () => {
    __resetCanvasLimits();
    fakeCanvas();
    vi.stubGlobal('createImageBitmap', vi.fn(async (_file: Blob, options?: ImageBitmapOptions) => ({ width: options?.resizeWidth ?? 4800, height: options?.resizeHeight ?? 15000, close: vi.fn() })));
    // 72 megapixels on a picture 4,800 px wide: its 36 px cells would fall under 24 px at the floor.
    const out = await readRasterImage(pngFile(4800, 15000));
    expect(36 * out.width / 4800).toBeGreaterThanOrEqual(24);
    expect(out.width * out.height).toBeLessThanOrEqual(DEFAULT_LIMITS.maxRasterPixels!);
  });

  it('scales a decoded bitmap of unknown size down onto the canvas instead of refusing it', async () => {
    fakeCanvas();
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 12000, height: 12000, close: vi.fn() })));
    const out = await readRasterImage({ size: 3, type: 'image/jpeg' } as unknown as Blob);
    expect(out.width * out.height).toBeLessThanOrEqual(DEFAULT_LIMITS.maxRasterPixels!);
    expect(out.width).toBe(out.height);
  });
});
