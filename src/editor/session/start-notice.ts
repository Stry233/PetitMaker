/**
 * Says when a start left the empty map on screen because the saved maps did not open: they did not
 * answer in time, or reading them failed. The notice offers the Maps window, which reads them again.
 * Nothing is said where the edition has no such window.
 */
import { showToast } from '../../platform/channels/toast-bus';
import { translate } from '../../i18n/context';
import { commandControl, pressCommand } from '../commands/run';
import { onStartUnread } from '../opening/tab-start';

/** The command the notice offers beside its words. */
const MAPS_COMMAND = 'maps.library';

/** Installs the notice over the page's starts; returns the stop. */
export function watchStartUnread(): () => void {
  return onStartUnread(() => {
    const control = commandControl(MAPS_COMMAND);
    if (!control?.offered()) return;
    showToast(translate('maps.start_unread'), 'error', { label: translate(control.labelKey), run: () => pressCommand(MAPS_COMMAND), shelf: true });
  });
}
