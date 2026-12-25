/**
 * The local data reset (Settings, Local data): removes everything this app stored in the browser,
 * its provider keys with the vault key, the stored maps, its preferences, then reloads so the app
 * starts as new (in-memory stores, timers and transcripts with it).
 *
 * It removes what is the app's and nothing else: the databases it names and every storage key
 * under its own prefixes (`platform/storage/prefs.ts:removeOwnStorage`). An origin can be shared
 * with other tools, whose data is not this app's to erase; and a key cannot escape the reset by
 * being new, since every key of the registry begins with one of those prefixes.
 */
import { deleteVault } from '../../platform/storage/vault';
import { deleteFigureCache } from '../../platform/storage/figure-cache';
import { closeStorage } from '../../platform/storage/storage-gate';
import { ownStorageSettled, removeOwnStorage } from '../../platform/storage/prefs';
import { deleteMapsDb } from '../../platform/storage/maps-db';
import { wipeBlueprintLibrary } from './blueprint-library';
import { wipeMapLibrary } from './maps/map-library';
import type { Autosave } from './autosave';

/** Each database the reset deletes, answering whether the browser confirmed it gone. */
const DATABASES: readonly (() => Promise<boolean>)[] = [
  () => deleteVault().then((how) => how === 'deleted', () => false),
  () => deleteFigureCache().then((how) => how === 'deleted', () => false),
  () => wipeBlueprintLibrary().catch(() => false),
  // The library's wipe ends its owed writes; the database is deleted whichever backend the page keeps its maps in.
  () => wipeMapLibrary().then((gone) => gone && deleteMapsDb().then((how) => how === 'deleted'), () => false),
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
 *  cancelled and autosave suspended, and the blueprint library's and the map library's wipes start
 *  before storage is cleared, so no library write still under way lands after the clear. Resolves whether the browser
 *  confirmed every database deleted; storage stays closed either way, so a second call finishes the job. */
export async function wipeLocalData(autosave: Autosave): Promise<boolean> {
  closeStorage();
  autosave.clear();
  autosave.setSuspended(true);
  const databases = deleteDatabases();
  removeOwnStorage();
  // A host's storage answers a removal later than the call; the browser's has removed as the call returns.
  const keys = ownStorageSettled();
  return (await databases) && (await keys);
}

/** Wipes, then reloads once everything is confirmed gone. False, with no reload, when a database
 *  could not be deleted: the page stays as it is and stores nothing more, and the reset can be run again. */
export async function resetAllLocalData(autosave: Autosave): Promise<boolean> {
  if (!(await wipeLocalData(autosave))) return false;
  window.location.reload();
  return true;
}
