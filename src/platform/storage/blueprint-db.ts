/**
 * The blueprint library's records in IndexedDB, one value per id by structured clone. The store
 * holds values as it was handed them; the library admits what it reads. Every operation waits for the
 * database however slowly it answers; a read or a write the store cannot serve rejects, so a save
 * never claims to have stuck when it did not and a library that could not be read is never taken for
 * an empty one.
 */
import { BROWSER_DATABASES } from './prefs';
import { idbStore, type IdbRemoval } from './idb-store';

const STORE = 'v';
const db = idbStore(BROWSER_DATABASES.blueprints, STORE, 4000);

/** Every stored value under its key, in no particular order; rejects when the store cannot be read. */
export function readBlueprintDb(): Promise<(readonly [id: string, value: unknown])[]> {
  return db.run<(readonly [string, unknown])[]>((idb, done, fail) => {
    const store = idb.transaction(STORE, 'readonly').objectStore(STORE);
    // Both requests read one transaction in key order, and the second answers after the first.
    const keys = store.getAllKeys();
    const values = store.getAll();
    keys.onerror = values.onerror = fail;
    values.onsuccess = () => done(keys.result.map((key, i) => [String(key), values.result[i] as unknown] as const));
  });
}

function commit(work: (store: IDBObjectStore) => void): Promise<void> {
  return db.run<void>((idb, done, fail) => {
    const tx = idb.transaction(STORE, 'readwrite');
    work(tx.objectStore(STORE));
    tx.oncomplete = () => done();
    tx.onerror = tx.onabort = fail;
  });
}

export function writeBlueprintDb(id: string, value: unknown): Promise<void> {
  return commit((store) => { store.put(value, id); });
}

/** Stores every value under its id in one transaction: all of them or none. */
export function writeBlueprintsDb(values: readonly (readonly [id: string, value: unknown])[]): Promise<void> {
  return commit((store) => { for (const [id, value] of values) store.put(value, id); });
}

export function removeBlueprintDb(ids: readonly string[]): Promise<void> {
  return commit((store) => { for (const id of ids) store.delete(id); });
}

/** Deletes the database and says how that ended. */
export const deleteBlueprintDb = (): Promise<IdbRemoval> => db.remove();
