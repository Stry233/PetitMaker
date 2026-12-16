/**
 * A word or a line of text as a stencil: fitted to the cell grid where its stems are thin, drawn as
 * the font's own outline where they have room, wrapped into rows, or laid as connected line tiles.
 */
import type { Stencil } from '../../recipe';
import { COVERAGE_ON } from '../stencil';
import { finishGlyph, glyphWeight, GLYPH_WEIGHTS, restoreStructure } from './stroke';
import { fitTextGrid, textTopology, textStrokeEnds, type TextGridModel, type TextGridResult } from './text-grid';
import { isEmojiGrapheme, normalizeTextPresentation } from './text-segments';
import { graphemes } from '../../../../core/base/text';
import { fitEmojiDrawing } from './emoji-mask';
import { fitStrokeText } from './line-text';
import { wrapTextRows } from './text-layout';
import { emojiLineModel } from './line-emoji';
import type { StencilBox } from '../box';
import { fontCache } from './fonts';
import { drawGlyph, drawPlacedGlyph, referenceOver, textModel, type GlyphPlacement } from './glyph-draw';

/** Each fitted, native and stroke raster, keyed by text and box. */
const fittedTexts = fontCache<string, TextGridResult | null>(64);
const nativeTexts = fontCache<string, Stencil>(64);
const strokeTexts = fontCache<string, Stencil | null>(64);

export function measuredTextMinimum(text: string): { width: number; height: number } | null {
  const runs = textRuns(text);
  if (runs.some(run => run.emoji)) {
    return { width: runs.reduce((sum, run) => sum + run.gap + (run.emoji ? 5 : textModel(run.text)?.minimum.width ?? 5), 0), height: 5 };
  }
  return textModel(text)?.minimum ?? null;
}

interface TextRun { text: string; emoji: boolean; gap: number }

function textRuns(text: string): TextRun[] {
  const runs: TextRun[] = [];
  let buffer = '', gap = 0;
  const flush = () => {
    if (buffer.trim()) runs.push({ text: buffer.trim(), emoji: false, gap: runs.length ? Math.max(gap, /^\s/u.test(buffer) ? 2 : 1) : 0 });
    if (buffer) gap = /\s$/u.test(buffer) ? 2 : 1;
    buffer = '';
  };
  for (const glyph of graphemes(text)) {
    if (isEmojiGrapheme(glyph)) {
      flush();
      runs.push({ text: glyph, emoji: true, gap: runs.length ? gap || 1 : 0 });
      gap = 1;
    } else buffer += glyph;
  }
  flush();
  return runs;
}

function fitMixedText(runs: TextRun[], box: { width: number; height: number }): TextGridResult {
  const { width, height } = box;
  const stencil: Stencil = { width, height, coverage: new Uint8Array(width * height), color: new Uint32Array(width * height), cellAligned: true };
  const refused = { stencil, ok: false, loss: 1 };
  const models = runs.map(run => textModel(run.text));
  if (models.some(model => !model)) return refused;
  const ascent = Math.max(...models.map(model => model!.source.ascent));
  const descent = Math.max(...models.map(model => model!.source.descent));
  const scale = height / (ascent + descent);
  const heights = models.map(model => Math.min(height, Math.max(5, Math.round((model!.source.ascent + model!.source.descent) * scale))));
  const minimums = models.map((model, i) => runs[i]!.emoji ? 5 : model!.minimum.width);
  const widths = models.map((model, i) => Math.max(minimums[i]!, Math.round(model!.width / model!.height * heights[i]!)));
  const gaps = runs.map(run => Math.max(run.gap, Math.round(height / 10) * run.gap));
  const total = () => widths.reduce((a, b) => a + b, 0) + gaps.reduce((a, b) => a + b, 0);
  while (total() > width) {
    let chosen = -1;
    for (let i = 0; i < widths.length; i++) {
      if (widths[i]! > minimums[i]! && (chosen < 0 || widths[i]! / minimums[i]! > widths[chosen]! / minimums[chosen]!)) chosen = i;
    }
    if (chosen >= 0) { widths[chosen]!--; continue; }
    chosen = gaps.findIndex((gap, i) => gap > runs[i]!.gap);
    if (chosen < 0) return refused;
    gaps[chosen]!--;
  }
  let x0 = Math.floor((width - total()) / 2);
  for (let i = 0; i < runs.length; i++) {
    x0 += gaps[i]!;
    const frame = { origin: { x: 0, y: 0 }, width: widths[i]!, height: heights[i]! };
    const fitted = gridText(runs[i]!.text, frame);
    if (fitted && !fitted.ok) return refused;
    const raster = fitted?.stencil ?? nativeText(runs[i]!.text, frame);
    if (!raster) return refused;
    const source = models[i]!.source;
    const y0 = Math.max(0, Math.min(height - frame.height, Math.round(ascent * scale - source.ascent / (source.ascent + source.descent) * frame.height)));
    for (let y = 0; y < raster.height; y++) for (let x = 0; x < raster.width; x++) {
      stencil.coverage[(y0 + y) * width + x0 + x] = raster.coverage[y * raster.width + x]!;
    }
    x0 += raster.width;
  }
  return { stencil, ok: true, loss: 0 };
}

