/**
 * The notice of a map another tab took over: a card in the middle of the paled page, in the form of
 * the windows that ask one question. Its words are its heading; the answer on the left opens the
 * window of maps and the one on the right edits the map here again. It is no window: nothing closes
 * it, it stands through the freeze of the page under it, and a window opened from it stands over it.
 */
import { useEffect, useRef, type CSSProperties } from 'react';
import { motion } from 'framer-motion';
import { pressCommand } from '../../../editor/commands/run';
import { useT } from '../../../i18n/context';
import { useLayoutShape } from '../../design/input-mode';
import { presence } from '../../design/motion';
import { useGlidingChromeScale, useViewportSize } from '../../design/scale';
import { z } from '../../design/styles';
import { cozyPanel } from '../../design/window-skin';
import { useChromeLayer } from '../../primitives/surface/chrome-layer';
import { standsFrozen } from '../../primitives/surface/freeze';
import { ConfirmationContent, confirmationCardStyle } from '../../primitives/window/ConfirmationContent';
import { NOTICE_CONTROL, useNoticeZoom } from '../notices/NoticeBar';
import { bandMaxWidth } from '../notices/toast-band';

const RESUME = 'map-paused-resume';
const LIBRARY = 'map-paused-library';

/** The card at its widest, in its own css px. */
const CARD_MAX = 460;
/** What an upright frame's right-hand column takes of the window's side, in chrome px: its round
 *  buttons, the margin outside them and the air inside. The card keeps as much clear on both sides. */
const UPRIGHT_COLUMN = 96;

const cardStyle: CSSProperties = {
  ...cozyPanel, ...confirmationCardStyle, zIndex: z.notice, boxSizing: 'border-box', top: '50%', left: '50%', pointerEvents: 'auto',
};

export function PausedNotice() {
  const t = useT();
  const zoom = useNoticeZoom();
  const ratio = useGlidingChromeScale() / zoom;
  const upright = useLayoutShape() === 'portrait';
  const width = useViewportSize().w;
  const layer = useChromeLayer({ control: NOTICE_CONTROL });
  // Inside the upright frame's side margins and off a docked panel's strip, as the band's notices are;
  // upright, clear of the right-hand column as well.
  const room = upright ? `${width / zoom - 2 * UPRIGHT_COLUMN * ratio}px` : bandMaxWidth(width, zoom, ratio, upright);
  // The page under the cover takes no input and the command door refuses what acts on the map
  // (`editor/commands/commands.ts:commandApplies`); the keyboard starts at the answer that edits here.
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => { notice.current?.querySelector<HTMLElement>(`[data-testid="${RESUME}"]`)?.focus({ preventScroll: true }); }, []);
  return (
    <motion.div ref={notice} role="alert" data-testid="map-paused-notice" {...standsFrozen()}
      style={{ ...layer, ...cardStyle, width: `min(${CARD_MAX}px, ${room})` }}
      {...presence('surface.arrive', { opacity: 0, scale: 0.96 }, { hold: { x: '-50%', y: '-50%' } })}>
      <ConfirmationContent title={t('maps.paused')} cancelLabel={t('modal.new_title')} confirmLabel={t('maps.paused_resume')}
        cancelTestId={LIBRARY} confirmTestId={RESUME} onCancel={() => pressCommand('maps.library')} onConfirm={() => pressCommand('maps.resume')} />
    </motion.div>
  );
}
