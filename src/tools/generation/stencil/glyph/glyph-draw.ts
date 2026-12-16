/**
 * What the browser's font draws for a stencil: one glyph placed on the cells of a box, and a text's
 * reference outline with the analysis that fitting, repair and judging read from it.
 */
import type { Stencil } from '../../recipe';
import { COVERAGE_ON } from '../stencil';
import { airCells } from './legibility';
import { glyphWeight, type GlyphSource } from './stroke';
import { analyzeTextGrid, textTopology, type TextGridModel } from './text-grid';
import { isEmojiGrapheme, normalizeTextPresentation } from './text-segments';
import { graphemes } from '../../../../core/base/text';
import { emojiTextDrawing, type EmojiDrawing } from './emoji-mask';
import { stencilBrowser } from '../stencil-browser';
import type { StencilBox } from '../box';
import { GLYPH_FONT_STACK, fontCache } from './fonts';

/**
 * Read a canvas drawn at twice the cell resolution back as a stencil.
 *
 * Each cell is a 2x2 of pixels, so every quadrant's own coverage survives into `quad` — the signal
 * the trim pass chooses corner shapes from — while the cell's coverage and colour are the average of
 * its four. The colour is alpha-weighted, or a cell half-filled with red would read as half-black.
 */
function readBack(ctx: CanvasRenderingContext2D, width: number, height: number): Stencil {
  const { data } = ctx.getImageData(0, 0, width * SUB, height * SUB);
  const coverage = new Uint8Array(width * height);
  const color = new Uint32Array(width * height);
  const quad = new Uint8Array(width * height * 4);
  // Quadrant order [TL, TR, BL, BR]: the 2x pixel offsets in the `core/model/corners.ts` convention.
  const Q = [[0, 0], [1, 0], [0, 1], [1, 1]] as const;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      let aSum = 0, r = 0, g = 0, b = 0;
      for (let c = 0; c < 4; c++) {
        const px = x * 2 + Q[c]![0], py = y * 2 + Q[c]![1];
        const p = (py * width * 2 + px) * 4;
        const a = data[p + 3]!;
        quad[i * 4 + c] = a;
        aSum += a;
        r += data[p]! * a; g += data[p + 1]! * a; b += data[p + 2]! * a;
      }
      coverage[i] = Math.round(aSum / 4);
      color[i] = aSum > 0
        ? (((Math.round(r / aSum) << 16) | (Math.round(g / aSum) << 8) | Math.round(b / aSum)) >>> 0)
        : 0;
    }
  }
  return { width, height, coverage, color, quad };
}

/** Canvas pixels per cell. Two, so every quadrant of every cell is a pixel of its own. */
const SUB = 2;

/**
 * Aligns a glyph to the cell grid by testing all four quarter-cell phases on each axis. Candidates
 * stay within half a cell of the centered position, matching the reserved edge air. Preserve marks
 * and counters first, then prefer coverage clearly above or below the cell threshold. All weights
 * share the reference used by final validation.
 */
interface GlyphFit {
  /** The canvas size, in canvas pixels. */
  cw: number;
  ch: number;
  /** The drawn glyph's ink box and its bearing from the drawing point. */
  inkW: number;
  inkH: number;
  left: number;
  top: number;
  /** Canvas pixels per region cell. */
  cell: number;
  model: TextModel | null;
}

function gridFit(ctx: CanvasRenderingContext2D, text: string, fit: GlyphFit): [number, number] {
  const { cw, ch, inkW, inkH, left, top, cell, model } = fit;
  const baseX = (cw - inkW) / 2, baseY = (ch - inkH) / 2;
  const STEPS = [0, -0.25, -0.5, 0.25];
  const phases: { point: [number, number]; score: number; coverage: Uint8Array | null }[] = [];
  for (const sy of STEPS) {
    for (const sx of STEPS) {
      const x = baseX + sx * cell + left, y = baseY + sy * cell + top;
      ctx.clearRect(0, 0, cw, ch);
      ctx.fillText(text, x, y);
      phases.push({ point: [x, y], ...outlineScore(ctx, cw, ch, cell, model !== null) });
    }
  }
  ctx.clearRect(0, 0, cw, ch);
  phases.sort((a, b) => a.score - b.score);
  let best = phases[0]!, bestLoss = Infinity;
  for (const phase of phases) {
    const topology = phase.coverage ? textTopology(phase.coverage, cw / cell, ch / cell) : null;
    const loss = topology && model ? Math.abs(topology.pieces - model.outline.pieces) + Math.abs(topology.counters - model.outline.counters) : 0;
    if (loss < bestLoss) { best = phase; bestLoss = loss; }
    if (loss === 0) break;
  }
  return best.point;
}

