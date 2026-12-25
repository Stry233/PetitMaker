/**
 * The map library's records in IndexedDB. A map is three kinds of value under keys that begin with
 * its kind: its entry (the facts a list shows) under `e:<id>`, its save text under `s:<id>` and what
 * is kept with it under `a:<id>:<name>`, so a listing reads no save text; `k:<id>:<name>` is the
 * stamp of what is kept there, `d:<id>` marks a map that was deleted, which nothing stores again,
 * `j:<key>` is the journal's copy of what a leaving page saved, which changes no record, and
 * `proof` is the one value a start writes and reads back to prove the store by use.
 * The store holds values as it was handed them; the library admits what it reads. A read the store
 * cannot serve rejects, so a library that could not be read is never taken for an empty one; a write
 * answers how it ended and rejects only where the database cannot be opened.
 *
 * A write says what it was made for (`MapGuard`) and is judged against what is stored inside its own
 * transaction, so one made for a record that moved on, was taken by another tab or was deleted lands
 * nothing, whenever it arrives.
 */
import { BROWSER_DATABASES, saysFull } from './prefs';
import { idbStore, type IdbRemoval } from './idb-store';

const STORE = 'v';
const db = idbStore(BROWSER_DATABASES.maps, STORE, 4000);

const entryKey = (id: string): string => `e:${id}`;
const saveKey = (id: string): string => `s:${id}`;
const attachmentKey = (id: string, name: string): string => `a:${id}:${name}`;
const keptStampKey = (id: string, name: string): string => `k:${id}:${name}`;
const deletedKey = (id: string): string => `d:${id}`;
/** The journal's copy of what a leaving page saved, under the journal's own key (`<id>@<bind>`,
 *  `<id>@<bind>/<name>`, and `<id>` and `<id>/<name>` as earlier builds wrote them; `<id>@<bind>~<tab>`
 *  for a tab whose claim of the record the store did not take), and of which copy was made of a save
 *  (`<key>~copy`). */
const journalKey = (key: string): string => `j:${key}`;

/** Where a record stands: the count of the tabs that took the map to edit it (`bind`), each of which
 *  shuts out the one before, and the count of the saves stored (`seq`). */
export interface MapStamp { bind: number; seq: number }

/** What a write was made for, which it must find stored to land: no record at all (`new`), or the
 *  record as binding `bind` holds it with fewer than `seq` saves stored; `orNew` lets that write
 *  make the record where none is, as the first save of a map does when it is taken in later. A
 *  save taken in from the journal (`journal`) was made by binding `bind` as its save `seq`, and
 *  lands over the save of an earlier binding or an earlier save of its own, whoever has taken the
 *  map meanwhile, or where no record is and the map was not deleted. */
export type MapGuard = { new: true } | { bind: number; seq: number; orNew?: boolean } | { journal: true; bind: number; seq: number };

/** Why a guarded write landed nothing: the record moved on or is another binding's (`stale`), or
 *  there is none to write, deleted or never stored (`gone`). */
export type MapRefusal = 'stale' | 'gone';

const whole = (value: unknown): number => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0);

/** The stamp a stored entry carries; one written before stamps were kept reads as the first. */
export function stampOf(entry: unknown): MapStamp {
  const { bind, seq } = (entry !== null && typeof entry === 'object' ? entry : {}) as { bind?: unknown; seq?: unknown };
  return { bind: whole(bind), seq: whole(seq) };
}

/** The binding that stored the save a stored entry holds (`by`): what tells a save a later binding
 *  only overtook, by taking the map, from one a later binding has saved past. An entry written
 *  before this was kept reads as saved by the binding that holds it. */
export function savedBy(entry: unknown): number {
  const { by } = (entry !== null && typeof entry === 'object' ? entry : {}) as { by?: unknown };
  return typeof by === 'number' && Number.isSafeInteger(by) && by >= 0 ? by : stampOf(entry).bind;
}

/** Whether a save made for `guard` may land beside `stored` (undefined where no entry is), in a
 *  store that holds the deleted mark or not; no guard lands whatever is stored. */
