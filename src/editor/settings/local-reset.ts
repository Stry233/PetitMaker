// Settings, Local data: the full reset over the page's one autosave (`io/storage/local-reset.ts`).
import { resetAllLocalData } from '../../io/storage/local-reset';
import { autosave } from '../live/autosave';

/** Wipes everything this origin keeps and reloads the page; false, with no reload, when the browser
 *  could not delete all of it. */
export function resetLocalData(): Promise<boolean> {
  return resetAllLocalData(autosave);
}
