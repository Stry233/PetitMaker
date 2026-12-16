/**
 * Says when the autosave is not being stored: as the fault arises on a page in view, and each time
 * the page comes back into view while it stands, since a save refused as the page was hidden was
 * said to nobody. The notice offers the map as a file where the edition exports one.
 */
import { showToast } from '../../platform/channels/toast-bus';
import { translate } from '../../i18n/context';
import type { TextKey } from '../../i18n/keys';
import type { AutosaveFault } from '../../io/storage/autosave';
import { commandControl, pressCommand } from '../commands/run';
import { autosave } from '../live/autosave';

const FAULT_COPY: Readonly<Record<AutosaveFault, TextKey>> = {
  unavailable: 'autosave.fault_unavailable',
  full: 'autosave.fault_full',
  refused: 'autosave.fault_refused',
  oversize: 'autosave.fault_oversize',
};

/** The command the notice offers beside its words. */
const EXPORT_COMMAND = 'app.export_json';

function say(fault: AutosaveFault): void {
  const text = translate(FAULT_COPY[fault]);
  const control = commandControl(EXPORT_COMMAND);
  if (control?.offered()) showToast(text, 'error', { label: translate(control.labelKey), run: () => pressCommand(EXPORT_COMMAND) });
  else showToast(text, 'error');
}

/** Installs the notice over the page's autosave; returns the stop. */
export function watchAutosaveFault(): () => void {
  const inView = (): boolean => document.visibilityState === 'visible';
  const offFault = autosave.onFault((fault) => { if (fault && inView()) say(fault); });
  const back = (): void => {
    const fault = autosave.fault();
    if (fault && inView()) say(fault);
  };
  document.addEventListener('visibilitychange', back);
  return () => { offFault(); document.removeEventListener('visibilitychange', back); };
}
