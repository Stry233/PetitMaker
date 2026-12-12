/*
 * A step glyph that moves while its step or state lasts. At rest it is the drawing `Glyph` shows;
 * while `active` its named parts loop, and when `active` ends the round in hand plays on to its last
 * frame, which is the still drawing. A glyph without a loop (`motions.ts`) never moves.
 */
import { useId, useMemo, useRef } from 'react';
import { GLYPH_LOOPS } from './motions';
import { GLYPH_MARKUP, MASK_HEAD, type GlyphId } from './symbols';
import { useLoop } from './use-loop';

/** The drawing inline, so each copy's parts move on their own; its mask ids are made unique to the copy. */
function InlineGlyph({ id, active, size }: { id: GlyphId; active: boolean; size: number }) {
  const svg = useRef<SVGSVGElement>(null);
  const copy = useId().replace(/[^a-zA-Z0-9]/g, '');
  const inner = useMemo(() => `<svg viewBox="0 0 24 24"><g data-p="all">${GLYPH_MARKUP[id].split(MASK_HEAD).join(`${MASK_HEAD}${copy}-`)}</g></svg>`, [id, copy]);
  useLoop(svg, active ? GLYPH_LOOPS[id] : undefined);
  return <svg ref={svg} width={size} height={size} aria-hidden="true" dangerouslySetInnerHTML={{ __html: inner }} />;
}

/** One glyph, `size` CSS px a side, in the caller's `color`, playing its loop while `active`. */
export function AnimatedGlyph({ id, active, size = 15 }: { id: GlyphId; active: boolean; size?: number }) {
  // Keyed by id: another glyph is another drawing, and a loop never carries over to it.
  return <InlineGlyph key={id} id={id} active={active} size={size} />;
}
