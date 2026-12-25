/**
 * The lines that say where the app's data is kept, as a page reads them: in a browser, the lines that
 * name the browser's storage; where a host's container keeps the data
 * (`platform/storage/prefs.ts:keptByHost`), their forms that name no browser. A client of that host
 * old enough to keep its data in the browser reads the browser's lines.
 */
import { keptByHost, prefStorageAvailable } from '../../platform/storage/prefs';
import type { I18nKey } from '../keys';

/** Each line that names the browser's storage, with its form for a page whose host keeps the data. */
const HOST_FORMS = {
  'autosave.fault_full': 'autosave.fault_host_full',
  'autosave.fault_refused': 'autosave.fault_host_refused',
  'autosave.fault_unavailable': 'autosave.fault_host_unavailable',
  'planet.save_failed': 'planet.save_failed_host',
  'blueprint.write_failed': 'blueprint.write_failed_host',
  'blueprint.import_storage_failed': 'blueprint.import_storage_failed_host',
  'modal.settings_reset_warn': 'modal.settings_reset_warn_host',
  'modal.settings_reset_unfinished': 'modal.settings_reset_unfinished_host',
} as const satisfies Partial<Record<I18nKey, I18nKey>>;

/** A line that has a form for a host's storage. */
export type KeptCopyKey = keyof typeof HOST_FORMS;

/** `key` where the browser keeps the data, its host form where a host's container does. */
export function keptCopy(key: KeptCopyKey): I18nKey {
  return keptByHost() ? HOST_FORMS[key] : key;
}

/** The line Local data shows when it could not erase everything: where the host's container keeps the
 *  data and its storage cannot be used in this visit, what it holds is out of the page's reach, and
 *  erasing again cannot finish it. */
export function resetUnfinishedCopy(): I18nKey {
  return keptByHost() && !prefStorageAvailable() ? 'modal.settings_reset_unreachable_host' : keptCopy('modal.settings_reset_unfinished');
}
