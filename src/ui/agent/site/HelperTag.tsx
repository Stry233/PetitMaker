/*
 * A working helper's tag on the map, in the look of the card a map selection wears
 * (`chrome/on-map/card-plate.tsx`): its mark on the thumb, its name and what it is doing. It takes
 * no pointer input, so a long name wraps onto a second line before it is cut.
 */
import { motion, useReducedMotionConfig } from 'framer-motion';
import {
  CARD_NAME, CARD_NAME_MAX, CARD_NAME_WRAPPED, CARD_ROW, CARD_THUMB_GLYPH, CardPlate, Thumb,
} from '../../chrome/on-map/card-plate';
import { amplitude, framerMotion } from '../../design/motion';
import { font } from '../../design/styles';
import { INK } from '../../design/tokens';
import type { CalloutAimer } from '../../primitives/callout/CalloutOutline';
import { HelperMark } from '../glyphs/HelperMark';
import { text } from '../parts/text';
import type { SiteHelper } from './site';

/** The row's padding at its two round ends and the gap between its parts, in px. */
const ROW = { padStart: 6, padEnd: 18, gap: 10 } as const;

/** The tag grows into place from the point of its arrow, the one nearest its area, and shrinks back
 *  to it as it leaves; `aimer` is how its owner aims the arrow. */
export function HelperTag({ helper, aimer }: { helper: SiteHelper; aimer: CalloutAimer }) {
  const reduced = useReducedMotionConfig() === true;
  const small = 1 - amplitude('panel.tag.enter');
  return (
    <motion.div
      data-testid="helper-tag"
      initial={{ opacity: 0, scale: small }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: small, transition: framerMotion('surface.leave', reduced) }}
      transition={framerMotion('panel.tag.enter', reduced)}
      style={{ position: 'relative', width: 'max-content', color: INK, fontFamily: font.family }}
    >
      <CardPlate aimer={aimer} />
      <div data-tag-row style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: ROW.gap, height: CARD_ROW, padding: `0 ${ROW.padEnd}px 0 ${ROW.padStart}px`, width: 'max-content' }}>
        <Thumb glyph={<HelperMark ordinal={helper.ordinal} state={helper.state} size={CARD_THUMB_GLYPH} />} />
        <span data-card-title style={{ ...CARD_NAME, ...CARD_NAME_WRAPPED, maxWidth: `var(--title-max, ${CARD_NAME_MAX}px)`, overflow: 'hidden' }}>{helper.label}</span>
        <span data-testid="helper-tag-doing" style={{ ...text.note, flex: 'none', whiteSpace: 'nowrap' }}>{helper.doing}</span>
      </div>
    </motion.div>
  );
}