export function judgeSave(stored: unknown, deleted: boolean, guard: MapGuard | undefined): 'ok' | MapRefusal {
  if (deleted) return 'gone';
  if (guard === undefined) return 'ok';
  if ('new' in guard) return stored === undefined ? 'ok' : 'stale';
  if ('journal' in guard) {
    // A count of saves orders the saves of one binding only: a later binding began from what it found.
    const by = stored === undefined ? -1 : savedBy(stored);
    return by < guard.bind || (by === guard.bind && guard.seq > stampOf(stored).seq) ? 'ok' : 'stale';
  }
  if (stored === undefined) return guard.orNew ? 'ok' : 'gone';
  const at = stampOf(stored);
  return at.bind === guard.bind && (savedBy(stored) < guard.bind || guard.seq > at.seq) ? 'ok' : 'stale';
}

/** Whether a value kept for binding `bind` as its write `seq` may land: beside a record that binding
 *  holds, over nothing or over what an earlier write or an earlier binding kept. No `seq` asks only
 *  that the binding still holds the record. One taken in from the journal (`journal`) lands whoever
 *  has taken the map meanwhile, unless a later binding or a later write has kept something since. */
export function judgeKept(stored: unknown, kept: unknown, guard: { bind: number; seq?: number; journal?: true } | undefined): 'ok' | MapRefusal {
  if (stored === undefined) return 'gone';
  if (guard === undefined) return 'ok';
  if (!guard.journal && stampOf(stored).bind !== guard.bind) return 'stale';
  if (guard.seq === undefined) return 'ok';
  const last = stampOf(kept);
  return kept === undefined || last.bind < guard.bind || (last.bind === guard.bind && last.seq < guard.seq) ? 'ok' : 'stale';
}

/** `entry` with the fields `carry` names as `stored` has them: what a save does not say of its
 *  record is the stored entry's to keep, not the writer's memory of it. */
export function carried(entry: unknown, stored: unknown, carry: readonly string[]): unknown {
  if (stored === null || typeof stored !== 'object' || entry === null || typeof entry !== 'object') return entry;
  const next: Record<string, unknown> = { ...(entry as Record<string, unknown>) };
  for (const field of carry) {
    const value = (stored as Record<string, unknown>)[field];
    if (value !== undefined) next[field] = value;
  }
  return next;
}
/** Every key that begins with `prefix`. */
const under = (prefix: string): IDBKeyRange => IDBKeyRange.bound(prefix, `${prefix}\uffff`);

/** How a write ended: stored once the browser committed it, the browser's own word that the site's
 *  space ran out, any other refusal, or why its guard let nothing land. */
type MapDbWrite = 'stored' | 'full' | 'refused' | MapRefusal;

function read<T>(request: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db.run<T>((idb, done, fail) => {
    const req = request(idb.transaction(STORE, 'readonly').objectStore(STORE));
    req.onerror = fail;
    req.onsuccess = () => done(req.result);
  });
}

/** One transaction: every change in `work` lands or none does. The browser is asked to have the
 *  change on disk before it reports the commit, and to commit without waiting to hear each request
 *  back, which a page being hidden or closed may never do. */
function commit(work: (store: IDBObjectStore) => void): Promise<MapDbWrite> {
  return db.run<MapDbWrite>((idb, done) => {
    const tx = idb.transaction(STORE, 'readwrite', { durability: 'strict' });
    tx.oncomplete = () => done('stored');
    tx.onabort = () => done(saysFull(tx.error) ? 'full' : 'refused');
    work(tx.objectStore(STORE));
    if (typeof tx.commit === 'function') tx.commit();
  });
}

/** What a guarded write does once it has read what stands under `keys`: its answer, and where that is
 *  `stored` the puts and deletes that make it. */
interface Plan<T> { answer: T | MapDbWrite; puts?: readonly (readonly [key: string, value: unknown])[]; deletes?: readonly (string | IDBKeyRange)[] }

/** One transaction that reads `keys`, decides by what it found and writes what the decision names:
 *  the reading and the writing are one step for every other tab. */
