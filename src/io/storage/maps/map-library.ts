// The browser's library of maps: each map a record of its own, its save text exactly what the
// autosave writes and an entry of facts beside it that a list reads without opening the map. Nothing
// here removes a record but `remove` and `wipe`. Operations run one after another, so a write never
// reads an entry an earlier write has not landed in; one issued while nothing waits starts at once, so
// a backend that finishes on the calling thread (the one slot) answers before the call returns.
// A write lands only on a record this page made or read whole: a record whose entry or save text this
// build cannot read stays stored as it is, is listed with `unreadable`, and takes no write, rename or
// copy. A read the backend fails rejects and is never taken for an empty library.
// Every write says what it was made for, the record's stamp as this page last read or wrote it, and
// the backend judges it against what is stored in the write's own step: a save made for a record
// another tab took or saved since, or for a map that was deleted, lands nothing whenever it arrives.
// An entry is read with its save and written from what is stored, never from this page's memory.
import { createSignal } from '../../../core/base/signal';
import { clampNotes } from '../../../core/model/notes';
import { generateRecordId } from '../../../core/model/object-id';
import { isRecord } from '../../../core/base/guards';
import { after } from '../../../platform/async/after-value';
import { protectedImageNotes } from '../../../state/map/notes-attribution';
import { parseSave } from '../../save/parse';
import { CURRENT_VERSION } from '../../save/format';
import { judgeSave } from '../../../platform/storage/maps-db';
import { chooseMapBackend, ONE_MAP_ID, type MapBackend, type MapStamp, type MapWrite } from './map-backend';
import { admitMapEntry, entrySource, mapFacts, storedMapEntry, type MapEntry, type MapFacts } from './map-facts';
import { decodeRecord, encodeRecord } from '../record-codec';
import { readStoredSave, savedAt, type AutosaveFile, type RestoredAutosave } from '../stored-save';

/** A stored map read whole: its save text as stored, its entry, and the text restored. */
export interface StoredMap {
  save: string;
  entry: MapEntry;
  opened: RestoredAutosave;
}

