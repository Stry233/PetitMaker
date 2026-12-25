import type { CSSProperties, ReactNode } from 'react';
import { motion, useReducedMotionConfig } from 'framer-motion';
import { framerMotion } from '../../design/motion';
import { MUTED, PLATE, PLATE_INK } from '../../design/tokens';
import { Pill } from '../../primitives/controls/Pill';
import { nest } from '../panel-skin';
import { FIGURES, text } from '../parts/text';
import { FIELD_RADIUS, WELL_PAD } from './metrics';

/** The side of a row's leading glyph, in px. */
export const ROW_GLYPH = 15;

/** A row's plate above the text, which every row of the capsule stands on. */
export const ROW_PLATE: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 8, flex: '0 0 auto',
  background: PLATE, borderRadius: nest(FIELD_RADIUS, WELL_PAD),
};

const ROW_STYLE: CSSProperties = { ...ROW_PLATE, padding: '4px 4px 4px 12px' };

const GLYPH_STYLE: CSSProperties = { color: MUTED, display: 'grid', flex: '0 0 auto' };

const WORDS_STYLE: CSSProperties = { ...text.note, ...FIGURES, color: PLATE_INK, flex: 1, minWidth: 0, overflowWrap: 'anywhere' };

/**
 * What goes with the words, as a row above the text inside the field's capsule: a glyph, one sentence
 * that wraps as it needs, and the pill that takes the thing back. The foot's glide makes and takes the
 * row's room; the row's own motion is its pill fading where it stands.
 */
export function FieldRow({ testId, glyph, pill, children, ...attrs }: {
  testId: string;
  glyph: ReactNode;
  /** The way to take the row's thing back; absent, the row only states it. `away` keeps the pill's
   *  place in the row while the thing cannot be taken back: it fades out and takes no press. */
  pill?: { label: string; testId: string; act(): void; away?: boolean };
  children: ReactNode;
} & { [attr: `data-${string}`]: string | number }) {
  const reduced = useReducedMotionConfig() === true;
  const away = pill?.away === true;
  const seat: CSSProperties = { display: 'inline-flex', flex: 'none', pointerEvents: away ? 'none' : 'auto' };
  return (
    <div {...attrs} data-testid={testId} style={ROW_STYLE}>
      <span style={GLYPH_STYLE}>{glyph}</span>
      <span style={WORDS_STYLE}>{children}</span>
      {pill && (
        // Framer carries the fade: the field's morph holds every CSS transition inside it still while it measures.
        <motion.span aria-hidden={away || undefined} style={seat} initial={false} animate={{ opacity: away ? 0 : 1 }} transition={framerMotion('panel.repaint', reduced)}>
          <Pill on="plate" data-testid={pill.testId} {...(away ? { tabIndex: -1 } : {})} onClick={() => { if (!away) pill.act(); }}>{pill.label}</Pill>
        </motion.span>
      )}
    </div>
  );
}
