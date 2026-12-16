/**
 * The faces glyph and text stencils are drawn in: when they are ready, how they are fetched, and the
 * caches of what was drawn with them, which empty together when a face arrives.
 */
import { GLYPH_WEIGHTS } from './stroke';
import { stencilBrowser } from '../stencil-browser';
import { boundedMap, type BoundedMap } from '../../../../core/base/bounded-map';
import { CJK_FACE, LATIN_FACE } from '../../../../assets/fonts/family';

/** Shipped Latin and CJK faces stabilize ordinary glyph geometry; uncovered scripts and emoji use system fonts. */
export const GLYPH_FONT_STACK = `'${LATIN_FACE}', '${CJK_FACE}', sans-serif`;
/** The shipped faces a glyph is measured in, each quoted for a CSS font shorthand. */
const GLYPH_FACES = [`'${LATIN_FACE}'`, `'${CJK_FACE}'`];

/** Every cache of something drawn or measured with the faces, one per stage that keeps one. */
const fontCaches: { clear(): void }[] = [];

/** A cache of at most `max` things drawn or measured with the faces. A face that arrives later would
 *  draw them differently, so every such cache empties when one does (`ensureGlyphFonts`). */
export function fontCache<K, V>(max: number): BoundedMap<K, V> {
  const cache = boundedMap<K, V>(max);
  fontCaches.push(cache);
  return cache;
}

export function glyphFontsReady(text: string): boolean {
  const fonts = stencilBrowser()?.fonts();
  return !fonts?.check || GLYPH_WEIGHTS.every(weight =>
    GLYPH_FACES.every(face => fonts.check(`${weight} 16px ${face}`, text)));
}

/**
 * Have the browser fetch the faces before anything is drawn with them.
 *
 * A canvas does not wait: `ctx.font` names a family, and if that family's file has not arrived the
 * text is drawn in the fallback and read back as a different letter, silently. The boot warms one
 * weight per family, so a stencil asking for another has to say so.
 */
export async function ensureGlyphFonts(text = '', weight?: number): Promise<void> {
  const fonts = stencilBrowser()?.fonts();
  if (!fonts?.load) return;
  const weights = weight === undefined ? GLYPH_WEIGHTS : [weight];
  const changed = weights.some(w => !fonts.check?.(`${w} 16px ${GLYPH_FONT_STACK}`, text));
  await Promise.all(weights.flatMap(w => GLYPH_FACES.map(face =>
    fonts.load(`${w} 16px ${face}`, text).catch(() => undefined))));
  if (changed) for (const cache of fontCaches) cache.clear();
}
