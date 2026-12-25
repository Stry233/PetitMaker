/**
 * The blueprint library's records in IndexedDB, one value per id by structured clone. The store
 * holds values as it was handed them; the library admits what it reads. Every operation waits for the
 * database however slowly it answers; a read or a write the store cannot serve rejects, so a save
 * never claims to have stuck when it did not and a library that could not be read is never taken for
 * an empty one. Where a host keeps the page's data in its own storage (`prefs.ts:hostKeyStore`) each
 * record is one key there, as JSON text, and several records stored together are stored one by one;
 * a record an earlier package kept in the browser that the host's storage does not hold yet is read
 * from the browser's database, where deleting it deletes it too (`leaveInBrowser`).
 */
import { answeredWithin } from '../async/answered-within';
import { BROWSER_DATABASES, hostKeyStore, type KeyStore } from './prefs';
import { idbStore, type IdbRemoval } from './idb-store';
import { storageOpen } from './storage-gate';

const STORE = 'v';
const DEADLINE_MS = 4000;
const db = idbStore(BROWSER_DATABASES.blueprints, STORE, DEADLINE_MS);

/** The prefix of a record's key in a host's storage, before its id. */
export const BLUEPRINT_KEY_PREFIX = 'petit-planet-blueprint:';

type Stored = (readonly [id: string, value: unknown])[];

/** The records of the browser's database this opening's carry-over left there, by id. */
let left = new Map<string, unknown>();

/** Names the records the carry-over read from the browser's database and left there, which the
 *  library shows where the host's storage holds no record of the same id. */
export function leaveInBrowser(records: Stored): void {
  left = new Map(records);
}

/** The records the host's storage holds, then those left in the browser under other ids. */
function readKept(store: KeyStore): Stored {
  const held = readHost(store);
  const ids = new Set(held.map(([id]) => id));
  return [...held, ...[...left].filter(([id]) => !ids.has(id))];
}

/** Every record in the host's store; a text that is not JSON is handed over as it is, for the library to keep untouched. */
function readHost(store: KeyStore): Stored {
  const found: [string, unknown][] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    const text = key?.startsWith(BLUEPRINT_KEY_PREFIX) ? store.getItem(key) : null;
    if (!key || text === null) continue;
    let value: unknown = text;
    try { value = JSON.parse(text); } catch { /* kept as the text it is */ }
    found.push([key.slice(BLUEPRINT_KEY_PREFIX.length), value]);
  }
  return found;
}

async function writeHost(store: KeyStore, values: Stored): Promise<void> {
  if (!storageOpen()) throw new Error('storage is closed');
  const keys = values.map(([id]) => BLUEPRINT_KEY_PREFIX + id);
  values.forEach(([, value], i) => store.setItem(keys[i]!, JSON.stringify(value)));
  if (((await store.confirmed?.(keys)) ?? 'stored') !== 'stored') throw new Error('the host storage did not take the blueprint');
  // The browser's copy of a record the host's storage now holds goes, so the earlier database empties;
  // one that cannot go yet stays behind the host's, which reads first.
  const browser = values.map(([id]) => id).filter((id) => left.has(id));
  if (browser.length === 0) return;
  try {
    await answeredWithin(deleteBrowserRecords(browser), DEADLINE_MS);
    for (const id of browser) left.delete(id);
  } catch { /* the database stays as it was, read behind the host's storage */ }
}

async function removeHost(store: KeyStore, ids: readonly string[]): Promise<void> {
  const keys = ids.map((id) => BLUEPRINT_KEY_PREFIX + id);
  for (const key of keys) store.removeItem(key);
  // Asked of these keys alone: another key's write the store did not take says nothing of them.
  if (((await store.confirmed?.(keys)) ?? 'stored') !== 'stored') throw new Error('the host storage did not remove the blueprint');
}

/** The records an earlier build of a host's package kept in the browser's database, for the one
 *  carry-over into the host's storage; none in a browser without IndexedDB, and rejects when the
 *  database cannot be read. Read before the host's store is the page's, since no database opens after. */
export function readBrowserBlueprints(): Promise<Stored> {
  return typeof indexedDB === 'undefined' ? Promise.resolve([]) : db.runExisting(readAll, []);
}

/** Deletes the browser's database once the host's storage holds its records. */
export const deleteBrowserBlueprints = (): Promise<IdbRemoval> => db.remove();

/** Deletes the records `ids` from the browser's database, once the host's storage holds each of them;
 *  rejects where the database cannot be written. */
export const deleteBrowserRecords = (ids: readonly string[]): Promise<void> =>
  db.runExisting<void>(change((store) => { for (const id of ids) store.delete(id); }), undefined);

/** Every stored value under its key, in no particular order; rejects when the store cannot be read. */
export function readBlueprintDb(): Promise<Stored> {
  const host = hostKeyStore();
  return host ? Promise.resolve().then(() => readKept(host)) : db.run(readAll);
}

const readAll = (idb: IDBDatabase, done: (value: Stored) => void, fail: () => void): void => {
  const store = idb.transaction(STORE, 'readonly').objectStore(STORE);
  // Both requests read one transaction in key order, and the second answers after the first.
  const keys = store.getAllKeys();
  const values = store.getAll();
  keys.onerror = values.onerror = fail;
  values.onsuccess = () => done(keys.result.map((key, i) => [String(key), values.result[i] as unknown] as const));
};

const change = (work: (store: IDBObjectStore) => void) => (idb: IDBDatabase, done: (value: void) => void, fail: () => void): void => {
  const tx = idb.transaction(STORE, 'readwrite');
  work(tx.objectStore(STORE));
  tx.oncomplete = () => done();
  tx.onerror = tx.onabort = fail;
};

const commit = (work: (store: IDBObjectStore) => void): Promise<void> => db.run<void>(change(work));

export function writeBlueprintDb(id: string, value: unknown): Promise<void> {
  const host = hostKeyStore();
  return host ? writeHost(host, [[id, value]]) : commit((store) => { store.put(value, id); });
}

/** Stores every value under its id: in the browser's database in one transaction, all of them or none. */
export function writeBlueprintsDb(values: readonly (readonly [id: string, value: unknown])[]): Promise<void> {
  const host = hostKeyStore();
  return host ? writeHost(host, [...values]) : commit((store) => { for (const [id, value] of values) store.put(value, id); });
}

export async function removeBlueprintDb(ids: readonly string[]): Promise<void> {
  const host = hostKeyStore();
  if (!host) return commit((store) => { for (const id of ids) store.delete(id); });
  // A record left in the browser goes from there first, so a deletion that failed leaves it where it was shown.
  const browser = ids.filter((id) => left.has(id));
  if (browser.length > 0) {
    await answeredWithin(deleteBrowserRecords(browser), DEADLINE_MS);
    for (const id of browser) left.delete(id);
  }
  return removeHost(host, ids);
}

/** Deletes the browser's database and says how that ended. The records a host's storage holds go
 *  with the app's other keys there, read or not (`prefs.ts:ownStorageSettled`), which the reset asks.
 *  Where a host keeps the data the database was opened once, for the carry-over, and an open that
 *  never answered would keep the deletion waiting behind it: it then answers unfinished in time. */
export function deleteBlueprintDb(): Promise<IdbRemoval> {
  left = new Map();
  if (!hostKeyStore()) return db.remove();
  return answeredWithin(db.remove(), 2 * DEADLINE_MS).catch((): IdbRemoval => 'unfinished');
}
