import type { CSSProperties, ReactNode } from 'react';
import { motion, useReducedMotionConfig } from 'framer-motion';
import { amplitude, framerMotion } from '../../design/motion';
import { STAGGERS } from '../../design/motion/durations';

/** A row arriving as a new entry of a list, `index` places into the list's stagger; where its list
 *  keeps leaving rows, it fades out. */
export function Arrive({ children, index = 0, testId, style }: { children: ReactNode; index?: number; testId?: string; style?: CSSProperties }) {
  const reduced = useReducedMotionConfig() === true;
  return (
    <motion.div
      data-testid={testId}
      initial={{ opacity: 0, y: amplitude('panel.row.enter') }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ ...framerMotion('panel.row.enter', reduced), delay: reduced ? 0 : index * STAGGERS.row }}
      style={style}
    >
      {children}
    </motion.div>
  );
}
