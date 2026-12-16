import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installStencilBrowser, stencilBrowser, type StencilBrowser } from '../../../../../tools/generation/stencil/stencil-browser';
import { ensureGlyphFonts } from '../../../../../tools/generation/stencil/glyph/fonts';
import { gridTextFits, measuredTextMinimum, rasterizeStrokeText, rasterizeText } from '../../../../../tools/generation/stencil/glyph/text-raster';
import { glyphSurvives } from '../../../../../tools/generation/stencil/glyph/judge';

/** Whether the shipped faces have arrived; until then the canvas draws its fallback. */
let arrived = false;
/** Canvases asked of the browser: a reader that answers from its cache asks for none. */
let canvases = 0;

/**
 * A canvas whose font draws every character as one box of ink 0.6 em wide and 0.75 em tall: a solid
 * bar in the fallback, a ring once the faces have arrived, so a drawing shows which it was made in.
 */
function fakeContext(width: number, height: number): CanvasRenderingContext2D {
  let w = width, h = height, alpha = new Float32Array(w * h);
  const resize = (): void => { alpha = new Float32Array(w * h); };
  const size = (font: string): number => Number(/([\d.]+)px/.exec(font)![1]);
  const fillRect = (x0: number, y0: number, x1: number, y1: number): void => {
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(h, Math.ceil(y1)); y++) {
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(w, Math.ceil(x1)); x++) {
        const cover = Math.max(0, Math.min(x + 1, x1) - Math.max(x, x0)) * Math.max(0, Math.min(y + 1, y1) - Math.max(y, y0));
        alpha[y * w + x] = Math.min(1, alpha[y * w + x]! + cover);
      }
    }
  };
  const ctx = {
    font: '10px sans-serif', textBaseline: 'alphabetic', textAlign: 'left', fillStyle: '#000000',
    canvas: {
      get width() { return w; }, set width(v: number) { w = v; resize(); },
      get height() { return h; }, set height(v: number) { h = v; resize(); },
    },
    measureText(text: string) {
      const em = size(ctx.font);
      return { actualBoundingBoxLeft: 0, actualBoundingBoxRight: 0.6 * em * [...text].length, actualBoundingBoxAscent: 0.75 * em, actualBoundingBoxDescent: 0 };
    },
    fillText(text: string, x: number, y: number) {
      const em = size(ctx.font), cw = 0.6 * em, top = y - 0.75 * em, stem = 0.12 * em;
      [...text].forEach((_, i) => {
        const left = x + i * cw, right = left + cw - stem;
        if (!arrived) { fillRect(left, top, right, y); return; }
        fillRect(left, top, right, top + stem);
        fillRect(left, y - stem, right, y);
        fillRect(left, top + stem, left + stem, y - stem);
        fillRect(right - stem, top + stem, right, y - stem);
      });
    },
    clearRect() { alpha.fill(0); },
    getImageData(x: number, y: number, gw: number, gh: number) {
      const data = new Uint8ClampedArray(gw * gh * 4);
      for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
        const inside = x + i < w && y + j < h;
        data[(j * gw + i) * 4 + 3] = inside ? Math.round(alpha[(y + j) * w + x + i]! * 255) : 0;
      }
      return { data, width: gw, height: gh };
    },
  };
  return ctx as unknown as CanvasRenderingContext2D;
}

const fake: StencilBrowser = {
  canvas(width, height) { canvases++; return fakeContext(width, height); },
  fonts: () => ({ check: () => arrived, load: async () => { arrived = true; return []; } }),
  loadImage: () => Promise.reject(new Error('no pictures here')),
};

const box = (width: number, height: number) => ({ origin: { x: 0, y: 0 }, width, height });
const ink = (stencil: { coverage: Uint8Array } | null): number => stencil!.coverage.reduce((sum, v) => sum + (v >= 128 ? 1 : 0), 0);

/** One answer from each stage that keeps what it drew: the font analysis, the grid fit, the font's own
 *  outline, the line lettering and the legibility verdict. */
const readAll = (text: string) => ({
  minimum: measuredTextMinimum(text),
  fits: gridTextFits(text, box(9, 9)),
  outline: rasterizeText(text, box(40, 40)),
  lettering: rasterizeStrokeText(text, box(12, 12)),
  verdict: glyphSurvives(text, box(40, 40)),
});

describe('glyph faces arriving', () => {
  let previous: StencilBrowser | null = null;
  beforeAll(() => { previous = stencilBrowser(); installStencilBrowser(fake); });
  afterAll(() => { if (previous) installStencilBrowser(previous); });

  it('reads again in the faces everything that was read in the fallback', async () => {
    arrived = false;
    const fallback = readAll('O');
    canvases = 0;
    expect(readAll('O')).toEqual(fallback);
    expect(canvases, 'a repeated read draws nothing').toBe(0);

    await ensureGlyphFonts('O');
    const faced = readAll('O');
    expect(faced.minimum).not.toEqual(fallback.minimum);
    expect(faced.fits).not.toBe(fallback.fits);
    expect(ink(faced.outline)).toBeLessThan(ink(fallback.outline));
    expect(ink(faced.lettering)).not.toBe(ink(fallback.lettering));
    expect(faced.verdict.density).toBeLessThan(fallback.verdict.density);
  });

  it('keeps what was read when no face is new', async () => {
    arrived = true;
    const read = readAll('OO');
    canvases = 0;
    await ensureGlyphFonts('OO');
    const again = readAll('OO');
    expect(canvases).toBe(0);
    expect(again.outline).toBe(read.outline);
    expect(again.lettering).toBe(read.lettering);
    expect(again.verdict).toBe(read.verdict);
    expect(again.minimum).toBe(read.minimum);
    expect(again.fits).toBe(read.fits);
  });
});
