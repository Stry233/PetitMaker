/*
 * The step glyphs as a sprite: one hidden sheet of symbols per page and a still glyph that points into
 * it. A glyph that plays its loop is drawn inline instead (`AnimatedGlyph.tsx`).
 */
import { GLYPH_MARKUP, type GlyphId } from './symbols';

const symbolId = (id: GlyphId): string => `step-glyph-${id}`;

const SHEET = (Object.entries(GLYPH_MARKUP) as [GlyphId, string][])
  .map(([id, inner]) => `<symbol id="${symbolId(id)}" viewBox="0 0 24 24">${inner}</symbol>`)
  .join('');

/** Zero-sized, not `display: none`: Chrome drops a mask whose own svg is not rendered, and the knockouts with it. */
const SHEET_STYLE = { position: 'absolute', overflow: 'hidden', pointerEvents: 'none' } as const;

/** Mounts the hidden sheet of symbols, once per page. */
export function GlyphSprite() {
  return <svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style={SHEET_STYLE} aria-hidden="true" dangerouslySetInnerHTML={{ __html: SHEET }} />;
}

/** One still glyph, `size` CSS px a side, in the caller's `color`. */
export function Glyph({ id, size = 15 }: { id: GlyphId; size?: number }) {
  return (
    <svg width={size} height={size} aria-hidden="true">
      <use href={`#${symbolId(id)}`} />
    </svg>
  );
}
