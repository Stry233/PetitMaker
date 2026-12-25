/**
 * A notice for a visitor whose browser is an app's built-in view or an engine older than the CSS
 * zoom the interface is measured against (`io/storage/browser-notice-facts.ts:browserNoticeDue`). Both
 * readings are guesses, so the notice only informs: nothing is blocked, and the dismissal is remembered.
 */
import { useState } from 'react';
import { useT } from '../../../i18n/context';
import { browserNoticeDue } from '../../../io/storage/browser-notice-facts';
import { rememberBrowserNoticeSeen } from '../../../editor/greetings/visit-marks';
import { activeTarget } from '../../../platform/build/deploy-targets';
import { useLayoutShape } from '../../design/input-mode';
import { NoticeShelf, ShelfFace, ShelfLink, ShelfPill } from '../notices/NoticeShelf';
import { BROWSER_SHELF_DEPTH_VAR } from '../notices/toast-band';

export function UnsupportedBrowserNotice() {
  const t = useT();
  const [show, setShow] = useState(browserNoticeDue);
  const downloads = activeTarget().browserDownloads;
  const upright = useLayoutShape() === 'portrait';
  // Upright the two links share a row and the answer takes one of its own under them.
  const half = upright ? { flex: '1 1 0' } : undefined;

  // The shelf stands until the answered notice has left it.
  const [standing, setStanding] = useState(show);

  const dismiss = () => { rememberBrowserNoticeSeen(); setShow(false); };

  if (!standing) return null;
  // It holds the lower edge until it is answered; the notices that come and go stand over it.
  return (
    <NoticeShelf data-testid="browser-notice-shelf" depthVar={BROWSER_SHELF_DEPTH_VAR} onEmptied={() => setStanding(false)} items={show ? [{
      id: 'browser', role: 'status',
      face: (
        <ShelfFace data-testid="unsupported-browser-notice" title={t('browser.unsupported_title')} text={t('browser.unsupported_body')}>
          <ShelfLink href={downloads.chrome} style={half}>{t('browser.get_chrome')} ↗</ShelfLink>
          <ShelfLink href={downloads.firefox} style={half}>{t('browser.get_firefox')} ↗</ShelfLink>
          <ShelfPill answer style={upright ? { flex: '1 0 100%' } : undefined} onClick={dismiss}>{t('browser.dismiss')}</ShelfPill>
        </ShelfFace>
      ),
    }] : []} />
  );
}
