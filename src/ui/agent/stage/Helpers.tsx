import { AnimatePresence, motion } from 'framer-motion';
import type { JobHelper } from '../derive/helpers';
import { HelperPill } from '../parts/HelperPill';
import { POP } from '../parts/pop';

/** How far apart side-by-side helpers' loops stand, in seconds a place. */
const PHASE_STEP = 0.37;

/** The job's helpers, one pill each. */
export function Helpers({ helpers, onOpen }: { helpers: readonly JobHelper[]; onOpen(callId: string): void }) {
  if (helpers.length === 0) return null;
  return (
    <div data-testid="stage-helpers" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
      <AnimatePresence initial={false}>
        {helpers.map((helper) => (
          <motion.div key={helper.callId} {...POP} style={{ minWidth: 0, display: 'flex' }}>
            <HelperPill helper={helper} testId="stage-helper" phase={helper.ordinal * PHASE_STEP} style={{ flex: 1, display: 'flex' }} onOpen={onOpen} />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
