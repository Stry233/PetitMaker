import { describe, it, expect } from 'vitest';

import { buildHeaderBytes, encodeGlyph } from '../../../../io/share/glyph/encode';
import { readGlyph } from '../../../../io/share/glyph/decode';
import { PRODUCT_HEADER_LEVELS, PRODUCT_PAPER } from '../../../../io/share/glyph/palette';
import { HEADER_NSYM, HEADER_SYMBOL_BITS, HEADER_VERSION, headerModuleAt } from '../../../../io/share/glyph/geometry';
import { rsEncode } from '../../../../io/share/glyph/rs';
import { bytesToSymbols } from '../../../../io/share/glyph/bitpack';
import * as D from './degrade';

const payload = (n: number) => {
  const a = new Uint8Array(n);
  let s = 0xfeed;
  for (let i = 0; i < n; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; a[i] = s >>> 24; } return a;
};
const eq = (a: Uint8Array | null, b: Uint8Array) => !!a && a.length === b.length && a.every((v, i) => v === b[i]);
type Fx = (g: Uint8Array, w: number, h: number) => Uint8Array;
const sub = (g: Uint8Array, w: number, h: number) => D.chromaSubsample420(g, w, h);
const chain = (...fs: Fx[]): Fx => (g, w, h) => fs.reduce((acc, f) => f(acc, w, h), g);

function embed(glyph: { rgba: Uint8Array; width: number; height: number }, padX: number, padTop: number) {
  const width = glyph.width + padX * 2;
  const height = glyph.height + padTop + 20;
  const rgba = new Uint8Array(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel++) {
    rgba[pixel * 4] = PRODUCT_PAPER[0];
    rgba[pixel * 4 + 1] = PRODUCT_PAPER[1];
    rgba[pixel * 4 + 2] = PRODUCT_PAPER[2];
    rgba[pixel * 4 + 3] = 255;
  }
  for (let y = 0; y < glyph.height; y++) {
    const source = y * glyph.width * 4;
    const target = ((y + padTop) * width + padX) * 4;
    rgba.set(glyph.rgba.subarray(source, source + glyph.width * 4), target);
  }
  return { rgba, width, height };
}

const RATED: [number, Fx[]][] = [
  [780, [
    chain(sub, (g, w, h) => D.jpegLike(g, w, h, 40)), (g, w, h) => D.downUp(g, w, h, 0.5),
    chain(sub, (g, w, h) => D.jpegLike(g, w, h, 60), (g, w, h) => D.downUp(g, w, h, 0.75)),
    (g) => D.colorShift(g, 14, -8, 10), (g) => D.noise(g, 18, 7), (g, w, h) => D.gaussStd(g, w, h),
  ]],
  [1100, [
    chain(sub, (g, w, h) => D.jpegLike(g, w, h, 60)), (g, w, h) => D.downUp(g, w, h, 0.67), (g) => D.colorShift(g, 10, -6, 8),
    (g, w, h) => D.gaussStd(g, w, h),
  ]],
  [2300, [chain(sub, (g, w, h) => D.jpegLike(g, w, h, 75)), (g, w, h) => D.downUp(g, w, h, 0.85), (g, w, h) => D.gaussSmall(g, w, h)]],
  [3700, [chain(sub, (g, w, h) => D.jpegLike(g, w, h, 85)), (g, w, h) => D.gaussSmall(g, w, h)]],
  [4200, [chain(sub, (g, w, h) => D.jpegLike(g, w, h, 85))]],
  [6800, [chain(sub, (g, w, h) => D.jpegLike(g, w, h, 85))]],
  [10033, []],
];

/** The smallest, middle and largest rated sizes by default; every rated size with `PETIT_SLOW=1`. */
const OUT_OF_ENVELOPE_SIZES = RATED.map(([n]) => n)
  .filter((_, i) => process.env.PETIT_SLOW === '1' || i === 0 || i === Math.floor(RATED.length / 2) || i === RATED.length - 1);

describe('glyph robustness matrix (exact-or-null; wrong bytes = suite failure)', () => {
  for (const [n, fxs] of RATED) {
    for (let f = 0; f < fxs.length; f++) {
      it(`${n} B survives rated transform #${f}`, () => {
        const data = payload(n);
        const g = encodeGlyph(data, 12)!;
        const t = fxs[f]!(new Uint8Array(g.rgba), g.width, g.height);
        expect(eq(readGlyph(t, g.width, g.height).payload, data)).toBe(true);
      });
    }
  }
  it('out-of-envelope fails to null or returns exact bytes', () => {
    for (const n of OUT_OF_ENVELOPE_SIZES) {
      const data = payload(n);
      const g = encodeGlyph(data, 12)!;
      for (const t of [D.downUp(g.rgba, g.width, g.height, 0.25), D.randomImage(g.rgba.length, 3)]) {
        const out = readGlyph(t, g.width, g.height).payload;
        expect(out === null || eq(out, data)).toBe(true);
      }
    }
  });
  it('the densest profile round-trips at moduleBase 18', () => {
    const data = payload(10033);
    const g = encodeGlyph(data, 18)!;
    expect(g.profile.name).toBe('4-tone/6');
    expect(eq(readGlyph(g.rgba, g.width, g.height).payload, data)).toBe(true);
  });
  it('localizes a blurred dense capsule at a nonzero pixel phase', () => {
    const data = payload(2873);
    const glyph = encodeGlyph(data, 12)!;
    expect(glyph.profile.name).toBe('4-tone/3');
    const composition = embed(glyph, 8, 12);
    const blurred = D.gaussSmall(composition.rgba, composition.width, composition.height);
    expect(eq(readGlyph(blurred, composition.width, composition.height).payload, data)).toBe(true);
  });
});

describe('PetitGlyph header damage', () => {
  const MB = 10;
  const data = payload(900);
  const glyph = encodeGlyph(data, MB)!;
  const header = buildHeaderBytes(HEADER_VERSION, glyph.profile.id, data);

  /** Repaint the protected header with a valid Reed-Solomon codeword for the given eight bytes. */
  function withHeader(rgba: Uint8Array, width: number, bytes: Uint8Array): Uint8Array {
    const out = new Uint8Array(rgba);
    const symbols = bytesToSymbols(rsEncode(bytes, HEADER_NSYM), HEADER_SYMBOL_BITS);
    for (let k = 0; k < symbols.length; k++) {
      const { col, row } = headerModuleAt(k);
      const c = PRODUCT_HEADER_LEVELS[symbols[k]!]!;
      for (let y = row * MB + 1; y < (row + 1) * MB - 1; y++) for (let x = col * MB + 1; x < (col + 1) * MB - 1; x++) {
        const i = (y * width + x) * 4;
        out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255;
      }
    }
    return out;
  }

  it('repainting the same header still decodes', () => {
    const same = withHeader(glyph.rgba, glyph.width, header);
    expect(readGlyph(same, glyph.width, glyph.height).payload).toEqual(data);
  });

  it.each([0, 3, 8, 12, 16, 21, 24, 30, 32, 41, 50, 63])('a header with bit %s flipped never returns a different payload, and a damaged CRC returns none', (bit) => {
    const damaged = header.slice();
    damaged[bit >> 3]! ^= 1 << (bit & 7);
    // The header itself is consistent, so only the CRC, length, version and profile checks can refuse it.
    const decoded = readGlyph(withHeader(glyph.rgba, glyph.width, damaged), glyph.width, glyph.height).payload;
    expect(decoded === null || eq(decoded, data)).toBe(true);
    if (bit >= 32) expect(decoded).toBeNull();
  });
});