export function gridText(text: string, box: { width: number; height: number }): TextGridResult | null {
  const key = `${text}\u0000${box.width}x${box.height}`;
  if (fittedTexts.has(key)) return fittedTexts.get(key)!;
  const result = fitText(text, box);
  fittedTexts.set(key, result);
  return result;
}

export function structureLoss(model: TextGridModel, stencil: Stencil): number {
  const ink = Uint8Array.from(stencil.coverage, value => value >= COVERAGE_ON ? 255 : 0);
  const topology = textTopology(ink, stencil.width, stencil.height);
  return Math.abs(topology.pieces - model.pieces) + Math.abs(topology.counters - model.counters)
    + Math.max(0, model.ends - Math.max(1, Math.floor(model.ends / 4)) - textStrokeEnds(ink, stencil.width, stencil.height));
}

function fitText(text: string, box: { width: number; height: number }): TextGridResult | null {
  const runs = textRuns(text);
  if (runs.length > 1 && runs.some(run => run.emoji)) return fitMixedText(runs, box);
  const model = textModel(text);
  if (!model) return null;
  if (model.emoji) {
    return fitEmojiDrawing(model.source.picture!, box);
  }
  // Once stems occupy several cells, the outline retains the font's curves without grid deformation.
  const stroke = 2 * model.radius * Math.min(box.width / model.width, box.height / model.height);
  if (stroke >= 1.5) return null;
  const fitted = fitTextGrid(model, box);
  if (!fitted || fitted.ok) return fitted;
  const frame = { origin: { x: 0, y: 0 }, ...box };
  // Lighter outlines can separate neighboring strokes before geometry is extracted.
  for (const weight of new Set([glyphWeight(text, box), ...GLYPH_WEIGHTS].filter(value => value <= 500))) {
    const reference = weight === 500 ? model : textModel(text, 0.0025, weight)!;
    const native = drawGlyph(text, frame, weight);
    if (!native) continue;
    const raw = native.coverage.slice();
    finishGlyph(native);
    if (structureLoss(reference, native) === 0) return { stencil: { ...native, cellAligned: true }, ok: true, loss: 0 };
    // Font antialiasing can hide a subcell stem; every alternative still passes the structure check.
    for (const threshold of [96, 160, 64]) {
      const candidate = { ...native, coverage: Uint8Array.from(raw, v => v >= threshold ? 255 : 0), cellAligned: true };
      finishGlyph(candidate);
      if (structureLoss(reference, candidate) === 0) return { stencil: candidate, ok: true, loss: 0 };
    }
    if (weight !== 500) {
      const alternative = fitTextGrid(reference, box);
      if (alternative?.ok) return alternative;
    }
  }
  return fitted;
}

/** Null leaves native-outline acceptance to the conservative bound and outline judge. */
export function gridTextFits(text: string, box: { width: number; height: number }): boolean | null {
  return gridText(text, box)?.ok ?? null;
}

