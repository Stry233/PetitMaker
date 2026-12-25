// A sparse band carries more in the same picture than the ribbon's coding: it must read back to the
// same bytes from a clean picture and from one a resize blurred, and a band that cannot be read is
// refused, never read as other bytes.
import { describe, it, expect } from 'vitest';
import { encodePlannedGlyph } from '../../../../io/share/glyph/encode';
import { readGlyph } from '../../../../io/share/glyph/decode';
import { ldpcCode, ldpcDecoding, ldpcEncode } from '../../../../io/share/glyph/ldpc';
import { isPilot, planFor, sparseOrder, SPARSE_PROFILES, type GlyphProfile } from '../../../../io/share/glyph/profiles';
import { inComposition } from '../composed-png';
import { gaussStd, resizeBilinear, rng } from './degrade';

const payload = (n: number, seed = 11) => {
  const a = new Uint8Array(n);
  let s = seed >>> 0;
  for (let i = 0; i < n; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; a[i] = s >>> 24; }
  return a;
};
const eq = (a: Uint8Array | null, b: Uint8Array) => !!a && a.length === b.length && a.every((v, i) => v === b[i]);
const sparse = (div: 3 | 4, ratio: number): GlyphProfile => SPARSE_PROFILES.find((item) => item.div === div && item.sparse === ratio)!;
/** `data` as a band of `profile`, whatever a page would plan for it. */
const bandOf = (data: Uint8Array, profile: GlyphProfile) => encodePlannedGlyph(data, MODULE_BASE, planFor(data.length, profile)!);
const MODULE_BASE = 12;

describe('sparse PetitGlyph band', () => {
  it('lays its code symbols on every module but the pilots, each once', () => {
    for (const profile of SPARSE_PROFILES) {
      for (const length of [1, 700, 9_000, 30_000]) {
        const plan = planFor(length, profile)!;
        const order = sparseOrder(plan);
        expect(order.length).toBeGreaterThanOrEqual(plan.symbolCount);
        expect(new Set(order).size).toBe(order.length);
        for (const place of order) expect(isPilot(place % profile.dataCols, Math.floor(place / profile.dataCols))).toBe(false);
        // No more than one base row beyond what the payload needs, past the sixteen rows every band stands on.
        const spare = order.length - plan.symbolCount;
        if (plan.gridRows > 24) expect(spare).toBeLessThan(profile.dataCols * profile.div);
      }
    }
  });

  it('decodes a codeword through noise and refuses one it cannot settle', () => {
    const next = rng(5);
    const code = ldpcCode(6_000, 2_000);
    const info = Uint8Array.from({ length: 6_000 }, () => (next() < 0.5 ? 0 : 1));
    const word = ldpcEncode(code, info);
    // One bit in a hundred arrives wrong, as sure of itself as the right ones.
    const noisy = Float32Array.from(word, (bit) => (bit ? -2 : 2) * (next() < 0.01 ? -1 : 1));
    expect(ldpcDecoding(code).run(noisy, 60)).toEqual(info);
    const lost = Float32Array.from(word, () => (next() < 0.5 ? -2 : 2));
    expect(ldpcDecoding(code).run(lost, 20)).toBeNull();
  });

  for (const [div, ratio, length] of [[3, 5, 20_000], [4, 5, 26_000], [3, 1, 9_000], [4, 5, 600]] as const) {
    it(`reads ${length} bytes back from a picture at 1/${div} modules, ${ratio} payload bits to a parity bit`, () => {
      const data = payload(length, div);
      const glyph = bandOf(data, sparse(div, ratio));
      expect(glyph.height).toBe(glyph.plan.gridRows * MODULE_BASE);
      const picture = inComposition(glyph);
      expect(eq(readGlyph(picture.rgba, picture.width, picture.height).payload, data)).toBe(true);
    });
  }

  it('reads a band a resize blurred until its modules run into each other', () => {
    const data = payload(20_000, 7);
    const picture = inComposition(bandOf(data, sparse(4, 5)));
    // Blurred, then resized so a 3 px module keeps 1.3 px, rows a little shorter than columns as a long-side limit leaves them.
    const blurred = gaussStd(gaussStd(picture.rgba, picture.width, picture.height), picture.width, picture.height);
    const width = Math.round(picture.width * 0.435), height = Math.round(picture.height * 0.435 * 0.997);
    const resized = resizeBilinear(blurred, picture.width, picture.height, width, height);
    expect(eq(readGlyph(resized, width, height).payload, data)).toBe(true);
  });

  it('refuses a band with a covered part', () => {
    const data = payload(20_000, 9);
    const glyph = bandOf(data, sparse(4, 5));
    const picture = inComposition(glyph);
    // A patch over the middle third of the band's width, a third of its height.
    const top = 700 + Math.round(glyph.height / 3);
    for (let y = top; y < top + Math.round(glyph.height / 3); y++) {
      const row = y * picture.width;
      picture.rgba.fill(240, (row + Math.round(picture.width / 3)) * 4, (row + Math.round(picture.width * 2 / 3)) * 4);
    }
    expect(readGlyph(picture.rgba, picture.width, picture.height)).toEqual({ payload: null, found: 'damaged' });
  });
});
