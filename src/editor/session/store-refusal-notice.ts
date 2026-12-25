/**
 * Says when a host's storage did not take a planet of My planets after the save was answered as
 * stored: such a storage answers later than the call (`platform/storage/prefs.ts:onStoreRefusal`), so
 * the planet stands in the page's memory only. The words are those a refused planet save is told with.
 */
import { showToast } from '../../platform/channels/toast-bus';
import { PREFS, onStoreRefusal } from '../../platform/storage/prefs';
import { translate } from '../../i18n/context';
import { keptCopy } from '../../i18n/terms/host-copy';

/** Installs the notice; returns the stop. */
export function watchStoreRefusal(): () => void {
  return onStoreRefusal((_how, key) => { if (key === PREFS.customPlanets.key) showToast(translate(keptCopy('planet.save_failed')), 'error'); });
}
