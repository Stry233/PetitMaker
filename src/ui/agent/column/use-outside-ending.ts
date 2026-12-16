/**
 * Says why the connection to an agent outside the app ended, which it does only where the user did not
 * end it, and puts the ending down: the panel is back on what stood before the connection, which shows nothing of it.
 */
import { useEffect } from 'react';

import type { LinkState } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import { showToast } from '../../../platform/channels/toast-bus';

export function useOutsideEnding(link: LinkState, putDown: () => void): void {
  const t = useT();
  useEffect(() => {
    if (link.phase !== 'ended') return;
    showToast(t(link.why === 'replaced' ? 'agent.outside_ended_replaced' : 'agent.outside_ended_gone'), 'warning');
    putDown();
  }, [link, putDown, t]);
}