export interface MapLibrary {
  /** Whether the browser keeps each map as a record of its own (`many`) or one map, which a new one
   *  replaces (`one`). */
  readonly kind: 'many' | 'one';
  /** An id for a new map, which this page may then write: fresh where maps are records of their
   *  own, the slot's where the browser keeps one. */
  newId(): string;
  /** The stored maps, most recently changed first, read afresh; one this build cannot read carries
   *  `unreadable`. Rejects when the backend could not be read. */
  list(): Promise<readonly MapEntry[]>;
  /** Map `id` read whole, `missing` when no record holds the id, `unreadable` when its entry or its
   *  save text is not one this build reads, which marks it so for this page's life. Where the text
   *  stored now is the text `known` was read from, the answer carries `known`'s restored map in
   *  place of a second one read from the same text: a caller passes only a read whose map nothing
   *  has opened or changed. */
  read(id: string, known?: Pick<StoredMap, 'save' | 'opened'>): Promise<StoredMap | 'missing' | 'unreadable'>;
  /** Stores `save` as map `id`'s save text with `facts` in its entry, and says how that ended; the
   *  earlier text and entry stand unless the answer is `stored`. Refused for a record this page
   *  neither made (`newId`, `create`, `duplicate`) nor read whole. */
  write(id: string, save: string, facts: MapFacts): MapWrite | Promise<MapWrite>;
  /** Stores `save` as a new map and answers its id and how the write ended. */
  create(save: string, facts: MapFacts): Promise<{ id: string; how: MapWrite }>;
  /** Gives map `id` the title `title`, in its entry and in its save text, whose undo steps are kept
   *  where the text was written by this version. False, with nothing changed, for a blank title, a
   *  title an imported picture still holds, a missing or unreadable map or a refused write. */
  rename(id: string, title: string): Promise<boolean>;
  /** Stores a copy of map `id` under a new id, with `title` in place of its own when given and
   *  nothing of what is kept with the original; the new id, or null when the map is missing or
   *  unreadable or the write was refused. */
  duplicate(id: string, title?: string): Promise<string | null>;
  /** Deletes map `id` with everything kept with it; nothing for an id no record holds. Rejects when
   *  the backend refused. */
  remove(id: string): Promise<void>;
  /** Keeps `thumb` as the small picture of map `id`, laid over the entry as it is stored: the save
   *  text and the time it last changed stand. `at` is the `changedAt` of the save the picture shows;
   *  a picture of a save the record no longer holds is refused, as is one an entry does not admit, a
   *  record this page may not write, and any picture where the browser keeps one map. */
  setThumb(id: string, thumb: string, at: number): Promise<MapWrite>;
  /** Map `id`'s entry as this page last read or wrote it, null where it has done neither. */
  entry(id: string): MapEntry | null;
  /** Map `id`'s save text as stored, readable or not; null when it has none. */
  rawText(id: string): Promise<string | null>;
  /** The text kept with map `id` under `name`, null when none is. */
  attachment(id: string, name: string): string | null | Promise<string | null>;
  /** Keeps `value` with map `id` under `name` (null removes it) and says how that ended; refused
   *  for a record this page neither made nor read whole, and for an id no record is stored under,
   *  once a first save of it that is on its way has ended. `order` is the place of this value among
   *  what the page's binding keeps, which a value journaled earlier never overtakes. */
  setAttachment(id: string, name: string, value: string | null, order?: number): MapWrite | Promise<MapWrite>;
  /** Takes map `id` for this page's binding, under the map's lock: every write made for a binding
   *  before it lands nothing from then on. `gone` where the map has no record. */
  claim(id: string): Promise<MapWrite>;
  /** The stamp the next save of map `id` issued by this page carries, counting the saves it has
   *  issued and not yet heard of; `first` where the page has made the id and stored nothing under it. */
  next(id: string): MapStamp & { first: boolean };
  /** The length of map `id`'s save text as this page last stored or read it, 0 where it has done
   *  neither: what tells how much room a journal entry of the map needs. */
  saveChars(id: string): number;
  /** Whether this build reads save text `save`. */
  reads(save: string): boolean;
  /** Takes in a save text found outside the library (the slot of earlier releases) as a new record
   *  that carries `source`, the digest of what was found, with `kept` beside it: a text this build
   *  reads gets the entry read from it, and any other is stored as it is, an unreadable record.
   *  `already`, with nothing stored but what of `kept` its record lacks, when a record carries `source`.
   *  `unkept` names what of `kept` the record could not take, which the finder then leaves where it found it. */
  adopt(save: string, source: string, kept?: Readonly<Record<string, string>>): Promise<{ id: string; how: MapWrite | 'already'; unkept: readonly string[] }>;
  /** Takes in a save of map `id` that reached only the journal, made by binding `stamp.bind` as its
   *  save `stamp.seq` at `at`: stored where no later binding has saved the map since and the record
   *  holds fewer saves, whoever has taken the map meanwhile, or where no record holds the id and
   *  none was deleted, which makes the record again. `kept`, with nothing stored, where the journal
   *  need not hold it longer: its own binding has stored that save or a later one, a later binding
   *  has saved the map since, or the map was deleted. `refused` where the store aborted the write
   *  (`full` where it said it has no room), `unreached` where the store could not be reached, and
   *  `owed` where the save or the record is one this build cannot read: each leaves the journal as it is. */
  restore(id: string, save: string, facts: MapFacts, at: number, stamp: MapStamp & { first?: boolean }): Promise<'stored' | 'kept' | 'owed' | 'unreached' | 'refused' | 'full'>;
  /** Takes in what the journal holds as kept with map `id` under `name`, made for `stamp`: stored
   *  with the record, whoever has taken the map meanwhile, where no later binding and no later
   *  write has kept anything there since; `kept` where one has or the map is gone, `owed`,
   *  `unreached` and `refused` as `restore` answers them. */
  restoreKept(id: string, name: string, value: string | null, stamp: MapStamp): Promise<'stored' | 'kept' | 'owed' | 'unreached' | 'refused'>;
  /** Hears each change that landed; returns the stop. */
  onChange(listener: () => void): () => void;
  /** The local data reset's part: operations issued before it and not yet started land nothing, a
   *  write issued while it runs is refused, and the backend is emptied. Resolves whether it
   *  confirmed its records deleted. The reset closes storage first, so nothing is stored after it either. */
  wipe(): Promise<boolean>;
}

/** What a library reads besides its backend: the reader of a save text and the clock. */
interface MapLibraryOptions {
  reader?: (save: string) => RestoredAutosave | null;
  now?: () => number;
}

/** A listed entry for a stored value this build cannot read. */
const unread = (id: string, source?: string): MapEntry => ({
  id, title: '', templateId: '', planetName: null, objects: 0, terrainCells: 0, createdAt: 0, changedAt: 0, unreadable: true,
  ...(source !== undefined ? { source } : {}),
});

