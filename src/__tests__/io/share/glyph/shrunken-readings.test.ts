// What strong compression does to a small picture's finders and header, done here to a clean
// ribbon: each of these pictures holds its whole code and must read, though the first look for
// finders or the header's nominal levels find nothing in it.
import { describe, it, expect } from 'vitest';
import { encodeGlyph } from '../../../../io/share/glyph/encode';
import { readGlyph } from '../../../../io/share/glyph/decode';
import { inComposition } from '../composed-png';

const payload = (n: number, seed = 5) => {
  const a = new Uint8Array(n);
  let s = seed >>> 0;
  for (let i = 0; i < n; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; a[i] = s >>> 24; }
  return a;
};
const eq = (a: Uint8Array | null, b: Uint8Array) => !!a && a.length === b.length && a.every((v, i) => v === b[i]);
const MODULE_BASE = 12, PAD_TOP = 700, PAD_X = 8;
const PAPER = [0xf7, 0xf3, 0xe8] as const;
const DATA = payload(3_000);

function ribbon() {
  return inComposition(encodeGlyph(DATA, MODULE_BASE)!, PAD_TOP, PAD_X);
}

/** The header's 64 modules as a pixel box of the picture. */
const HEADER = { x0: PAD_X + 4 * MODULE_BASE, x1: PAD_X + 68 * MODULE_BASE, y0: PAD_TOP + 2 * MODULE_BASE, y1: PAD_TOP + 3 * MODULE_BASE };

describe('readings of a shrunken, recompressed code', () => {
  it('reads a header whose dark modules were lightened past their nominal levels', () => {
    const picture = ribbon();
    for (let y = HEADER.y0; y < HEADER.y1; y++) {
      for (let x = HEADER.x0; x < HEADER.x1; x++) {
        const p = (y * picture.width + x) * 4;
        for (let c = 0; c < 3; c++) picture.rgba[p + c] = Math.round(picture.rgba[p + c]! + (PAPER[c]! - picture.rgba[p + c]!) * 0.4);
      }
    }
    expect(eq(readGlyph(picture.rgba, picture.width, picture.height).payload, DATA)).toBe(true);
  });

  it('reads a header whose modules were run into their neighbours', () => {
    const picture = ribbon();
    // Each header pixel becomes the mean of the 19 px around it along the row: over a third of a module comes from its neighbours.
    for (let y = HEADER.y0; y < HEADER.y1; y++) {
      const row = picture.rgba.slice(y * picture.width * 4, (y + 1) * picture.width * 4);
      for (let x = HEADER.x0; x < HEADER.x1; x++) {
        for (let c = 0; c < 3; c++) {
          let sum = 0;
          for (let dx = -9; dx <= 9; dx++) sum += row[(x + dx) * 4 + c]!;
          picture.rgba[(y * picture.width + x) * 4 + c] = Math.round(sum / 19);
        }
      }
    }
    expect(eq(readGlyph(picture.rgba, picture.width, picture.height).payload, DATA)).toBe(true);
  });

  it('finds a finder whose rim was eaten away', () => {
    const picture = ribbon();
    // The left finder keeps a core of 14 px radius and four spokes to its old edge: under half of its box is dark.
    const cx = PAD_X + 18, cy = PAD_TOP + 18;
    for (let y = cy - 18; y < cy + 18; y++) {
      for (let x = cx - 18; x < cx + 18; x++) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
        const spoke = Math.abs(dx) < 1 || Math.abs(dy) < 1;
        if (dx * dx + dy * dy > 14 * 14 && !spoke) picture.rgba.set(PAPER, (y * picture.width + x) * 4);
      }
    }
    expect(eq(readGlyph(picture.rgba, picture.width, picture.height).payload, DATA)).toBe(true);
  });
});
