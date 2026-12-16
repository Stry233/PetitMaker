// Where the page-wide blueprint library is stored: its records in IndexedDB, each admitted by the
// file codec's record rules on read, and its folder list and order in prefs.
import { admitBlueprintRecord, storedBlueprintRecord, type BlueprintRecord } from '../blueprint';
import { deleteBlueprintDb, readBlueprintDb, removeBlueprintDb, writeBlueprintDb, writeBlueprintsDb } from '../../platform/storage/blueprint-db';
import { readPref, writePref } from '../../platform/storage/prefs';
import type { BlueprintBackend, BlueprintLists, StoredBlueprints } from './blueprint-library';

export const PREF_LISTS: BlueprintLists = {
  folders: { read: () => [...readPref('blueprintFolders')], write: (names) => writePref('blueprintFolders', names) },
  order: { read: () => [...readPref('blueprintOrder')], write: (ids) => writePref('blueprintOrder', ids) },
};

/** Stored values as a backend reads them: each admitted by the file codec's record rules under the
 *  key it is stored at, and the keys of those the rules refuse. */
export function readStoredBlueprints(stored: Iterable<readonly [id: string, value: unknown]>): StoredBlueprints {
  const records: BlueprintRecord[] = [];
  const refused: string[] = [];
  for (const [id, value] of stored) {
    const r = admitBlueprintRecord(value);
    if (r && r.id === id) records.push(r); else refused.push(id);
  }
  return { records, refused };
}

export const idbBackend: BlueprintBackend = {
  all: async () => readStoredBlueprints(await readBlueprintDb()),
  put: (r) => writeBlueprintDb(r.id, storedBlueprintRecord(r)),
  putAll: (records) => writeBlueprintsDb(records.map((r) => [r.id, storedBlueprintRecord(r)])),
  remove: (ids) => removeBlueprintDb(ids),
  clear: async () => {
    const how = await deleteBlueprintDb();
    if (how !== 'deleted') throw new Error(`blueprint database deletion ${how}`);
  },
};