function decided<T>(keys: readonly string[], decide: (found: readonly unknown[]) => Plan<T>): Promise<T | MapDbWrite> {
  return db.run<T | MapDbWrite>((idb, done) => {
    const tx = idb.transaction(STORE, 'readwrite', { durability: 'strict' });
    const store = tx.objectStore(STORE);
    let answer: T | MapDbWrite = 'refused';
    tx.oncomplete = () => done(answer);
    tx.onabort = () => done(saysFull(tx.error) ? 'full' : 'refused');
    const found: unknown[] = keys.map(() => undefined);
    let left = keys.length;
    const act = (): void => {
      const plan = decide(found);
      for (const [key, value] of plan.puts ?? []) store.put(value, key);
      for (const key of plan.deletes ?? []) store.delete(key);
      answer = plan.answer;
      if (typeof tx.commit === 'function') tx.commit();
    };
    keys.forEach((key, i) => {
      const req = store.get(key);
      req.onsuccess = () => {
        found[i] = req.result as unknown;
        left -= 1;
        if (left === 0) act();
      };
    });
  });
}

/** Proves the database by use: one value written and read back, in one transaction. False where
 *  the open, the write or the reading fails; an open that never answers leaves this unanswered,
 *  which its caller bounds. */
export function proveMapsDb(): Promise<boolean> {
  const KEY = 'proof';
  return db.run<boolean>((idb, done) => {
    const tx = idb.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const mark = Date.now();
    let read = false;
    tx.oncomplete = () => done(read);
    tx.onabort = () => done(false);
    store.put(mark, KEY);
    const back = store.get(KEY);
    back.onsuccess = () => { read = back.result === mark; };
  }).catch(() => false);
}

/** Map `id`'s entry and save text as one transaction holds them together; null where no entry is stored. */
export function readMapRecordDb(id: string): Promise<{ entry: unknown; save: unknown } | null> {
  return db.run<{ entry: unknown; save: unknown } | null>((idb, done, fail) => {
    const store = idb.transaction(STORE, 'readonly').objectStore(STORE);
    const entry = store.get(entryKey(id));
    const save = store.get(saveKey(id));
    entry.onerror = save.onerror = fail;
    save.onsuccess = () => done(entry.result === undefined ? null : { entry: entry.result as unknown, save: save.result as unknown });
  });
}

/** Every stored entry under its map's id, in no particular order; rejects when the store cannot be read. */
export function readMapEntriesDb(): Promise<(readonly [id: string, entry: unknown])[]> {
  return db.run<(readonly [string, unknown])[]>((idb, done, fail) => {
    const store = idb.transaction(STORE, 'readonly').objectStore(STORE);
    // Both requests read one transaction in key order, and the second answers after the first.
    const keys = store.getAllKeys(under('e:'));
    const values = store.getAll(under('e:'));
    keys.onerror = values.onerror = fail;
    values.onsuccess = () => done(keys.result.map((key, i) => [String(key).slice(2), values.result[i] as unknown] as const));
  });
}

/** The value stored as map `id`'s save text, undefined when none is. */
export function readMapSaveDb(id: string): Promise<unknown> {
  return read((store) => store.get(saveKey(id)));
}

/** Stores map `id`'s entry and, when given, its save text with it, where `guard` finds what the
 *  write was made for; the entry takes over the fields `carry` names from the one stored. */
export function writeMapDb(id: string, entry: unknown, save?: string, guard?: MapGuard, carry: readonly string[] = []): Promise<MapDbWrite> {
  return decided([entryKey(id), deletedKey(id)], ([stored, deleted]) => {
    const how = judgeSave(stored, deleted !== undefined, guard);
    if (how !== 'ok') return { answer: how };
    return { answer: 'stored', puts: [[entryKey(id), carried(entry, stored, carry)], ...(save !== undefined ? [[saveKey(id), save] as const] : [])] };
  });
}

/** Lays `patch` over map `id`'s stored entry where the record stands exactly at `at`, so what is
 *  written beside a save is that save's entry and never one remembered from before it. */
export function patchMapEntryDb(id: string, patch: Readonly<Record<string, unknown>>, at: MapStamp): Promise<MapDbWrite> {
  return decided([entryKey(id)], ([stored]) => {
    if (stored === undefined || stored === null || typeof stored !== 'object') return { answer: 'gone' };
    const now = stampOf(stored);
    if (now.bind !== at.bind || now.seq !== at.seq) return { answer: 'stale' };
    return { answer: 'stored', puts: [[entryKey(id), { ...(stored as Record<string, unknown>), ...patch }]] };
  });
}