/** How much of a drawing sits near the threshold that will decide it, summed over the cells of the
 *  Region's grid: 0 where every cell is plainly ink or plainly ground, and highest where the picture
 *  is all half-coverage. */
function outlineScore(ctx: CanvasRenderingContext2D, cw: number, ch: number, cell: number, topology: boolean): { score: number; coverage: Uint8Array | null } {
  const { data } = ctx.getImageData(0, 0, cw, ch);
  const step = Math.max(1, Math.round(cell));
  const width = Math.floor(cw / step), height = Math.floor(ch / step);
  const coverage = topology ? new Uint8Array(width * height) : null;
  let sum = 0;
  for (let y = 0; y + step <= ch; y += step) {
    for (let x = 0; x + step <= cw; x += step) {
      let a = 0;
      for (let dy = 0; dy < step; dy++) {
        for (let dx = 0; dx < step; dx++) a += data[((y + dy) * cw + x + dx) * 4 + 3]!;
      }
      const value = a / (step * step);
      sum += Math.max(0, COVERAGE_ON - Math.abs(value - COVERAGE_ON));
      if (coverage) coverage[y / step * width + x / step] = Math.round(value) >= COVERAGE_ON ? 1 : 0;
    }
  }
  return { score: sum, coverage };
}

/**
 * The three numbers a glyph is drawn by, from the air the region can spare (`legibility.ts:airCells`)
 * on its own grid (this box divided by the magnification): canvas pixels per region cell, pixels kept
 * clear round the ink, and whether the placement search may move the glyph. With no air the ink
 * already reaches both edges, so any phase but the centred one pushes a stroke off the region and
 * only loses ink. Separate from `drawGlyph` so a test can hold where every small-region letter lands.
 */
export function glyphFrame(
  text: string, box: { width: number; height: number }, magnify = 1,
): { cell: number; margin: number; mayShift: boolean } {
  const cell = SUB * magnify;
  const air = airCells(text, { width: box.width / magnify, height: box.height / magnify });
  return { cell, margin: air * cell, mayShift: air > 0 };
}

/** A drawing surface at twice the cell resolution, the size `readBack` expects. */
function surface(width: number, height: number): CanvasRenderingContext2D | null {
  return stencilBrowser()?.canvas(width * SUB, height * SUB) ?? null;
}

/**
 * Draws a character at the largest ink-bound size that fits `box`. Browser text metrics center the
 * actual ink, and region-aware weight preserves counters at small sizes. Emoji retain colour; other
 * glyphs use solid coverage. `magnify` preserves region-relative air and grid phase at higher
 * resolution, while `search: false` disables grid fitting, which draws the unfitted glyph to compare against.
 */
export function drawGlyph(
  text: string, box: StencilBox, weight = glyphWeight(text, box), magnify = 1, search = true,
): Stencil | null {
  return drawPlacedGlyph(text, box, weight, magnify, search)?.stencil ?? null;
}

/** Where `drawGlyph` put a glyph's ink, in the 2x canvas's pixels. */
export interface GlyphPlacement { left: number; top: number; width: number; height: number }

export function drawPlacedGlyph(
  text: string, box: StencilBox, weight: number, magnify: number, search: boolean,
): { stencil: Stencil; placement: GlyphPlacement } | null {
  const { width, height } = box;
  if (width < 1 || height < 1) return null;
  const ctx = surface(width, height);
  if (!ctx) return null;

  // Everything below is in the canvas's own 2x pixels; the cells come out of `readBack`.
  const cw = width * SUB, ch = height * SUB;
  const REF = 100;
  ctx.font = `${weight} ${REF}px ${GLYPH_FONT_STACK}`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const m = ctx.measureText(text);
  const inkW = Math.max(1, m.actualBoundingBoxLeft + m.actualBoundingBoxRight);
  const inkH = Math.max(1, m.actualBoundingBoxAscent + m.actualBoundingBoxDescent);

  const { cell, margin, mayShift } = glyphFrame(text, box, magnify);
  const scale = Math.min((cw - margin) / inkW, (ch - margin) / inkH);
  const size = Math.max(1, REF * scale);
  ctx.font = `${weight} ${size}px ${GLYPH_FONT_STACK}`;
  const m2 = ctx.measureText(text);
  const w2 = m2.actualBoundingBoxLeft + m2.actualBoundingBoxRight;
  const h2 = m2.actualBoundingBoxAscent + m2.actualBoundingBoxDescent;
  const left = m2.actualBoundingBoxLeft, top = m2.actualBoundingBoxAscent;

  ctx.fillStyle = '#000000';
  const [ox, oy] = search && mayShift
    ? gridFit(ctx, text, { cw, ch, inkW: w2, inkH: h2, left, top, cell, model: magnify === 1 ? textModel(text) : null })
    : [(cw - w2) / 2 + left, (ch - h2) / 2 + top];
  ctx.fillText(text, ox, oy);
  return { stencil: readBack(ctx, width, height), placement: { left: ox - left, top: oy - top, width: w2, height: h2 } };
}

