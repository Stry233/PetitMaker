/**
 * Says when the autosave is not being stored: as the fault arises on a page in view, and each time
 * the page comes back into view while it stands, since a save refused as the page was hidden was
 * said to nobody. The notice offers the map as a file where the edition exports one.
 */
import { showToast } from '../../platform/channels/toast-bus';
import { translate } from '../../i18n/context';
import { keptCopy, type KeptCopyKey } from '../../i18n/terms/host-copy';
import type { TextKey } from '../../i18n/keys';
import type { AutosaveFault } from '../../io/storage/autosave';
import { commandControl, pressCommand } from '../commands/run';
import { autosave } from '../live/autosave';

/** The lines of a save the store did not take, which name where the data is kept (`keptCopy`). */
const STORE_FAULT_COPY: Readonly<Record<Exclude<AutosaveFault, 'oversize'>, KeptCopyKey>> = {
  unavailable: 'autosave.fault_unavailable',
  full: 'autosave.fault_full',
  refused: 'autosave.fault_refused',
};
const faultCopy = (fault: AutosaveFault): TextKey => (fault === 'oversize' ? 'autosave.fault_oversize' : keptCopy(STORE_FAULT_COPY[fault]));

/** The command the notice offers beside its words. */
const EXPORT_COMMAND = 'app.export_json';

function say(fault: AutosaveFault): void {
  const text = translate(faultCopy(fault));
  const control = commandControl(EXPORT_COMMAND);
  if (control?.offered()) showToast(text, 'error', { label: translate(control.labelKey), run: () => pressCommand(EXPORT_COMMAND), shelf: true });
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