/** Takes map `id` for a new binding: its entry's `bind` goes up by one, which shuts out every write
 *  made for the binding before, and the record's stamp from then on is answered. */
export function claimMapDb(id: string): Promise<MapStamp | Exclude<MapDbWrite, 'stored'>> {
  let taken: MapStamp | null = null;
  return decided<never>([entryKey(id), deletedKey(id)], ([stored, deleted]) => {
    if (deleted !== undefined || stored === undefined || stored === null || typeof stored !== 'object') return { answer: 'gone' };
    const now = stampOf(stored);
    taken = { bind: now.bind + 1, seq: now.seq };
    return { answer: 'stored', puts: [[entryKey(id), { ...(stored as Record<string, unknown>), bind: taken.bind, seq: taken.seq, by: savedBy(stored) }]] };
  }).then((how) => (how === 'stored' && taken ? taken : how === 'stored' ? 'refused' : how));
}

/** Deletes map `id`'s entry, save text and everything kept with it, and marks the id as deleted. */
export function removeMapDb(id: string, at: number): Promise<MapDbWrite> {
  return commit((store) => {
    store.delete(entryKey(id));
    store.delete(saveKey(id));
    store.delete(under(attachmentKey(id, '')));
    store.delete(under(keptStampKey(id, '')));
    store.delete(journalKey(id));
    store.delete(journalKey(`${id}~copy`));
    store.delete(under(journalKey(`${id}/`)));
    store.delete(under(journalKey(`${id}@`)));
    store.put(at, deletedKey(id));
  });
}

/** The value kept with map `id` under `name`, undefined when none is. */
export function readMapAttachmentDb(id: string, name: string): Promise<unknown> {
  return read((store) => store.get(attachmentKey(id, name)));
}

/** Keeps `value` with map `id` under `name`, or removes what is kept there when null, where the map
 *  has a record and `guard` finds the binding and the order the value was kept in. */
export function writeMapAttachmentDb(
  id: string, name: string, value: string | null, guard?: { bind: number; seq?: number; journal?: true },
): Promise<MapDbWrite> {
  return decided([entryKey(id), keptStampKey(id, name)], ([stored, kept]) => {
    const how = judgeKept(stored, kept, guard);
    if (how !== 'ok') return { answer: how };
    const stamp = guard && guard.seq !== undefined ? [[keptStampKey(id, name), { bind: guard.bind, seq: guard.seq }] as const] : [];
    return value === null
      ? { answer: 'stored', puts: stamp, deletes: [attachmentKey(id, name)] }
      : { answer: 'stored', puts: [[attachmentKey(id, name), value], ...stamp] };
  });
}

/** Writes `text` as the journal's copy under `key`, every request issued here and committed at
 *  once: it changes no record, so it needs no reading, and a page being closed still gets it
 *  committed where the engine commits anything then. */
export function journalMapDb(key: string, text: string): Promise<MapDbWrite> {
  return commit((store) => { store.put(text, journalKey(key)); });
}

/** Removes the journal's copy under `key`. */
export function unjournalMapDb(key: string): Promise<MapDbWrite> {
  return commit((store) => { store.delete(journalKey(key)); });
}

/** Every copy the journal holds in the database, under its key; rejects when the store cannot be read. */
export function readMapJournalDb(): Promise<{ key: string; text: string }[]> {
  return db.run<{ key: string; text: string }[]>((idb, done, fail) => {
    const store = idb.transaction(STORE, 'readonly').objectStore(STORE);
    const keys = store.getAllKeys(under('j:'));
    const values = store.getAll(under('j:'));
    keys.onerror = values.onerror = fail;
    values.onsuccess = () => done(keys.result.flatMap((key, i) => {
      const text = values.result[i] as unknown;
      return typeof text === 'string' ? [{ key: String(key).slice(2), text }] : [];
    }));
  });
}

/** Deletes the database and says how that ended. */
export const deleteMapsDb = (): Promise<IdbRemoval> => db.remove();
