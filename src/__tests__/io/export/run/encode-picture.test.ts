// @vitest-environment node
/** A picture is checked before it is handed over: an empty one, or one whose share code does not read
 *  back through the app's own import, is retried in smaller tiles once and then refused. */
import { afterEach, describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { encodePicture, pictureFault, PictureFaultError } from '../../../../io/export/run/encode-picture';
import { __resetCanvasLimits, deviceCanvasLimits } from '../../../../io/export/large/canvas-limits';
import type { BandSurface } from '../../../../io/export/large/banded';
import { buildShareCode } from '../../../../io/share';
import { CURRENT_VERSION } from '../../../../io/save/format';
import { exportableState } from '../../../../io/export/exportable';
import { world } from '../../../spec/_world';
import { CANVAS_LIMITS } from '../../../../io/export/layout/sizing';

afterEach(() => __resetCanvasLimits());

const raster = (pixels: Uint8Array, width: number, height: number) => async () => ({ pixels, width, height });

/** A tile surface that reads back `fill` for every pixel, and the tile sizes it was made at. */
function fillSurface(fill: (x: number, y: number) => number[]) {
  const made: Array<{ w: number; h: number }> = [];
  const make = (w: number, h: number): BandSurface => {
    made.push({ w, h });
    let dx = 0, dy = 0;
    const ctx = {
      setTransform: (...m: number[]) => { dx = m[4]!; dy = m[5]!; },
      clearRect() {}, save() {}, restore() {}, beginPath() {}, rect() {}, clip() {},
    } as unknown as CanvasRenderingContext2D;
    return {
      ctx,
      read: (rw, rh) => {
        const px = new Uint8ClampedArray(rw * rh * 4);
        for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) px.set(fill(x - dx, y - dy), (y * rw + x) * 4);
        return px;
      },
      destroy() {},
    };
  };
  return { make, made };
}

/** The RGBA a streamed PNG holds; the encoder writes filters None, Sub, Up and Paeth. */
async function readPng(blob: Blob): Promise<{ pixels: Uint8Array; width: number; height: number }> {
  const png = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(png.buffer);
  const width = view.getUint32(16), height = view.getUint32(20);
  const idat: number[] = [];
  for (let o = 8; o < png.length;) {
    const len = view.getUint32(o);
    if (String.fromCharCode(...png.slice(o + 4, o + 8)) === 'IDAT') idat.push(...png.slice(o + 8, o + 8 + len));
    o += 12 + len;
  }
  const raw = new Uint8Array(inflateSync(new Uint8Array(idat)));
  const stride = width * 4, out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!;
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? out[y * stride + i - 4]! : 0, b = y > 0 ? out[(y - 1) * stride + i]! : 0, c = y > 0 && i >= 4 ? out[(y - 1) * stride + i - 4]! : 0;
      let p = 0;
      if (f === 1) p = a; else if (f === 2) p = b;
      else if (f === 4) {
        const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * stride + i] = (raw[y * (stride + 1) + 1 + i]! + p) & 255;
    }
  }
  return { pixels: out, width, height };
}

describe('checking a picture before it is handed over', () => {
  it('[FILE-30] refuses an all-transparent picture, as an empty canvas encodes', async () => {
    expect(await pictureFault(new Blob(), null, raster(new Uint8Array(64 * 64 * 4), 64, 64))).toBe('blank');
  });

  it('[FILE-30] refuses a picture of one colour throughout', async () => {
    const black = new Uint8Array(64 * 64 * 4);
    for (let i = 3; i < black.length; i += 4) black[i] = 255;
    expect(await pictureFault(new Blob(), null, raster(black, 64, 64))).toBe('blank');
  });

  it('[FILE-30] refuses a picture the browser cannot read back', async () => {
    expect(await pictureFault(new Blob(), null, async () => { throw new Error('undecodable'); })).toBe('unreadable');
  });

  it('[FILE-30] passes a share picture only when its code reads back as the map', async () => {
    const state = world().state;
    const code = await buildShareCode(exportableState(state, { defaultName: () => 'Planet' }), null, { appVersion: 'test', saveVersion: CURRENT_VERSION }, 1600);
    expect(await pictureFault(new Blob(), 'map', raster(code!.rgba, code!.width, code!.height))).toBeNull();
    expect(await pictureFault(new Blob(), 'blueprints', raster(code!.rgba, code!.width, code!.height))).toBe('code-unread');
    const noise = new Uint8Array(code!.width * code!.height * 4).map((_, i) => (i * 37) & 255);
    expect(await pictureFault(new Blob(), 'map', raster(noise, code!.width, code!.height))).toBe('code-unread');
  });
});

describe('encoding a picture', () => {
  const size = { width: 300, height: 200 };
  const small = { maxDim: 128, maxArea: 128 * 128 };

  it('[FILE-30] hands over a picture that reads back with content', async () => {
    const { make } = fillSurface((x, y) => [x & 255, y & 255, 7, 255]);
    const blob = await encodePicture({ ...size, limits: small, code: null, paint: () => {}, surface: make, read: readPng });
    expect((await readPng(blob)).pixels[4 * 5]).toBe(5);
  });

  it('[FILE-30] retries an empty result once in smaller tiles, then refuses it and keeps the lower ceiling', async () => {
    const { make, made } = fillSurface(() => [0, 0, 0, 0]);
    const run = encodePicture({ ...size, limits: small, code: null, paint: () => {}, surface: make, read: readPng });
    await expect(run).rejects.toBeInstanceOf(PictureFaultError);
    await expect(run).rejects.toMatchObject({ fault: 'blank' });
    expect(made, 'one attempt and one retry').toHaveLength(2);
    expect(deviceCanvasLimits().maxArea).toBeLessThan(CANVAS_LIMITS.maxArea);
  });

  it('[FILE-30] keeps a picture the smaller tiles produced', async () => {
    let attempt = 0;
    const blank = fillSurface(() => [0, 0, 0, 0]), good = fillSurface((x) => [x & 255, 1, 2, 255]);
    const surface = (w: number, h: number) => (attempt++ === 0 ? blank.make(w, h) : good.make(w, h));
    const blob = await encodePicture({ ...size, limits: small, code: null, paint: () => {}, surface, read: readPng });
    expect((await readPng(blob)).pixels[4 * 9]).toBe(9);
  });
});
