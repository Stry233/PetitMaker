// Where the map library keeps its records. A browser with IndexedDB and Web Locks keeps every map
// as a record of its own (`idbMapBackend`); the offline edition, and a browser lacking either, keeps
// the one saved map where every release kept it, the autosave slot (`oneMapBackend`), whose writes
// finish before the call returns, as a page being hidden needs. `memoryMapBackend` holds records for
// a library that never outlives its page.
import { KEEPS_SEVERAL_MAPS } from '../../../platform/build/edition';
import { proveTabLocks, tabLocksAvailable } from '../../../platform/async/tab-locks';
import type { IdbRemoval } from '../../../platform/storage/idb-store';
import {
  carried, claimMapDb, deleteMapsDb, judgeKept, judgeSave, patchMapEntryDb, proveMapsDb, readMapAttachmentDb, readMapEntriesDb, readMapRecordDb,
  readMapSaveDb, removeMapDb, savedBy, stampOf, writeMapAttachmentDb, writeMapDb, type MapGuard, type MapRefusal, type MapStamp,
} from '../../../platform/storage/maps-db';
import { prefStorageAvailable, prefWritesConfirmed, readStoredPref, removePref, storePref, writePref, type PrefWrite } from '../../../platform/storage/prefs';
import { entryOfStoredSave, withSeparateHistory } from '../stored-save';

/** How a write ended: stored, the browser's own word that the site's space ran out (`full`), any
 *  other refusal (`refused`), storage the browser lets the site reach not at all (`unavailable`), or
 *  nothing written because the write was made for a record that has moved on or is another tab's
 *  since (`stale`) or that is not there, deleted or never stored (`gone`). */
export type MapWrite = PrefWrite | 'unavailable' | MapRefusal;
export type { MapGuard, MapStamp };