/** `entry` at `at` with its picture still its own: a retitled map and a copy show what the save they
 *  were made from showed. */
const carried = (entry: MapEntry, at: number): MapEntry => ({
  ...entry, changedAt: at, ...(entry.thumb !== undefined && entry.thumbAt === entry.changedAt ? { thumbAt: at } : {}),
});

const newestFirst = (a: MapEntry, b: MapEntry): number => b.changedAt - a.changedAt || (a.id < b.id ? -1 : 1);

/** `save` with `title` as its map's title: the save file migrated as its reader reads it, so the
 *  text is of the current version afterwards; the undo steps of a text another version wrote are
 *  left out, since they were recorded against that version's records. Null when the text is not a
 *  save this build reads. */
function retitled(save: string, title: string): string | null {
  try {
    const raw: unknown = JSON.parse(decodeRecord(save));
    const parsed = parseSave(raw);
    const { history, ...file } = parsed.file as AutosaveFile;
    const current = isRecord(raw) && raw.version === CURRENT_VERSION;
    return encodeRecord(JSON.stringify({ ...file, notes: { ...file.notes, title }, ...(current && history !== undefined ? { history } : {}) }));
  } catch {
    return null;
  }
}

export function createMapLibrary(backend: MapBackend, { reader = readStoredSave, now = Date.now }: MapLibraryOptions = {}): MapLibrary {
  /** The entries as last read or written, by id. */
  let entries = new Map<string, MapEntry>();
  /** The ids this page may write: the records it made or read whole. */
  const own = new Set<string>();
  /** The ids whose save text a read found unreadable, for this page's life. */
  const damaged = new Set<string>();
  /** Each record this page may write as it last read or wrote it: what its next write is made for. */
  const stamps = new Map<string, MapStamp>();
  /** The saves of each map this page has issued and not yet heard of. */
  const pending = new Map<string, number>();
  /** The length of each save text this page stored or read. */
  const sizes = new Map<string, number>();
  /** What an entry keeps of the one stored when a save replaces it: when the record was made, its
   *  picture until one of the new save is drawn, and where it was taken in from. */
  const CARRY = ['createdAt', 'thumb', 'thumbAt', 'source'] as const;
  const changed = createSignal<void>(undefined, (err) => console.error('[map-library] listener failed:', err));
  /** True while a wipe runs: a write issued meanwhile is refused, so nothing lands after the wipe it could not see. */
  let wiping = false;
  /** Bumped by a wipe: an operation issued before it and not yet started lands nothing. */
  let epoch = 0;
  /** The operations issued and not yet finished, and the last of them. */
  let waiting = 0;
  let tail: Promise<unknown> = Promise.resolve();
  const follow = (work: Promise<unknown>): void => {
    waiting++;
    tail = work.then(() => { waiting--; }, () => { waiting--; });
  };
  /** Runs `task` after every operation issued before it; one a wipe overtook answers `gone`. */
  const queued = <T,>(task: () => T | Promise<T>, gone: T): Promise<T> => {
    const issued = epoch;
    const result = tail.then(() => (issued === epoch ? task() : gone));
    follow(result);
    return result;
  };
  /** `queued`, started at once while nothing waits, so a task that finishes on this thread answers on it. */
  const inTurn = <T,>(task: () => T | Promise<T>, gone: T): T | Promise<T> => {
    if (waiting > 0) return queued(task, gone);
    const result = task();
    if (result instanceof Promise) follow(result);
    return result;
  };

  const marked = (entry: MapEntry): MapEntry => (damaged.has(entry.id) && !entry.unreadable ? { ...entry, unreadable: true } : entry);
  const refresh = async (): Promise<void> => {
    const stored = await backend.entries();
    entries = new Map(stored.map(([id, value]) => [id, admitMapEntry(id, value) ?? unread(id, entrySource(value))]));
  };
  // The slot is the one place a save can go, so a save lands on it whatever it held, as it always did.
  const writable = (id: string): boolean => !wiping
    && (backend.kind === 'one' ? id === ONE_MAP_ID : own.has(id) && !damaged.has(id) && !entries.get(id)?.unreadable);

  /** The time a save made at `at` gives a record that stands as `held`: never before the time of
   *  the save it replaces, whatever the device's clock reads, so the saved maps keep the order they
   *  were saved in. */
  const later = (at: number, held: MapEntry | undefined): number => (held && !held.unreadable ? Math.max(at, held.changedAt + 1) : at);
  /** What this page remembers of the fields the backend carries over from a stored entry. */
  const keptOf = (held: MapEntry | undefined, carry: readonly string[]): Partial<MapEntry> => {
    if (!held || held.unreadable) return {};
    return Object.fromEntries(carry.flatMap((field) => {
      const value = (held as unknown as Record<string, unknown>)[field];
      return value === undefined ? [] : [[field, value]];
    })) as Partial<MapEntry>;
  };
  /** Stores the pair as a save made for this page's stamp of the record, which the backend judges
   *  in the write's own step, and, once it accepted it, holds the entry and tells the listeners.
   *  The entry takes the fields `carry` names from the one stored, so nothing remembered is written
   *  back. `fresh` makes a record that must not exist yet. */
  const put = (entry: MapEntry, save: string, fresh = false, carry: readonly string[] = []): MapWrite | Promise<MapWrite> => {
    const { id } = entry;
    const mine = stamps.get(id);
    const stamp: MapStamp = fresh || !mine ? { bind: 0, seq: 1 } : { bind: mine.bind, seq: mine.seq + 1 };
    const landed = (how: MapWrite): MapWrite => {
      if (how !== 'stored') return how;
      entries.set(id, { ...entry, ...keptOf(entries.get(id), carry), ...stamp, by: stamp.bind });
      stamps.set(id, stamp);
      sizes.set(id, save.length);
      own.add(id);
      changed.emit();
      return how;
    };
    // A record that is not there and was not deleted, as after another page erased the database, is made again.
    const guard = backend.kind === 'one' ? undefined : fresh || !mine ? { new: true as const } : { ...stamp, orNew: true };
    const how = backend.put(id, { ...storedMapEntry(entry), ...stamp, by: stamp.bind }, save, guard, carry);
    return after(how, landed);
  };
  /** The entry a write of `facts` gives map `id` now; when the record was made, its picture and its
   *  source are the stored entry's, which the backend carries over as it writes. */
  const entryFor = (id: string, facts: MapFacts): MapEntry => {
    const held = entries.get(id);
    const at = later(now(), held);
    return { ...facts, id, createdAt: held && !held.unreadable ? held.createdAt : at, changedAt: at };
  };
  const store = (id: string, save: string, facts: MapFacts): MapWrite | Promise<MapWrite> => {
    if (!writable(id)) return 'refused';
    return put(entryFor(id, facts), save, false, CARRY);
  };
  const readWhole = async (id: string, known?: Pick<StoredMap, 'save' | 'opened'>): Promise<StoredMap | 'missing' | 'unreadable'> => {
    // The entry and the save are read as one step: an entry listed earlier may be of an earlier save.
    const record = await backend.record(id);
    if (!record) {
      entries.delete(id);
      stamps.delete(id);
      return 'missing';
    }
    const entry = admitMapEntry(id, record.entry) ?? unread(id, entrySource(record.entry));
    entries.set(id, entry);
    const { save } = record;
    const readable = !entry.unreadable && !damaged.has(id) && save !== null;
    const opened = !readable ? null : known && known.save === save ? known.opened : reader(save);
    if (!opened || save === null) {
      own.delete(id);
      if (!entry.unreadable && !damaged.has(id)) {
        damaged.add(id);
        console.error(`[map-library] map ${id} cannot be read by this build and stays stored as it is`);
        changed.emit();
      }
      return 'unreadable';
    }
    own.add(id);
    stamps.set(id, { bind: entry.bind ?? 0, seq: entry.seq ?? 0 });
    sizes.set(id, save.length);
    return { save, entry, opened };
  };
  /** Runs a save of map `id` counted as issued until it ends, so `next` knows what stamp a later one carries. */
  const counted = (id: string, write: () => MapWrite | Promise<MapWrite>): MapWrite | Promise<MapWrite> => {
    pending.set(id, (pending.get(id) ?? 0) + 1);
    const ended = (how: MapWrite): MapWrite => {
      const left = (pending.get(id) ?? 1) - 1;
      if (left > 0) pending.set(id, left); else pending.delete(id);
      return how;
    };
    try {
      const how = write();
      return how instanceof Promise ? how.then(ended, (err: unknown) => { ended('refused'); throw err; }) : ended(how);
    } catch (err) {
      ended('refused');
      throw err;
    }
  };
  const newId = (): string => {
    const id = backend.kind === 'one' ? ONE_MAP_ID : generateRecordId('m');
    own.add(id);
    return id;
  };

  return {
    kind: backend.kind,
    newId,
    list: () => queued(async () => {
      await refresh();
      return [...entries.values()].map(marked).sort(newestFirst);
    }, []),
    read: (id, known) => queued(() => readWhole(id, known), 'missing'),
    write: (id, save, facts) => counted(id, () => inTurn(() => store(id, save, facts), 'refused')),
    create: (save, facts) => {
      const id = newId();
      return queued(async () => ({ id, how: writable(id) ? await put(entryFor(id, facts), save, true) : 'refused' as const }), { id, how: 'refused' });
    },
    rename: (id, title) => queued(async () => {
      const next = clampNotes({ title })?.title;
      const read = next === undefined || wiping ? 'missing' : await readWhole(id);
      if (next === undefined || typeof read === 'string' || protectedImageNotes(read.opened.state)?.title) return false;
      const save = retitled(read.save, next);
      if (save === null) return false;
      // Made for the record as just read: a save or a deletion that came between lands this nothing.
      // The record keeps its time and with it its place among the saved maps: a title is no edit of
      // the map, and a tab that opens the most recently saved map opens the one last worked on.
      return (await put({ ...read.entry, title: next }, save)) === 'stored';
    }, false),
    duplicate: (id, title) => queued(async () => {
      const next = title === undefined ? undefined : clampNotes({ title })?.title;
      const read = wiping ? 'missing' : await readWhole(id);
      if (typeof read === 'string' || (title !== undefined && next === undefined)) return null;
      const save = next === undefined ? read.save : retitled(read.save, next);
      if (save === null) return null;
      const at = now();
      const copy = newId();
      // A copy was made here, not taken in from anywhere.
      const { source: _found, bind: _bind, seq: _seq, ...entry } = read.entry;
      const how = await put({ ...carried(entry, at), ...(next !== undefined ? { title: next } : {}), id: copy, createdAt: at }, save, true);
      return how === 'stored' ? copy : null;
    }, null),
    remove: (id) => queued(async () => {
      if (!entries.has(id)) await refresh();
      if (!entries.has(id)) return;
      await backend.remove(id);
      entries.delete(id);
      own.delete(id);
      damaged.delete(id);
      stamps.delete(id);
      sizes.delete(id);
      changed.emit();
    }, undefined),
    setThumb: (id, thumb, at) => queued(async (): Promise<MapWrite> => {
      if (backend.kind === 'one' || !writable(id)) return 'refused';
      const held = entries.get(id);
      const mine = stamps.get(id);
      if (!held || !mine || held.unreadable || held.changedAt !== at) return 'refused';
      const next: MapEntry = { ...held, thumb, thumbAt: at };
      if (!admitMapEntry(id, storedMapEntry(next))) return 'refused';
      // Laid over the entry as stored, and only beside the save this page last read or wrote.
      const how = await backend.patchEntry(id, { thumb, thumbAt: at }, mine);
      if (how === 'stored') {
        entries.set(id, next);
        changed.emit();
      }
      return how;
    }, 'refused'),
    entry: (id) => entries.get(id) ?? null,
    rawText: (id) => queued(() => backend.save(id), null),
    attachment: (id, name) => inTurn(() => backend.attachment(id, name), null),
    setAttachment: (id, name, value, order) => {
      const keep = (): MapWrite | Promise<MapWrite> => {
        if (!writable(id)) return 'refused';
        // The slot's map is the only one there is, stored yet or not.
        if (backend.kind === 'one') return backend.setAttachment(id, name, value);
        const mine = stamps.get(id);
        // Kept only while this page's binding holds the record, and never over what it kept later.
        return mine ? backend.setAttachment(id, name, value, { bind: mine.bind, ...(order !== undefined ? { seq: order } : {}) }) : 'refused';
      };
      // A first save of the map on its way makes the record this value is kept with: it waits behind it.
      return pending.has(id) ? queued(keep, 'refused') : inTurn(keep, 'refused');
    },
    claim: (id) => queued(async (): Promise<MapWrite> => {
      if (backend.kind === 'one') return 'stored';
      const taken = await backend.claim(id);
      if (typeof taken === 'string') return taken;
      stamps.set(id, taken);
      const held = entries.get(id);
      if (held) entries.set(id, { ...held, ...taken });
      return 'stored';
    }, 'refused'),
    saveChars: (id) => sizes.get(id) ?? 0,
    reads: (save) => reader(save) !== null,
    next: (id) => {
      const mine = stamps.get(id);
      const ahead = pending.get(id) ?? 0;
      return mine ? { bind: mine.bind, seq: mine.seq + ahead + 1, first: false } : { bind: 0, seq: ahead + 1, first: true };
    },
    adopt: (save, source, kept = {}) => queued(async () => {
      if (wiping) return { id: '', how: 'refused', unkept: Object.keys(kept) };
      await refresh();
      // What was kept beside the find joins its record where the record holds nothing under that
      // name; the names of what the record did not take are answered.
      const keep = async (id: string): Promise<string[]> => {
        const unkept: string[] = [];
        for (const [name, value] of Object.entries(kept)) {
          if ((await backend.attachment(id, name)) === null && (await backend.setAttachment(id, name, value)) !== 'stored') unkept.push(name);
        }
        return unkept;
      };
      const held = [...entries.values()].find((entry) => entry.source === source);
      if (held) return { id: held.id, how: 'already', unkept: await keep(held.id) };
      const id = backend.kind === 'one' ? ONE_MAP_ID : generateRecordId('m');
      const opened = reader(save);
      const at = savedAt(save, now());
      let how: MapWrite;
      if (opened) how = await put({ ...mapFacts(opened.state), id, createdAt: at, changedAt: at, source }, save, true);
      else {
        how = await backend.put(id, { source, createdAt: at, changedAt: at }, save, backend.kind === 'one' ? undefined : { new: true });
        if (how === 'stored') {
          entries.set(id, unread(id, source));
          changed.emit();
        }
      }
      return { id, how, unkept: how === 'stored' ? await keep(id) : Object.keys(kept) };
    }, { id: '', how: 'refused', unkept: Object.keys(kept) }),
    restore: (id, save, facts, at, stamp) => queued(async () => {
      if (wiping) return 'owed';
      await refresh();
      const held = entries.get(id);
      if (held?.unreadable || damaged.has(id)) return 'owed';
      const guard = { journal: true as const, bind: stamp.bind, seq: stamp.seq };
      // A save this build cannot read waits for a build that can, unless the record could not take
      // it whatever it holds: its own binding has stored that save or a later one, or a later
      // binding has saved the map since.
      if (!reader(save)) return held && judgeSave(held, false, guard) !== 'ok' ? 'kept' : 'owed';
      // Judged in the write's own step, by what the record says of its saves and never by a clock
      // or by who holds the map: the save lands where no later binding has saved the map since and
      // the record holds fewer saves, and makes the record again where the database holds none and
      // the map was not deleted. The record stays the binding's that holds it.
      const bind = Math.max(held?.bind ?? 0, stamp.bind);
      const entry = { ...facts, createdAt: held?.createdAt ?? at, changedAt: later(at, held), bind, seq: stamp.seq, by: stamp.bind };
      const how = await backend.put(id, entry, save, guard, [...CARRY, 'bind']);
      if (how === 'stale' || how === 'gone') return 'kept';
      if (how === 'unavailable') return 'unreached';
      if (how !== 'stored') return how === 'full' || how === 'refused' ? how : 'owed';
      entries.set(id, { ...entry, ...keptOf(held, CARRY), id });
      if (stamps.has(id)) stamps.set(id, { bind, seq: stamp.seq });
      changed.emit();
      return 'stored';
    }, 'owed'),
    restoreKept: (id, name, value, stamp) => queued(async () => {
      if (wiping) return 'owed';
      await refresh();
      const held = entries.get(id);
      if (!held) return 'kept';
      if (held.unreadable || damaged.has(id)) return 'owed';
      const how = await backend.setAttachment(id, name, value, { ...stamp, journal: true });
      if (how === 'unavailable') return 'unreached';
      return how === 'stored' ? 'stored' : how === 'stale' || how === 'gone' ? 'kept' : how === 'full' || how === 'refused' ? 'refused' : 'owed';
    }, 'owed'),
    onChange: (listener) => changed.subscribe(() => listener()),
    wipe() {
      epoch++;
      wiping = true;
      const result = tail.then(async () => {
        const deleted = (await backend.wipe().catch(() => 'failed')) === 'deleted';
        entries = new Map();
        own.clear();
        damaged.clear();
        stamps.clear();
        sizes.clear();
        pending.clear();
        wiping = false;
        changed.emit();
        return deleted;
      });
      follow(result);
      return result;
    },
  };
}

/** The page-wide library, on the backend this browser and edition give it. */
export const mapLibrary: MapLibrary = createMapLibrary(chooseMapBackend());

/** Wipes the page-wide library and deletes its database without reopening it (`MapLibrary.wipe`). */
export function wipeMapLibrary(): Promise<boolean> {
  return mapLibrary.wipe();
}
