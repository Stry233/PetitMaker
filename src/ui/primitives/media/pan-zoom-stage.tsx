/*
 * The parts a `usePanZoom` stage draws over its picture: the hairline outline, painted after the
 * picture so it reads all the way round a panned or zoomed view, and the transient reset hint.
 */
import type { CSSProperties } from 'react';
import { framerMotion } from '../../design/motion';
import { AnimatePresence, motion } from 'framer-motion';
import { font, radii } from '../../design/styles';
import { roleFont } from '../../design/text-weight';
import { skin } from '../../design/window-skin';

/** A sibling overlay rather than the stage's own box-shadow, which would paint under the picture. */
export const stageOutline: CSSProperties = { position: 'absolute', inset: 0, borderRadius: radii.lg, boxShadow: `inset 0 0 0 1.5px ${skin.line}`, pointerEvents: 'none' };

/** A pill of words standing on the stage's picture: the reset hint's look, without its place. */
export const stagePill: CSSProperties = { ...roleFont('caption'), color: skin.plateInk, background: skin.plate, borderRadius: radii.pill, padding: '2px 10px', whiteSpace: 'nowrap', pointerEvents: 'none', fontFamily: font.family };
const hintPill: CSSProperties = { position: 'absolute', bottom: 8, left: '50%', transform: 'translateX(-50%)', ...stagePill };

/** Hidden at rest; shown once the view has moved, until a quiet spell or a reset. */
export function PanZoomResetHint({ show, label }: { show: boolean; label: string }) {
  return (
    <AnimatePresence>
      {show && (
        <motion.div key="reset-hint" style={hintPill}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={framerMotion('control.fade')} exit={{ opacity: 0, transition: framerMotion('surface.leave') }}>
          {label}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