type TextReference = Pick<Stencil, 'width' | 'height' | 'coverage'> & { picture?: EmojiDrawing; ascent: number; descent: number; unitsPerPixel: number };
interface TextModel extends TextGridModel { source: TextReference; emoji: boolean; outline: { pieces: number; counters: number } }
/** Font analyses of a batch's words and their single glyphs, keyed by text, detail and weight. */
const textModels = fontCache<string, TextModel>(48);

/** Font analysis is independent of the selected region and shared by fitting and rasterization. */
export function textModel(text: string, detail = 0.0025, weight = 500): TextModel | null {
  if (!text.trim()) return null;
  text = normalizeTextPresentation(text);
  const key = `${text}\u0000${detail}\u0000${weight}`;
  const known = textModels.get(key);
  if (known) return known;
  const source = drawTextReference(text, detail, weight);
  if (!source) return null;
  const model = analyzeTextGrid(source);
  if (model) {
    // Native curves retain fine counters that a one-cell skeleton deliberately simplifies.
    const outline = textTopology(Uint8Array.from(source.coverage, v => v >= COVERAGE_ON ? 1 : 0), source.width, source.height);
    const result = { ...model, source, outline, emoji: graphemes(text).some(isEmojiGrapheme) };
    textModels.set(key, result);
    return result;
  }
  return null;
}

/** Clear pixels round the reference's ink on every side. */
const REFERENCE_PAD = 2;

/**
 * The font reference laid over the cells a native glyph was drawn into, ink box onto ink box: the
 * joints and gaps the structure target was read from, which repair restores where the grid broke
 * them. A glyph's own weight can part a joint the reference keeps, so the reference is the guide.
 */
export function referenceOver(source: TextReference, box: StencilBox, placement: GlyphPlacement): GlyphSource {
  const { width, height } = source;
  const inkW = width - 2 * REFERENCE_PAD, inkH = height - 2 * REFERENCE_PAD;
  const cell = new Int32Array(width * height).fill(-1);
  for (let py = 0; py < height; py++) {
    const cy = Math.floor((placement.top + (py + 0.5 - REFERENCE_PAD) / inkH * placement.height) / SUB);
    if (cy < 0 || cy >= box.height) continue;
    for (let px = 0; px < width; px++) {
      const cx = Math.floor((placement.left + (px + 0.5 - REFERENCE_PAD) / inkW * placement.width) / SUB);
      if (cx >= 0 && cx < box.width) cell[py * width + px] = cy * box.width + cx;
    }
  }
  return { width, height, cell, on: Uint8Array.from(source.coverage, v => v >= COVERAGE_ON ? 1 : 0) };
}

/** A font outline with enough pixels to distinguish strokes before fitting them to map cells. */
export function drawTextReference(text: string, detail = 0.0025, weight = 500): TextReference | null {
  text = normalizeTextPresentation(text);
  const ctx = surface(1, 1);
  if (!ctx) return null;
  ctx.font = `${weight} 100px ${GLYPH_FONT_STACK}`;
  const metrics = ctx.measureText(text);
  const inkW = metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight;
  const inkH = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
  if (!(inkW > 0 && inkH > 0)) return null;
  const scale = Math.min(96 / inkH, 2044 / inkW);
  const width = Math.ceil(inkW * scale) + 2 * REFERENCE_PAD, height = Math.ceil(inkH * scale) + 2 * REFERENCE_PAD;
  ctx.canvas.width = width; ctx.canvas.height = height;
  ctx.font = `${weight} ${100 * scale}px ${GLYPH_FONT_STACK}`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, REFERENCE_PAD + metrics.actualBoundingBoxLeft * scale, REFERENCE_PAD + metrics.actualBoundingBoxAscent * scale);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const picture = graphemes(text).some(isEmojiGrapheme) ? emojiTextDrawing({ width, height, data: rgba }, detail) : undefined;
  const coverage = picture?.coverage ?? Uint8Array.from({ length: width * height }, (_, i) => rgba[i * 4 + 3]!);
  return {
    width: picture?.width ?? width, height: picture?.height ?? height, coverage, picture,
    ascent: metrics.actualBoundingBoxAscent, descent: metrics.actualBoundingBoxDescent, unitsPerPixel: 1 / scale,
  };
}
