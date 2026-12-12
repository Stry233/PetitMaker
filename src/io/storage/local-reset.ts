/**
 * Full local-data reset (Settings → "Local data"): wipe everything this origin
 * persists — BYOK API keys (localStorage record + the IndexedDB vault key),
 * the autosaved map, locale/zoom/agent preferences — then reload so the app
 * boots brand new (in-memory stores, timers, and transcripts all reset).
 *
 * A full origin wipe rather than a curated key list: a curated list silently
 * drifts the day someone adds a new persisted key, and "brand new startup" is
 * exactly localStorage.clear() semantics.
 */
import { deleteVault } from '../../platform/storage/vault';
import { deleteFigureCache } from '../../platform/storage/figure-cache';
import { closeStorage } from '../../platform/storage/storage-gate';
import { wipeBlueprintLibrary } from './blueprint-library';
import type { Autosave } from './autosave';

/** Each database the reset deletes, answering whether the browser confirmed it gone. */
const DATABASES: readonly (() => Promise<boolean>)[] = [
  () => deleteVault().then((how) => how === 'deleted', () => false),
  () => deleteFigureCache().then((how) => how === 'deleted', () => false),
  () => wipeBlueprintLibrary().catch(() => false),
];

/** Deletes every database, asking once more for those the browser refused or had not finished: a
 *  deletion waiting on another tab's connection completes as that tab lets go, and the second
 *  request then answers. Whether all of them are confirmed gone. */
async function deleteDatabases(): Promise<boolean> {
  let left = DATABASES;
  for (let round = 0; round < 2 && left.length > 0; round++) {
    const gone = await Promise.all(left.map((remove) => remove()));
    left = left.filter((_, i) => !gone[i]);
  }
  return left.length === 0;
}

/** The wipe half, separated from the reload so it is unit-testable. Storage is closed to this page
 *  first, so no module's owed write, page-hide flush or later change stores anything after the
 *  clear, whichever module it is. The owed autosave (its debounce, an in-flight compression) is
 *  cancelled and autosave suspended, and the blueprint library's wipe starts before storage is
 *  cleared, so no library write still under way lands after the clear. Resolves whether the browser
 *  confirmed every database deleted; storage stays closed either way, so a second call finishes the job. */
export async function wipeLocalData(autosave: Autosave): Promise<boolean> {
  closeStorage();
  autosave.clear();
  autosave.setSuspended(true);
  const databases = deleteDatabases();
  try {
    localStorage.clear();
  } catch {
    /* storage disabled — nothing persisted anyway */
  }
  try {
    sessionStorage.clear();
  } catch {
    /* ditto */
  }
  return databases;
}

/** Wipes, then reloads once everything is confirmed gone. False, with no reload, when a database
 *  could not be deleted: the page stays as it is and stores nothing more, and the reset can be run again. */
export async function resetAllLocalData(autosave: Autosave): Promise<boolean> {
  if (!(await wipeLocalData(autosave))) return false;
  window.location.reload();
  return true;
}