/** Phase and weight changes retain native curves once stems have room for multiple cells. */
export function nativeText(text: string, box: StencilBox): Stencil | null {
  const key = `${text}\u0000${box.width}x${box.height}`;
  const known = nativeTexts.get(key);
  if (known) return known;
  const model = textModel(text), weight = glyphWeight(text, box);
  const lossOf = (stencil: Stencil): number => {
    if (!model) return 0;
    const topology = textTopology(Uint8Array.from(stencil.coverage, v => v >= COVERAGE_ON ? 1 : 0), stencil.width, stencil.height);
    return Math.abs(topology.pieces - model.outline.pieces) + Math.abs(topology.counters - model.outline.counters);
  };
  // The chosen weight, then lighter outlines, as drawn; only when none keeps the font's structure is
  // each repaired toward it where the grid broke it, the outline kept unrepaired first, so a repair
  // never trades a glyph's weight for a heavier one.
  const drawn: { stencil: Stencil; placement: GlyphPlacement; loss: number }[] = [];
  for (const w of [weight, ...[500, 400].filter(lighter => lighter < weight)]) {
    const placed = drawPlacedGlyph(text, box, w, 1, true);
    if (!placed) continue;
    finishGlyph(placed.stencil);
    drawn.push({ ...placed, loss: lossOf(placed.stencil) });
    if (drawn[drawn.length - 1]!.loss === 0) break;
  }
  if (!drawn.length) return null;
  // Cells finer than the reference can show counters it cannot, so only a coarser grid is repaired toward it.
  const judged = !!model && Math.min(box.width / model.source.width, box.height / model.source.height) < 1;
  if (model && judged && drawn.every(d => d.loss > 0)) {
    const kept = drawn.reduce((a, b) => b.loss < a.loss ? b : a);
    for (const d of [kept, ...drawn.filter(other => other !== kept)]) {
      const source = referenceOver(model.source, box, d.placement);
      const repaired = { ...d.stencil, coverage: d.stencil.coverage.slice() };
      restoreStructure(repaired, source, model.outline);
      const loss = lossOf(repaired);
      if (loss < d.loss) Object.assign(d, { stencil: repaired, loss });
      if (loss === 0) break;
    }
  }
  const best = drawn.reduce((a, b) => b.loss < a.loss ? b : a).stencil;
  nativeTexts.set(key, best);
  return best;
}

function rasterizeTextLine(text: string, box: StencilBox): Stencil | null {
  const minimum = measuredTextMinimum(text);
  if (minimum && (box.width < minimum.width || box.height < minimum.height)) return null;
  const grid = gridText(text, box);
  if (grid) return grid.ok ? grid.stencil : null;
  return nativeText(text, box);
}

/** Whole graphemes wrap into balanced rows when a single line cannot retain its structure. */
export function rasterizeText(text: string, box: StencilBox): Stencil | null {
  const single = rasterizeTextLine(text, box);
  if (single) return single;
  const chars = graphemes(normalizeTextPresentation(text));
  for (let capacity = chars.length - 1; capacity >= 1; capacity--) {
    const rows = wrapTextRows(chars.length, capacity, i => !chars[i]!.trim());
    if (rows.length < 2) continue;
    const gap = 2, height = Math.floor((box.height - gap * (rows.length - 1)) / rows.length);
    if (height < 1) break;
    const lines = rows.map(row => rasterizeTextLine(chars.slice(row.start, row.end).join(''), { ...box, height }));
    if (lines.some(line => !line)) continue;
    const coverage = new Uint8Array(box.width * box.height);
    const top = Math.floor((box.height - rows.length * height - gap * (rows.length - 1)) / 2);
    lines.forEach((line, i) => coverage.set(line!.coverage, (top + i * (height + gap)) * box.width));
    return { ...box, coverage, color: new Uint32Array(coverage.length), cellAligned: true };
  }
  return null;
}

/** Lettering made from connected line tiles uses font centerlines at every size. */
export function rasterizeStrokeText(text: string, box: StencilBox): Stencil | null {
  const key = `${text}\u0000${box.width}x${box.height}`;
  if (strokeTexts.has(key)) return strokeTexts.get(key)!;
  const chars = graphemes(normalizeTextPresentation(text));
  const glyphs = chars.map(char => {
    if (!char.trim()) return null;
    const model = textModel(char);
    if (!model) return null;
    const lines = model.source.picture ? emojiLineModel(model.source.picture) : model;
    return lines ? { model: lines, contour: !!model.source.picture, ideographic: /\p{Script=Han}/u.test(char), ascent: model.source.ascent, descent: model.source.descent, unitsPerPixel: model.source.unitsPerPixel } : null;
  });
  const result = glyphs.some((glyph, i) => !glyph && chars[i]!.trim()) ? null : fitStrokeText(glyphs, box);
  strokeTexts.set(key, result);
  return result;
}
