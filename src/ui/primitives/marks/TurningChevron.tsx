/** The chevron of a control that opens a list or a fold, turned over while what it opens stands open. */
import { motion } from 'framer-motion';
import { framerMotion } from '../../design/motion';
import { MUTED } from '../../design/tokens';
import { ChevronIcon } from './line-glyphs';

export function TurningChevron({ open, size = 13 }: { open: boolean; size?: number }) {
  return (
    <motion.span aria-hidden animate={{ rotate: open ? 180 : 0 }} transition={framerMotion('surface.arrive')}
      style={{ display: 'flex', color: MUTED, flex: 'none' }}>
      <ChevronIcon size={size} />
    </motion.span>
  );
}
