/** Whether a text drawn in a box still reads: the geometry verdict that fitting and the preview share. */
import { judgeDrawn, type GlyphVerdict } from './verdict';
import { glyphWeight } from './stroke';
import type { StencilBox } from '../box';
import { fontCache } from './fonts';
import { drawGlyph, textModel } from './glyph-draw';
import { gridText, measuredTextMinimum, nativeText, structureLoss } from './text-raster';

/** Resolution multiplier for the outline reference used by the shelf's legibility check. */
const JUDGE_SCALE = 4;

/** Fitting and preview share the same geometry verdict, kept per text and box. */
const survives = fontCache<string, GlyphVerdict>(256);

export function glyphSurvives(text: string, box: StencilBox): GlyphVerdict {
  const key = `${text}\u0000${box.width}x${box.height}`;
  const known = survives.get(key);
  if (known) return known;
  const verdict = judge(text, box);
  survives.set(key, verdict);
  return verdict;
}

/** What a region with no drawing surface can say: nothing, so the blanket floor the caller already
 *  found the region short of stands as it is. */
const UNMEASURED: GlyphVerdict = { separation: 0, density: 1, pieces: 0, wholePieces: 1, multiStroke: true, ok: false };

function judge(text: string, box: StencilBox): GlyphVerdict {
  const minimum = measuredTextMinimum(text);
  if (minimum && (box.width < minimum.width || box.height < minimum.height)) return UNMEASURED;
  const grid = gridText(text, box);
  if (grid) return { ...judgeDrawn(grid.stencil, grid.stencil, 1), ok: grid.ok };
  const flat = { origin: box.origin, width: box.width, height: box.height };
  const built = nativeText(text, flat);
  const weight = glyphWeight(text, flat);
  const truth = drawGlyph(
    text, { origin: box.origin, width: box.width * JUDGE_SCALE, height: box.height * JUDGE_SCALE },
    weight, JUDGE_SCALE,
  );
  if (!built || !truth) return UNMEASURED;
  const reading = judgeDrawn(built, truth, JUDGE_SCALE);
  const model = textModel(text);
  // A different native weight or phase can shift scanlines while retaining every structural feature.
  if (!reading.ok && model && structureLoss(model, built) === 0) reading.ok = true;
  return reading;
}