export interface MapBackend {
  /** `many` keeps each map as a record of its own; `one` holds a single map, which a new one replaces. */
  readonly kind: 'many' | 'one';
  /** Every stored entry under its map's id, in no particular order. Rejects when the store could not
   *  be read, and never answers empty for it. */
  entries(): Promise<readonly (readonly [id: string, entry: unknown])[]>;
  /** Map `id`'s save text, null when it has none; rejects when the store could not be read. */
  save(id: string): Promise<string | null>;
  /** Map `id`'s entry and save text as they stand together, read in one step; null where the map has
   *  no record. Rejects when the store could not be read. */
  record(id: string): Promise<{ entry: unknown; save: string | null } | null>;
  /** Stores the entry and the save text together: both, or neither when the answer is not `stored`.
   *  `guard` is what the save was made for, judged against what is stored in the same step
   *  (`platform/storage/maps-db.ts:judgeSave`); the entry takes over the fields `carry` names from
   *  the one stored. The one slot has neither stamp nor mark and stores whatever it is handed. */
  put(id: string, entry: unknown, save: string, guard?: MapGuard, carry?: readonly string[]): MapWrite | Promise<MapWrite>;
  /** Stores the entry alone, whatever is stored, leaving the save text as it is: a rig's staging. */
  putEntry(id: string, entry: unknown): Promise<MapWrite>;
  /** Lays `patch` over the stored entry where the record stands exactly at `at`. */
  patchEntry(id: string, patch: Readonly<Record<string, unknown>>, at: MapStamp): Promise<MapWrite>;
  /** Takes map `id` for a new binding, which shuts out every write made for the one before, and
   *  answers the record's stamp from then on; `gone` where the map has no record. */
  claim(id: string): Promise<MapStamp | Exclude<MapWrite, 'stored'>>;
  /** Deletes map `id` with everything kept with it, for good: nothing is stored under the id again.
   *  Rejects when the store refused. */
  remove(id: string): Promise<void>;
  /** The text kept with map `id` under `name`, null when none is. */
  attachment(id: string, name: string): string | null | Promise<string | null>;
  /** Keeps `value` with map `id` under `name`; null removes what is kept there. With `guard`, only
   *  while that binding holds the record and, where it says its order (`seq`), over nothing newer;
   *  one taken in from the journal (`journal`) lands whoever holds the record, over nothing newer. */
  setAttachment(id: string, name: string, value: string | null, guard?: { bind: number; seq?: number; journal?: true }): MapWrite | Promise<MapWrite>;
  /** Deletes everything the backend stores and says how that ended. */
  wipe(): Promise<IdbRemoval>;
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const unreached = (): MapWrite => 'unavailable';

const idbMapBackend: MapBackend = {
  kind: 'many',
  entries: () => readMapEntriesDb(),
  save: (id) => readMapSaveDb(id).then(text),
  record: (id) => readMapRecordDb(id).then((found) => (found ? { entry: found.entry, save: text(found.save) } : null)),
  put: (id, entry, save, guard, carry) => writeMapDb(id, entry, save, guard, carry).catch(unreached),
  putEntry: (id, entry) => writeMapDb(id, entry).catch(unreached),
  patchEntry: (id, patch, at) => patchMapEntryDb(id, patch, at).catch(unreached),
  claim: (id) => claimMapDb(id).catch((): 'unavailable' => 'unavailable'),
  remove: async (id) => {
    if ((await removeMapDb(id, Date.now())) !== 'stored') throw new Error(`map ${id} could not be removed`);
  },
  attachment: (id, name) => readMapAttachmentDb(id, name).then(text),
  setAttachment: (id, name, value, guard) => writeMapAttachmentDb(id, name, value, guard).catch(unreached),
  wipe: () => deleteMapsDb(),
};

/** The id of the one map the slot holds. */
export const ONE_MAP_ID = 'slot';

/** The names of what is kept with a map: the assistant's session of it and the marks of its cleared records. */
export const MAP_ATTACHMENTS = { assistantLog: 'assistant-log', assistantMarks: 'assistant-marks' } as const;

/** What is kept with the slot's map, each under the key it had before maps were records. */
export const SLOT_ATTACHMENTS: Readonly<Record<string, 'agentLogV3' | 'agentMarksV3'>> = {
  [MAP_ATTACHMENTS.assistantLog]: 'agentLogV3',
  [MAP_ATTACHMENTS.assistantMarks]: 'agentMarksV3',
};

/** A single key replacement stores the map and its matching history together; says how it ended. */
function writeSlot(record: string): PrefWrite {
  const first = storePref('autosave', record);
  if (first === 'stored' && removePref('autosaveHistory')) return 'stored';
  // Free the history's space and retry; put the history back if the map still does not fit.
  const prior = readStoredPref('autosaveHistory');
  const priorHistory = prior.available ? prior.raw : null;
  if (!removePref('autosaveHistory')) return first === 'stored' ? 'refused' : first;
  const second = storePref('autosave', record);
  if (second !== 'stored' && priorHistory !== null) writePref('autosaveHistory', priorHistory);
  return second;
}

/** The slot's save text with the undo steps an earlier release stored beside it, null when the slot
 *  is empty. Throws when the browser lets the site read no storage. */
export function readSlot(): string | null {
  const stored = readStoredPref('autosave');
  if (!stored.available) throw new Error('browser storage cannot be read');
  if (!stored.raw) return null;
  const history = readStoredPref('autosaveHistory');
  return withSeparateHistory(stored.raw, history.available ? history.raw : null);
}

/** The slot's text and the entry read from it, a cache keyed by the text: the slot stores no entry. */
let slotEntry: { record: string; entry: unknown } | null = null;

/** The entry of the slot's map, read from its save text; null for a text this build cannot read. */
function entryOfSlot(record: string): unknown {
  if (slotEntry?.record !== record) slotEntry = { record, entry: entryOfStoredSave(record) };
  return slotEntry.entry;
}

export const oneMapBackend: MapBackend = {
  kind: 'one',
  entries: async () => {
    const record = readSlot();
    return record === null ? [] : [[ONE_MAP_ID, entryOfSlot(record)]];
  },
  save: async (id) => (id === ONE_MAP_ID ? readSlot() : null),
  record: async (id) => {
    const record = id === ONE_MAP_ID ? readSlot() : null;
    return record === null ? null : { entry: entryOfSlot(record), save: record };
  },
  put: (id, _entry, save) => {
    if (id !== ONE_MAP_ID) return 'refused';
    if (!prefStorageAvailable()) return 'unavailable';
    const how = writeSlot(save);
    // A host's storage answers the write later than the call, and the save is stored once it has.
    return (how === 'stored' ? prefWritesConfirmed(['autosave', 'autosaveHistory']) : null) ?? how;
  },
  // The slot stores no entry: its facts are read from its text.
  putEntry: async (id) => (id === ONE_MAP_ID ? 'stored' : 'refused'),
  patchEntry: async () => 'refused',
  // Every tab writes the slot, so no binding shuts another out.
  claim: async (id) => (id === ONE_MAP_ID && readSlot() !== null ? { bind: 0, seq: 0 } : 'gone'),
  remove: async (id) => {
    if (id !== ONE_MAP_ID) return;
    const gone = [removePref('autosave'), removePref('autosaveHistory'), ...Object.values(SLOT_ATTACHMENTS).map((pref) => removePref(pref))];
    if (gone.includes(false)) throw new Error('the saved map could not be removed');
  },
  attachment: (id, name) => {
    const pref = id === ONE_MAP_ID ? SLOT_ATTACHMENTS[name] : undefined;
    if (!pref) return null;
    const stored = readStoredPref(pref);
    return stored.available ? stored.raw : null;
  },
  setAttachment: (id, name, value) => {
    const pref = id === ONE_MAP_ID ? SLOT_ATTACHMENTS[name] : undefined;
    if (!pref) return 'refused';
    if (value === null) return removePref(pref) ? 'stored' : 'refused';
    return storePref(pref, value);
  },
  wipe: async () => {
    const gone = [removePref('autosave'), removePref('autosaveHistory'), ...Object.values(SLOT_ATTACHMENTS).map((pref) => removePref(pref))];
    return gone.includes(false) ? 'failed' : 'deleted';
  },
};

/** A backend holding records in memory only. `fault`, asked before each write with the map's id,
 *  answers how that write fails, or null to let it land. */
export function memoryMapBackend(fault: (id: string) => Exclude<MapWrite, 'stored'> | null = () => null): MapBackend {
  const entries = new Map<string, unknown>();
  const saves = new Map<string, string>();
  const attachments = new Map<string, Map<string, string>>();
  const keptStamps = new Map<string, MapStamp>();
  const deleted = new Set<string>();
  return {
    kind: 'many',
    entries: async () => [...entries],
    save: async (id) => saves.get(id) ?? null,
    record: async (id) => (entries.has(id) ? { entry: entries.get(id), save: saves.get(id) ?? null } : null),
    put: async (id, entry, save, guard, carry = []) => {
      const refused = fault(id);
      if (refused) return refused;
      const how = judgeSave(entries.get(id), deleted.has(id), guard);
      if (how !== 'ok') return how;
      entries.set(id, carried(entry, entries.get(id), carry));
      saves.set(id, save);
      return 'stored';
    },
    putEntry: async (id, entry) => {
      const refused = fault(id);
      if (refused) return refused;
      entries.set(id, entry);
      return 'stored';
    },
    patchEntry: async (id, patch, at) => {
      const refused = fault(id);
      if (refused) return refused;
      const stored = entries.get(id);
      if (stored === undefined || stored === null || typeof stored !== 'object') return 'gone';
      const now = stampOf(stored);
      if (now.bind !== at.bind || now.seq !== at.seq) return 'stale';
      entries.set(id, { ...stored, ...patch });
      return 'stored';
    },
    claim: async (id) => {
      const stored = entries.get(id);
      if (deleted.has(id) || stored === undefined || stored === null || typeof stored !== 'object') return 'gone';
      const refused = fault(id);
      if (refused) return refused;
      const now = stampOf(stored);
      const taken = { bind: now.bind + 1, seq: now.seq };
      entries.set(id, { ...stored, ...taken, by: savedBy(stored) });
      return taken;
    },
    remove: async (id) => {
      entries.delete(id);
      saves.delete(id);
      attachments.delete(id);
      for (const key of [...keptStamps.keys()]) if (key.startsWith(`${id}:`)) keptStamps.delete(key);
      deleted.add(id);
    },
    attachment: async (id, name) => attachments.get(id)?.get(name) ?? null,
    setAttachment: async (id, name, value, guard) => {
      const refused = fault(id);
      if (refused) return refused;
      const how = judgeKept(entries.get(id), keptStamps.get(`${id}:${name}`), guard);
      if (how !== 'ok') return how;
      const kept = attachments.get(id) ?? new Map<string, string>();
      if (value === null) kept.delete(name); else kept.set(name, value);
      attachments.set(id, kept);
      if (guard && guard.seq !== undefined) keptStamps.set(`${id}:${name}`, { bind: guard.bind, seq: guard.seq });
      return 'stored';
    },
    wipe: async () => {
      entries.clear();
      saves.clear();
      attachments.clear();
      keptStamps.clear();
      deleted.clear();
      return 'deleted';
    },
  };
}

/** The backend the edition and the browser's interfaces point to: records of their own where the
 *  edition keeps several maps and the browser has IndexedDB and Web Locks, else the one slot. An
 *  interface being there says nothing of whether it works: `provedMapBackend` asks that. */
export function chooseMapBackend(): MapBackend {
  return KEEPS_SEVERAL_MAPS && typeof indexedDB !== 'undefined' && tabLocksAvailable() ? idbMapBackend : oneMapBackend;
}

/** How long the round trip that proves the records' storage may take, in ms. A database open that
 *  never answers and a lock request that never answers are known in the field; a tab that waited
 *  for one would stand with an editor that takes no press. */
export const PROOF_MS = 4000;

/** What proves that records can be kept: a value written to the database and read back, and a lock
 *  taken and the held locks read. */
interface MapProofs { store(): Promise<boolean>; locks(): Promise<boolean> }
const BROWSER_PROOFS: MapProofs = { store: proveMapsDb, locks: proveTabLocks };

/** `chosen` where it is the one slot or its storage works, proved by a round trip within `PROOF_MS`;
 *  else the one slot, which every release wrote and local storage still serves. A database that is
 *  there and fails, hangs or refuses, and locks that refuse, so keep one map, as a browser without
 *  them does, and the Maps window says so in the one-map line it already has. */
export async function provedMapBackend(chosen: MapBackend = chooseMapBackend(), proofs: MapProofs = BROWSER_PROOFS): Promise<MapBackend> {
  if (chosen.kind === 'one') return chosen;
  let over: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => { over = setTimeout(() => resolve(false), PROOF_MS); });
  const holds = (proof: () => Promise<boolean>): Promise<boolean> => proof().then((ok) => ok === true, () => false);
  const proved = await Promise.race([Promise.all([holds(proofs.store), holds(proofs.locks)]).then(([store, locks]) => store && locks), late]);
  clearTimeout(over);
  return proved ? chosen : oneMapBackend;
}
