import { AnimatePresence, motion } from 'framer-motion';
import { useT } from '../../../../i18n/context';
import type { MapReview } from '../../../../pipelines/moderation';
import { Spinner } from '../../../primitives/marks/Spinner';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { Disclosure } from '../../../primitives/controls/Disclosure';
import { useTransition } from '../../../design/motion/use-motion';
import { skin } from '../../../design/window-skin';
import { roleFont } from '../../../design/text-weight';

/** The map check's line in an export window: it unfolds as the check starts or a verdict that holds
 *  the export arrives, folds away once the check passes, and fades the verdict in over the wait. */
export function MapReviewStatus({ result, pending, onRetry }: { result: MapReview | null; pending: boolean; onRetry: () => void }) {
  const t = useT();
  const crossfade = useTransition('notice.crossfade');
  const shown = pending || (result !== null && result.status !== 'clear');
  const state = pending ? 'checking' : result?.status === 'blocked' ? 'blocked' : 'unavailable';
  return <AnimatePresence initial={false}>
    {shown && <Disclosure key="map-check">
      <div role="status" aria-live="polite" style={{ ...roleFont('note'), color: skin.ink, lineHeight: 1.5, padding: '12px 0', position: 'relative' }}>
        <AnimatePresence initial={false} mode="popLayout">
          <motion.div key={state} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={crossfade}>
            {state === 'checking' ? <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Spinner size={18} />{t('export.map_check.checking')}</span>
              : <>{t(state === 'blocked' ? 'export.map_check.blocked' : 'export.map_check.unavailable')}
                <ActionButton appearance="secondary" onClick={onRetry} style={{ marginTop: 8, display: 'block' }}>{t('export.review.retry')}</ActionButton></>}
          </motion.div>
        </AnimatePresence>
      </div>
    </Disclosure>}
  </AnimatePresence>;
}
