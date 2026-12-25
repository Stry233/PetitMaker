// A tab's map: which stored map this tab edits and may write. A tab edits one map, remembers it in
// its own session memory so that a reload returns to it, and holds a lock named for it that every tab
// of the browser sees and the browser frees when the tab dies, so no two tabs write one map. A map a
// start offers is held by no tab, and one a tab is about to open is only held for it: the tab writes
// a map once it is bound to it, as its content is installed, or once it made the record itself. A tab whose map another tab took over
// stands paused and writes nothing. Where the browser keeps one map (`MapLibrary.kind` `one`) there
// are no locks: the slot is every tab's map, as it was before maps were records.
// A save, and a value kept with the map, is made for the map the tab had when it was made
// (`TabMap.made`) and goes to that map or nowhere: one that arrives after the tab has taken another
// map is dropped. A tab that takes a map's lock first takes in what the journal holds of the map and
// then claims the record (`MapLibrary.claim`), which shuts out every write of the tab before it.
import { createSignal } from '../../../core/base/signal';
import { after } from '../../../platform/async/after-value';
import type { TabChannel, TabLockHold, TabLocks } from '../../../platform/async/tab-locks';
import type { SinkOptions, SinkWrite } from '../autosave';
import { MAP_ATTACHMENTS, type MapStamp, type MapWrite } from './map-backend';
import { admitMapEntry, type MapFacts } from './map-facts';
import type { MapLibrary } from './map-library';

/** What the tabs tell each other. */
export type TabMessage =
  /** Asks the tab that holds map `id` to save it and let it go. */
  | { kind: 'release'; id: string }
  /** The tab that held map `id` saved it and let it go. */
  | { kind: 'released'; id: string }
  /** The tab that asked for map `id` did not take it, and the tab that let it go has it back. */
  | { kind: 'returned'; id: string }
  /** The stored maps, or which tab has which open, changed in the tab that says so: a tab that
   *  shows them reads them again. */
  | { kind: 'moved' };

/** What a tab's binding needs of the browser. */
export interface TabPorts {
  locks: TabLocks;
  channel: TabChannel<TabMessage>;
  /** The tab's own memory of its map, which a reload keeps and no other tab reads. */
  session: { get(): string | null; set(id: string | null): void };
  /** The journal every tab shares, written on the calling thread: `set` answers whether the browser took the text. */
  journal: {
    set(key: string, text: string): boolean; remove(key: string): void; all(): { key: string; text: string }[];
    /** Whether an entry of `chars` characters would be taken now; absent where that cannot be asked. */
    fits?(chars: number): boolean;
  };
  /** The journal's copy in the database, under the same keys: issued whole as the page leaves, it
   *  is committed by the engines that commit anything then, whatever room local storage has left,
   *  which other tools on a shared origin may have filled. Absent where the browser keeps one map. */
  deepJournal?: {
    /** Each answers whether the database committed it. */
    set(key: string, text: string): Promise<boolean>; remove(key: string): Promise<boolean>; all(): Promise<{ key: string; text: string }[]>;
  };
}

/** The tab's map and how the tab stands to it: `own` while the tab edits and writes it, `paused`
 *  once another tab took it over, `none` while the tab has no stored map. */
export interface TabMapState {
  id: string | null;
  status: 'own' | 'paused' | 'none';
}

/** What a start opens: a stored map, held for this tab until it is bound to it or lets it go; the
 *  library, with the map another tab holds marked, or with `unready` where the map the page was
 *  opened for was not taken because the store refused its journal; or an empty map. */
export type TabStart = { open: string } | { library: string | null; unready?: true; unread?: true } | { empty: true };


export interface TabMap {
  state(): TabMapState;
  subscribe(listener: () => void): () => void;
  /** Takes in what the journal holds of maps no tab has open, then decides what the tab opens: the map it remembers, where it is still stored, readable and held
   *  by no tab; else, as a new tab, the most recently changed readable map, or the library where
   *  another tab holds that map; an empty map where nothing readable is stored. A duplicated tab
   *  remembers its original's map, finds it held and starts as a new tab. A page opened for one map
   *  (`wanted`) opens that map before any other where it is stored and readable, or the library with
   *  it marked where another tab holds it. Rejects when the library could not be read. With `offered`
   *  the map the tab finds for itself is only named, not held: a start that offers it leaves it free,
   *  so every tab that finds it may offer it, and the tab that opens it takes it then (`reserve`). */
  start(wanted?: string | null, offered?: boolean): Promise<TabStart>;
  /** Holds map `id` for this tab without making it the tab's map, as a start does for the map it
   *  opens: no other tab opens it meanwhile, and the tab goes on writing the map it has. `held`
   *  where another tab holds it. `unready`, with the map left free, where the store refused to take
   *  in what the journal holds of the map: a tab that took the map then would open it without its
   *  newest save, so the next asking tries again; `unread`, as `unready`, where the journal itself
   *  could not be read. A map held earlier this way is let go. */
  reserve(id: string): Promise<'reserved' | 'held' | 'unready' | 'unread'>;
  /** The map held for this tab to be opened (`reserve`, `takeToOpen`, `start`), null where none is. */
  opening(): string | null;
  /** Lets go the map held for the tab (`reserve`, `start`), which stays stored. */
  unreserve(): void;
  /** Runs `work` on map `id`, which is not the tab's, while the tab holds the map's lock, and lets
   *  it go after: what the journal holds of the map is taken in and the record claimed first, as for
   *  a map held to be opened, so `work` reads and writes the record as no other tab can meanwhile.
   *  `held`, with nothing run, where a tab holds the map, this one included; `unready`, with nothing
   *  run, where the store refused to take the map's journal in, unless the work runs `anyway`, as a
   *  deletion does, which needs nothing of the map. The map held for the tab (`reserve`) is left as
   *  it is. Where the browser keeps one map there is none to hold. */
  holding<T>(id: string, work: () => Promise<T>, anyway?: boolean): Promise<T | 'held' | 'unready'>;
  /** Makes `id` the tab's map, which it then writes: `held`, with nothing changed, where another
   *  tab holds it. The caller has installed, or is installing, that map's content. The map the tab
   *  had is let go. A tab that comes back to a map it left, with the map as it remembers it on
   *  screen, says what its next save of the map would have carried as it left (`left`,
   *  `MapLibrary.next`): `moved`, with the map let go again and nothing bound, where the record
   *  holds another save since or the store did not give the map to this tab. */
  bind(id: string, left?: MapStamp): Promise<'bound' | 'held' | 'moved'>;
  /** Lets the tab's map go, which stays stored: the tab has no stored map, and its next save that
   *  holds something makes a new record. Nothing on the one slot, which stays the tab's map, and
   *  nothing for a tab that has no map, which keeps what it remembers for its start. */
  release(): void;
  /** Takes map `id` from the tab that holds it and holds it for this tab: that tab is asked to save
   *  and let go and stands paused, and where it has not answered within `TAKE_OVER_WAIT_MS` the lock
   *  is taken from it. For a map about to be read and installed, which `bind` then makes the tab's:
   *  the map on screen is still the one the tab had, so nothing is written to `id` meanwhile, and
   *  the lock never stands free between the two tabs, where the tab that lost it would take it for
   *  its own again. Nothing is held where the store refused to take the map's journal in: the tab
   *  that was asked to let go is told that its map came back (`onReturned`). Answers `taken` where
   *  the map is held for the tab; else `returned` where a tab that had it was asked to let it go
   *  and was told it has it back, and `unready` where no living tab had the map (its lock was free)
   *  or the record was claimed, so none may take it back; `unread` where the journal could not be
   *  read, a tab that was asked being told it has the map back; `handed` where the claim of the
   *  record did not reach the store and the tab that was asked has the map back. A claim the store
   *  refused still takes the map: the tab then writes the record only once a claim is taken. */
  takeToOpen(id: string): Promise<'taken' | 'unready' | 'returned' | 'unread' | 'handed'>;
  /** Where the store refused to take in the newest save the journal holds of map `id` and no tab
   *  holds the map: copies that save to a map of its own, a new id held for this tab to be opened
   *  (`bind` makes it the tab's), with its own journal entry, and its record where the store takes
   *  it. The map's own journal saves stay as they are, and its record takes them in once the store
   *  does, so the content may stand in both maps. Answers the new id, the save and whether the store
   *  said it has no room (`full`); null, with nothing made, where a tab holds the map, the journal
   *  holds no save of it this build reads, or neither carrier of the journal took the copy's entry. */
  apart(id: string): Promise<{ id: string; save: string; full: boolean } | null>;
  /** Hears that the map another tab asked this tab for was not taken after all, while this tab
   *  stands paused on it (`takeBack`). Returns the stop. */
  onReturned(listener: () => void): () => void;
  /** Hears that the tab's save went to a separate map, which the tab goes on editing, because
   *  another tab saved the map first while this tab's claim of it was refused. */
  onParted(listener: () => void): () => void;
  /** Makes the map this tab stands paused on its own again with no word to the store: for a map
   *  the tab that asked for it did not take, whose record so stands as this tab left it and is
   *  still this tab's binding's. False, with nothing changed, where another tab holds the map. */
  takeBack(id: string): Promise<boolean>;
  /** The maps other tabs hold. */
  heldElsewhere(): Promise<ReadonlySet<string>>;
  /** Stores a save of the tab's live map, as the autosave's sink: in the tab's record, or, where the
   *  tab has none and the save is `worthy`, as a new record that becomes the tab's map. A save that
   *  is not `immediate` first asks the browser whether the tab still holds its lock, which a tab
   *  waking from a freeze cannot know; an `immediate` one, made as the page is hidden or left, goes
   *  by what the tab knows and is written to the journal first, on the calling thread, since the
   *  database may never commit a write begun then; the journal entry goes once the record is
   *  stored, and one left behind is taken in at the next start. The slot answers before the call returns. */
  write(save: string, facts: MapFacts, how?: SinkOptions): SinkWrite | Promise<SinkWrite>;
  /** The map the tab has now, as a count that goes up whenever the tab takes or leaves a map: what
   *  is made of the map on screen (a save, a value kept with it) is handed back with it, so that it
   *  goes to that map or nowhere (`left`). */
  made(): number;
  /** Whether the journal would not take an entry of the tab's map now, by the size of the save this
   *  page last stored or read of it: local storage is full, as another page of an origin a host
   *  shares can leave it. False for a tab with no stored map of its own and where the journal
   *  cannot be asked. A save made then is handed over `prompt`: stored at once, journaled nowhere. */
  starved(): boolean;
  /** Keeps `value` with the tab's map under `name` (null removes it), as `write` stores a save: one
   *  made as the page is hidden or left (`immediate`) is journaled first. `unkept`, with nothing
   *  stored, while the tab has no stored map or stands paused; `left`, with nothing stored, where
   *  the value was `made` for a map the tab has left or lost since. */
  keep(name: string, value: string | null, immediate?: boolean, made?: number): MapWrite | 'unkept' | 'left' | Promise<MapWrite | 'unkept' | 'left'>;
  /** What is kept with the tab's map under `name`, null where nothing is or the tab has no stored map. */
  kept(name: string): string | null | Promise<string | null>;
  /** Runs `work` in one tab of the browser at a time, after every tab that asked before this one:
   *  what a start does once for the whole browser, as taking in the slot of earlier releases. */
  alone<T>(work: () => Promise<T>): Promise<T>;
  /** Tells the other tabs that the stored maps changed in this one (`TabMessage` `moved`); the tab
   *  says so itself whenever its own standing to a map changes. */
  tell(): void;
  /** Hears another tab say that the stored maps, or which tab has which open, changed; returns the stop. */
  onTold(listener: () => void): () => void;
  /** Registers what the tab does before it lets its map go to another tab (its owed save, awaited);
   *  returns the release. */
  onLetGo(run: () => void | Promise<void>): () => void;
  /** Stops listening to the other tabs and lets the tab's lock go. */
  dispose(): void;
}

/** How long a tab asked to let its map go is given to answer, in ms: a tab the browser froze never does. */
export const TAKE_OVER_WAIT_MS = 1500;

/** The lock a tab holds while it does what one tab at a time does at a start. */
const START_LOCK = 'petit-maps-start';
const LOCK_PREFIX = 'petit-map:';
const lockName = (id: string): string => `${LOCK_PREFIX}${id}`;

/** The room a journal entry of a save `chars` long is asked to find: the save, its facts and what
 *  one burst of edits may add, in characters. */
const journalRoom = (chars: number): number => Math.ceil(chars * 1.05) + 4096;

/** The journal's format: an entry says what it was made for, the record's stamp, so it is taken in
 *  by that and by no clock. */
const JOURNAL = 2;
/** The journal's key of the saves binding `bind` made of map `id`. Each binding has its own, so a
 *  page that journals after another tab took its map writes over nothing that tab journaled. */
const saveKey = (id: string, bind: number): string => `${id}@${bind}`;
/** The journal's key of what binding `bind` kept with map `id` under `name`, one per binding as a save's. */
const keptKey = (id: string, bind: number, name: string): string => `${saveKey(id, bind)}/${name}`;
/** The journal's key of the copy made of the save under `key` (`TabMap.apart`), which says that copy's id. */
const copyKey = (key: string): string => `${key}~copy`;
const isCopyKey = (key: string): boolean => key.endsWith('~copy');
/** Whether journal key `key` holds a save of map `id`; the bare id is the key of earlier builds. */
const isSaveKey = (id: string, key: string): boolean => key === id || (key.startsWith(`${id}@`) && !key.includes('/') && !isCopyKey(key));
/** The name a kept value's key keeps it under: `<id>@<bind>/<name>`, or `<id>/<name>` as earlier builds wrote it. */
const keptName = (key: string): string => key.slice(key.indexOf('/') + 1);
/** The map a journal key belongs to: a save's, that of a value kept with it, or that of the save a copy was made of. */
const mapOfKey = (key: string): string => key.replace(/~copy$/, '').split(/[@/~]/, 1)[0] ?? key;
/** Whether journal entry `text` was made by a tab that holds the map's lock but whose claim of the
 *  record the store did not take (`TabMap.write`): its binding is not the record's. */
const isUnclaimed = (text: string): boolean => {
  try {
    return (JSON.parse(text) as { unclaimed?: unknown }).unclaimed === true;
  } catch {
    return false;
  }
};
/** The id of the copy marker `text` names, where it was made of `saved`; null otherwise. */
const copiedFrom = (text: string, saved: { stamp: MapStamp; n: number }): string | null => {
  try {
    const { copy, bind, seq, n } = JSON.parse(text) as Record<string, unknown>;
    return typeof copy === 'string' && bind === saved.stamp.bind && seq === saved.stamp.seq && n === saved.n ? copy : null;
  } catch {
    return null;
  }
};
/** The id of the copy marker `text` names, whatever save it was made of. */
const copyOf = (text: string): string | null => {
  try {
    const { copy } = JSON.parse(text) as Record<string, unknown>;
    return typeof copy === 'string' ? copy : null;
  } catch {
    return null;
  }
};
/** What copy markers `texts` say landed in their copy: under each journal key, the place of the
 *  newest value kept there that landed. A pass that finds it, or an earlier value under that key,
 *  still in the journal, as where the database's copy would not let it go, lands it nowhere again,
 *  whatever the copy has kept since. */
const landedOf = (texts: readonly string[]): Map<string, number> => {
  const landed = new Map<string, number>();
  for (const text of texts) {
    try {
      const said = (JSON.parse(text) as { landed?: unknown }).landed;
      if (!said || typeof said !== 'object') continue;
      for (const [key, seq] of Object.entries(said)) if (counted(seq) && seq > (landed.get(key) ?? -1)) landed.set(key, seq);
    } catch {
      // A marker that says nothing of what landed.
    }
  }
  return landed;
};
/** Orders journaled saves newest first, as the record would take them. */
const newerFirst = (a: { stamp: MapStamp; n: number }, b: { stamp: MapStamp; n: number }): number =>
  b.stamp.bind - a.stamp.bind || b.stamp.seq - a.stamp.seq || b.n - a.n;
/** What a tab whose claim the store did not take left of a map under its own key `of`: its entries
 *  (`group`) and its save among them, null where it left only kept values. */
interface LeftApart { of: string; group: readonly { key: string; text: string }[]; saved: ReturnType<typeof journaledSave> }
const counted = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** A journaled save of a map: when it was written, the stamp it was made for (`first` for a map
 *  nothing was stored of yet), its place among the writes of the page that made it (`n`), the
 *  facts of its map and its text. Null for a text that is not an entry of this format, which a
 *  later build may have written and this one leaves where it is. */
function journaledSave(id: string, text: string): { at: number; stamp: MapStamp & { first?: boolean }; n: number; facts: MapFacts; save: string } | null {
  try {
    const { v, at, bind, seq, n, first, facts, save } = JSON.parse(text) as Record<string, unknown>;
    if (v !== JOURNAL || typeof at !== 'number' || !Number.isFinite(at) || !counted(bind) || !counted(seq)) return null;
    if (typeof save !== 'string' || !facts || typeof facts !== 'object') return null;
    const entry = admitMapEntry(id, { ...facts, createdAt: at, changedAt: at });
    if (!entry) return null;
    const { title, templateId, planetName, objects, terrainCells, titleHeld } = entry;
    return {
      at, stamp: { bind, seq, ...(first === true ? { first: true } : {}) }, n: counted(n) ? n : 0, save,
      facts: { title, templateId, planetName, objects, terrainCells, ...(titleHeld ? { titleHeld: true as const } : {}) },
    };
  } catch {
    return null;
  }
}

/** What the journal holds as kept with a map under one name, and the stamp it was kept for. */
function journaledKept(text: string): { value: string | null; stamp: MapStamp } | null {
  try {
    const { v, bind, seq, value } = JSON.parse(text) as Record<string, unknown>;
    return v === JOURNAL && counted(bind) && counted(seq) && (value === null || typeof value === 'string') ? { value, stamp: { bind, seq } } : null;
  } catch {
    return null;
  }
}

export function createTabMap(library: MapLibrary, ports: TabPorts, now: () => number = Date.now): TabMap {
  const locked = library.kind === 'many';
  // The slot is every tab's map from the start: there is no other place for a save to go.
  let state: TabMapState = locked ? { id: null, status: 'none' } : { id: library.newId(), status: 'own' };
  /** The lock of the tab's map, and the lock of a map held for the tab until it is bound to it. */
  let hold: { id: string; lock: TabLockHold } | null = null;
  let reserved: { id: string; lock: TabLockHold } | null = null;
  /** The maps whose locks this tab holds while work runs on them (`holding`): its own, never another tab's. */
  const working = new Set<string>();
  /** The locks this tab let go that the browser still holds for it until `freed`, with their maps: its own, never another tab's. */
  const freeing = new Map<TabLockHold, string>();
  const freeLock = (id: string, lock: TabLockHold): void => {
    freeing.set(lock, id);
    void lock.freed.then(() => freeing.delete(lock));
    lock.release();
  };
  const unreserve = (): void => {
    if (reserved) freeLock(reserved.id, reserved.lock);
    reserved = null;
  };
  /** What a tab does with a map's lock just taken, before it reads the map: what the journal holds
   *  of the map is taken in, as the tab that had it left it, and then the record is claimed, so no
   *  write of that tab lands from here on. `refused`, with nothing claimed, where the store refused
   *  the take-in or could not be reached for it: a claim would make the entry another binding's,
   *  which the record never takes; `claimed` where it refused what reached the journal as the record
   *  was claimed, which no tab that had the map before then may take back, since its binding is not
   *  the record's. `unclaimed` where the claim did not reach the store, rejected included: a tab that
   *  had the map and was asked for it still writes it, so it gets the map back; a lock that was free
   *  had no living tab behind it, and the map opens. A claim the store refused, as when it is full,
   *  is no such case: what the tab that had it writes is refused as well. Never rejects: a store
   *  that could not be read is one not reached. */
  const ready = async (id: string): Promise<'ready' | 'refused' | 'claimed' | 'unclaimed' | 'unreached' | 'unread'> => {
    const took = async (): Promise<boolean | 'unread'> => takeIn(id).catch(() => false);
    const first = await took();
    if (first === 'unread') return 'unread';
    if (!first) return 'refused';
    const claim = await library.claim(id).catch((): 'unavailable' => 'unavailable');
    // A page being closed journals its last save after the browser let its lock go: what it wrote
    // while the record was claimed is taken in before the map is read.
    const after = await took();
    if (claim !== 'stored' && claim !== 'gone') {
      if (after !== true) return after === 'unread' ? 'unread' : 'refused';
      return claim === 'unavailable' ? 'unreached' : 'unclaimed';
    }
    if (after !== true) return 'claimed';
    owed.delete(id);
    owedFrom.delete(id);
    parted.delete(id);
    return 'ready';
  };
  /** The maps this tab holds the lock of whose record the store did not let it claim: it opens them,
   *  as a take-over is never refused, but writes no save under the binding of the tab before it. Its
   *  saves and kept values go to the journal under a key of its own (`ownKey`), and its next save
   *  claims the record first, which lets it write once the store takes the claim and the record
   *  still holds what the tab read of it. */
  const owed = new Set<string>();
  /** What each owed map kept as the tab took it: a value the record keeps otherwise by the time the
   *  claim is taken was kept since by the tab before, as a save stored since would be. */
  const owedFrom = new Map<string, Promise<ReadonlyMap<string, string | null> | null>>();
  const owe = (id: string): void => {
    owed.add(id);
    owedFrom.set(id, Promise.all(Object.values(MAP_ATTACHMENTS).map(async (name) => [name, await library.attachment(id, name)] as const))
      .then((read) => new Map(read), () => null));
  };
  /** Whether owed map `id` keeps a value other than it kept as the tab took it; true where either reading failed. */
  const keptMoved = async (id: string): Promise<boolean> => {
    const from = await owedFrom.get(id);
    if (!from) return true;
    for (const [name, value] of from) {
      if ((await Promise.resolve(library.attachment(id, name)).catch(() => undefined)) !== value) return true;
    }
    return false;
  };
  /** Owed maps whose claim was taken after the record moved past what the tab read: the tab's next
   *  save goes to a separate map, and the record keeps what another tab stored in it. */
  const parted = new Set<string>();
  /** What the tab kept with each owed map, by name: it goes with the save that ends the debt. */
  const owedKept = new Map<string, Map<string, { value: string | null; key: string; write: number }>>();
  const partedSignal = createSignal<void>(undefined, (err) => console.error('[tab-map] listener failed:', err));
  /** The separate map each owed map's saves went to (`part`), and the one whose first stored save the
   *  tab has not yet said it went apart for. */
  const partedTo = new Map<string, string>();
  let unannounced: string | null = null;
  const nonce = library.newId();
  const ownKey = (id: string, bind: number): string => `${saveKey(id, bind)}~${nonce}`;
  /** Claims owed map `id`: `clear` where the record is this tab's to write now, `moved` where the
   *  claim was taken but the record moved past what the tab read of it, else the claim's answer. */
  const settle = async (id: string): Promise<'clear' | 'moved' | Exclude<MapWrite, 'stored' | 'gone'>> => {
    if (parted.has(id)) return 'moved';
    const before = library.next(id);
    const claim = await library.claim(id).catch((): 'unavailable' => 'unavailable');
    if (claim !== 'stored' && claim !== 'gone') return claim;
    if (claim === 'stored' && (library.next(id).seq !== before.seq || await keptMoved(id))) {
      parted.add(id);
      return 'moved';
    }
    owed.delete(id);
    owedFrom.delete(id);
    return 'clear';
  };
  const reserve = async (id: string): Promise<'reserved' | 'held' | 'unready' | 'unread'> => {
    if (!locked || reserved?.id === id || hold?.id === id) return 'reserved';
    const lock = await ports.locks.take(lockName(id));
    if (!lock) return 'held';
    const how = await ready(id);
    if (how !== 'ready' && how !== 'unclaimed' && how !== 'unreached') {
      freeLock(id, lock);
      await lock.freed;
      return how === 'unread' ? 'unread' : 'unready';
    }
    if (how !== 'ready') owe(id);
    unreserve();
    reserved = { id, lock };
    return 'reserved';
  };
  let letGo: (() => void | Promise<void>) | null = null;
  const moved = createSignal<void>(undefined, (err) => console.error('[tab-map] listener failed:', err));
  const tell = (): void => { if (locked) ports.channel.post({ kind: 'moved' }); };
  /** Counts the maps the tab has had: it goes up whenever the tab takes or leaves a map or is
   *  paused, and stays as a new map gets its record, which is the same map as before. */
  let binding = 0;
  const set = (id: string | null, status: TabMapState['status']): void => {
    if (state.id === id && state.status === status) return;
    state = { id, status };
    binding++;
    moved.emit();
    tell();
  };
  const drop = (): void => {
    if (hold) freeLock(hold.id, hold.lock);
    hold = null;
  };
  const keep = (id: string, lock: TabLockHold): void => {
    drop();
    const mine = { id, lock };
    hold = mine;
    void lock.lost.then(() => {
      if (hold !== mine) return;
      hold = null;
      void claim(id);
    });
  };
  /** Takes the lock of the tab's map `id` where the tab holds none: for a record it just made, and
   *  after its lock was lost. Only a lock another tab holds pauses the tab: that tab took the map
   *  over. A lock the browser will not give and no other tab holds is no take-over, as a page being
   *  closed finds once the browser let its locks go, before the page hears that it leaves; the tab
   *  goes on as it was, so the save it makes as it leaves is still made. */
  const claim = async (id: string): Promise<void> => {
    const mine = (): boolean => state.id === id && state.status === 'own' && hold === null;
    if (!mine()) return;
    const lock = await ports.locks.take(lockName(id));
    if (lock) {
      if (mine()) keep(id, lock);
      else freeLock(id, lock);
      return;
    }
    const taken = await ports.locks.heldByOther(lockName(id)).catch(() => false);
    if (taken && mine()) set(id, 'paused');
  };
  const own = (id: string): void => {
    ports.session.set(id);
    set(id, 'own');
  };

  /** The lock of map `id` for this tab: the one held for the tab already, a free one, or the one
   *  taken from the tab that holds it, which is asked to save and let go first and loses the lock
   *  where it has not answered within `TAKE_OVER_WAIT_MS`. */
  const taken = async (id: string): Promise<TabLockHold | 'unready' | 'returned' | 'unread' | 'handed'> => {
    if (reserved?.id === id) {
      const { lock } = reserved;
      reserved = null;
      return lock;
    }
    /** `lock` once the map is ready to be read; else, with the lock let go and freed, `returned`
     *  where a tab was asked for the map and nothing of it was claimed, which tab is told that it has
     *  it back, and `unready` where none was asked or the record is claimed; `unread` where the
     *  journal could not be read, a tab that was asked being told that it has the map back. */
    const readied = async (lock: TabLockHold, asked = false): Promise<TabLockHold | 'unready' | 'returned' | 'unread' | 'handed'> => {
      const how = await ready(id);
      if (how === 'ready') return lock;
      if (how === 'unclaimed' || (how === 'unreached' && !asked)) {
        owe(id);
        return lock;
      }
      freeLock(id, lock);
      await lock.freed;
      if (how === 'unreached') {
        // The tab that was asked still holds the record's binding and goes on with the map.
        ports.channel.post({ kind: 'returned', id });
        return 'handed';
      }
      if (how === 'unread') {
        if (asked) ports.channel.post({ kind: 'returned', id });
        return 'unread';
      }
      if (!asked || how === 'claimed') return 'unready';
      ports.channel.post({ kind: 'returned', id });
      return 'returned';
    };
    const free = await ports.locks.take(lockName(id));
    if (free) return readied(free);
    let stop = (): void => {};
    const answered = new Promise<void>((resolve) => {
      stop = ports.channel.listen((message) => { if (message.kind === 'released' && message.id === id) resolve(); });
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<void>((resolve) => { timer = setTimeout(resolve, TAKE_OVER_WAIT_MS); });
    ports.channel.post({ kind: 'release', id });
    await Promise.race([answered, waited]);
    clearTimeout(timer);
    stop();
    return readied(await ports.locks.steal(lockName(id)), true);
  };

  /** Counts this tab's writes, and for each journal key the write that last wrote it and its text. */
  let writes = 0;
  const journaled = new Map<string, { write: number; text: string }>();
  const journal = (key: string, text: string, write: number): void => {
    const taken = ports.journal.set(key, text);
    void ports.deepJournal?.set(key, text).catch(() => false);
    if (taken || ports.deepJournal) journaled.set(key, { write, text });
  };
  /** Removes the journal's entry under `key` where it still holds `text`: a tab that took the map
   *  since journals under the same key, and that entry is its own until its record holds it.
   *  Resolves whether the database's copy holds it no longer. */
  const unjournal = (key: string, text: string): Promise<boolean> => {
    if (ports.journal.all().some((entry) => entry.key === key && entry.text === text)) ports.journal.remove(key);
    const deep = ports.deepJournal;
    if (!deep) return Promise.resolve(true);
    return deep.all().then((entries) => (entries.some((entry) => entry.key === key && entry.text === text)
      ? deep.remove(key).catch(() => false) : true)).catch(() => false);
  };
  /** What both carriers of the journal hold, an entry once where both hold the same text. Where
   *  local storage had no room for a later save, it holds the earlier one and the database the later.
   *  Null where the database's copy could not be read: what it holds is not known, which is not nothing. */
  const journalEntries = async (): Promise<{ key: string; text: string }[] | null> => {
    const local = ports.journal.all();
    const deep = ports.deepJournal ? await ports.deepJournal.all().catch(() => null) : [];
    if (deep === null) return null;
    return [...local, ...deep.filter(({ key, text }) => !local.some((entry) => entry.key === key && entry.text === text))];
  };
  /** Once write `write` is stored, the journal entry it or an earlier write left under `key` says
   *  nothing new, nor does one whose map is gone. One whose write found the map another binding's
   *  stays: no record is known to hold it, and the next take-in judges it. */
  const landed = (key: string, write: number) => <T,>(how: T): T => {
    const mine = journaled.get(key);
    if ((how === 'stored' || how === 'gone') && mine && mine.write <= write) {
      journaled.delete(key);
      void unjournal(key, mine.text);
    }
    return how;
  };
  /** A write the store judged made for a record that is another binding's now, or gone: the map is
   *  not this tab's to write, whatever the tab believed, and it stands paused. */
  const judged = (id: string) => <T extends MapWrite>(how: T): T | 'paused' => {
    if (how !== 'stale' && how !== 'gone') return how;
    if (state.id === id && state.status === 'own') {
      drop();
      set(id, 'paused');
    }
    return 'paused';
  };
  const stored = (id: string, save: string, facts: MapFacts, immediate: boolean): SinkWrite | Promise<SinkWrite> => {
    if (locked && owed.has(id)) {
      // Journaled under the tab's own key, then the record claimed: the save is written only once it is.
      const write = ++writes;
      const { bind, seq } = library.next(id);
      const key = ownKey(id, bind);
      if (immediate) journal(key, JSON.stringify({ v: JOURNAL, at: now(), bind, seq, n: write, unclaimed: true, facts, save }), write);
      return settle(id).then((how): SinkWrite | Promise<SinkWrite> => {
        if (how === 'moved') return part(id, { key, write }, save, facts, immediate);
        if (how !== 'clear') return how;
        const ended = after(stored(id, save, facts, false), (end) => landed(key, write)(end));
        void flushKept(id);
        return ended;
      });
    }
    const write = ++writes;
    const { bind, seq, first } = library.next(id);
    const key = saveKey(id, bind);
    const entry = { v: JOURNAL, at: now(), bind, seq, n: write, ...(first ? { first: true } : {}), facts, save };
    if (locked && immediate) journal(key, JSON.stringify(entry), write);
    const how = library.write(id, save, facts);
    return after(how, (ended) => {
      if (ended === 'stored' && unannounced === id) {
        unannounced = null;
        partedSignal.emit();
      }
      return judged(id)(landed(key, write)(ended));
    });
  };

  /** Stores what the tab keeps with map `id` under `name`, under the record's binding. */
  const keepNow = (id: string, name: string, value: string | null, immediate: boolean): MapWrite | 'left' | Promise<MapWrite | 'left'> => {
    const { bind } = library.next(id);
    const key = keptKey(id, bind, name);
    const write = ++writes;
    if (locked && immediate) journal(key, JSON.stringify({ v: JOURNAL, bind, seq: write, value }), write);
    const how = library.setAttachment(id, name, value, locked ? write : undefined);
    const ended = (kept: MapWrite): MapWrite | 'left' => (judged(id)(landed(key, write)(kept)) === 'paused' ? 'left' : kept);
    return after(how, ended);
  };
  /** Stores what the tab kept with owed map `id` with map `to`, once `id`'s debt has ended. */
  const flushKept = (id: string, to: string = id): Map<string, MapWrite | 'left' | Promise<MapWrite | 'left'>> => {
    const held = owedKept.get(id);
    owedKept.delete(id);
    const answers = new Map<string, MapWrite | 'left' | Promise<MapWrite | 'left'>>();
    for (const [name, { value, key, write }] of held ?? []) {
      answers.set(name, after(keepNow(to, name, value, false), (how) => (how === 'stored' ? landed(key, write)(how) : how)));
    }
    return answers;
  };
  /** The save of owed map `id` made after the record moved past what the tab read: it goes to a
   *  separate map, which the tab goes on editing, and the record keeps what another tab stored in it. */
  const part = (id: string, journaledAs: { key: string; write: number }, save: string, facts: MapFacts, immediate: boolean): SinkWrite | Promise<SinkWrite> => {
    const { key, write } = journaledAs;
    owed.delete(id);
    owedFrom.delete(id);
    parted.delete(id);
    // A save that waited on the same claim goes to the separate map the first one made.
    const made = partedTo.get(id);
    if (made !== undefined && state.id === made && state.status === 'own') return after(stored(made, save, facts, immediate), (ended) => (ended === 'stored' ? landed(key, write)(ended) : ended));
    if (state.id !== id || state.status !== 'own') return 'paused';
    const copy = library.newId();
    partedTo.set(id, copy);
    drop();
    ports.session.set(copy);
    // The same map on screen as before, so the binding stays and what is kept for it follows.
    state = { id: copy, status: 'own' };
    void claim(copy);
    unannounced = copy;
    const how = stored(copy, save, facts, immediate);
    moved.emit();
    tell();
    return after(how, (ended) => {
      if (ended !== 'stored') return ended;
      landed(key, write)(ended);
      void flushKept(id, copy);
      return ended;
    });
  };

  /** Lands what another tab left under `of` (`group`) in its separate map `copy`, which the copy
   *  markers `named` name: the newest value under each key, as a value kept later under the same key
   *  replaced the one before; one the copy holds another value under its name since, which never
   *  landed there, goes with a further separate map. The marker then says what landed, before the
   *  entries go, and goes itself once no carrier holds any. Whether every entry landed. */
  const landApart = async (id: string, { of, group, saved }: LeftApart, copy: string, named: readonly string[]): Promise<boolean> => {
    const before = landedOf(named);
    const landedNow = new Map(before);
    const newest = new Map<string, { key: string; text: string; kept: NonNullable<ReturnType<typeof journaledKept>> }>();
    for (const { key, text } of group) {
      const kept = key === of ? null : journaledKept(text);
      const had = kept && newest.get(key);
      if (kept && (!had || kept.stamp.seq > had.kept.stamp.seq)) newest.set(key, { key, text, kept });
    }
    const astray: { key: string; text: string }[] = [];
    let landed = true;
    for (const { key, text, kept } of newest.values()) {
      if ((before.get(key) ?? -1) >= kept.stamp.seq) continue;
      const how = await library.restoreKept(copy, keptName(key), kept.value, { bind: 0, seq: kept.stamp.seq }).catch(() => 'unreached' as const);
      const holds = how === 'kept' ? await Promise.resolve(library.attachment(copy, keptName(key))).catch(() => undefined) : kept.value;
      if (holds !== kept.value) astray.push({ key, text });
      else if (how !== 'stored' && how !== 'kept') landed = false;
      else landedNow.set(key, kept.stamp.seq);
    }
    if (astray.length > 0) {
      if ((await apartOf(id, { of: `${of}~${copy}`, group: astray, saved })) === 'stored') {
        for (const { key } of astray) landedNow.set(key, newest.get(key)!.kept.stamp.seq);
      } else landed = false;
    }
    const grew = [...landedNow].some(([key, seq]) => before.get(key) !== seq);
    const marker = grew ? JSON.stringify({ ...(JSON.parse(named[0]!) as object), landed: Object.fromEntries(landedNow) }) : named[0]!;
    if (marker !== named[0]) {
      ports.journal.set(copyKey(of), marker);
      void ports.deepJournal?.set(copyKey(of), marker).catch(() => false);
    }
    if (!landed) return false;
    void Promise.all(group.map(({ key, text }) => unjournal(key, text)))
      .then((gone) => { if (gone.every(Boolean)) for (const text of new Set([...named, marker])) void unjournal(copyKey(of), text); });
    return true;
  };
  /** Makes the separate map of what another tab left under `of` (`group`): its save, else what map
   *  `id` holds now, with every value it kept, the map named first, in local storage at once, so a
   *  read of the database's copy before the entries go makes no other. */
  const apartOf = async (id: string, left: LeftApart): Promise<'stored' | 'refused' | 'full' | 'unreached' | 'owed' | 'kept'> => {
    const { of, group, saved } = left;
    let content = saved && { save: saved.save, facts: saved.facts, at: saved.at };
    if (!content) {
      const read = await library.read(id).catch((): 'unreached' => 'unreached');
      if (read === 'missing') {
        // The map was deleted since: what was kept with it goes with it.
        for (const { key, text } of group) void unjournal(key, text);
        return 'stored';
      }
      if (read === 'unreached' || read === 'unreadable') return 'unreached';
      const { entry, save } = read;
      content = {
        save, at: now(),
        facts: {
          title: entry.title, templateId: entry.templateId, planetName: entry.planetName, objects: entry.objects, terrainCells: entry.terrainCells,
          ...(entry.titleHeld ? { titleHeld: true as const } : {}),
        },
      };
    }
    const copy = library.newId();
    const how = await library.restore(copy, content.save, content.facts, content.at, { bind: 0, seq: 1, first: true }).catch(() => 'unreached' as const);
    if (how !== 'stored') return how;
    const named = JSON.stringify({ v: JOURNAL, copy, ...(saved ? { bind: saved.stamp.bind, seq: saved.stamp.seq, n: saved.n } : {}) });
    ports.journal.set(copyKey(of), named);
    void ports.deepJournal?.set(copyKey(of), named).catch(() => false);
    return (await landApart(id, left, copy, [named])) ? 'stored' : 'refused';
  };

  /** Takes into the library what the journal holds of map `id`: its saves, the newest first, then
   *  what was kept with the map. An entry leaves the journal only once the record holds it (it was
   *  stored now, or its own binding has stored that save or a later one), once its map was deleted,
   *  or once a later binding has saved the map past it. Any other stays: one that is not of this
   *  build's format, one this build cannot read, and one the store refused or could not be reached
   *  for. False where the store refused or was not reached for an entry that is not this tab's own,
   *  whose content the tab would open the map without, and where the journal's database copy or the
   *  store could not be read. */
  /** The maps whose last take-in the store refused for want of room. */
  const full = new Set<string>();
  const takeIn = async (id: string): Promise<boolean | 'unread'> => {
    const all = await journalEntries();
    if (all === null) return 'unread';
    const entries = all.filter(({ key }) => mapOfKey(key) === id);
    let waits = false;
    full.delete(id);
    // A save of a tab whose claim the store did not take is not the record's binding's: it goes
    // apart as a copy, so it neither lands over what the record holds since nor is let go. Until the
    // store takes the copy, no tab opens the map without it, as for any save the store refused.
    let refused = false;
    // What a tab whose claim the store did not take left of the map (under `ownKey`: its save, what
    // it kept, or what it kept alone) is not the record's binding's: it goes apart as one separate map
    // per such tab, holding its save or else what the record holds now, with everything it kept, and
    // lands over nothing. Until the store takes that map, no tab opens the map without the save.
    const groups = new Map<string, { key: string; text: string }[]>();
    for (const each of entries) {
      if (isCopyKey(each.key) || !isUnclaimed(each.text) || journaled.get(each.key)?.text === each.text) continue;
      const of = each.key.includes('/') ? each.key.slice(0, each.key.indexOf('/')) : each.key;
      groups.set(of, [...(groups.get(of) ?? []), each]);
    }
    for (const [of, group] of groups) {
      const lefts = group.filter(({ key }) => key === of).map(({ text }) => journaledSave(id, text));
      const readable = lefts.flatMap((each) => (each && library.reads(each.save) ? [each] : []));
      // A save this build cannot read waits for a build that reads it, with what was kept beside it.
      if (readable.length < lefts.length) continue;
      // Where local storage kept an earlier save of the tab and the database's copy a later one, the later goes apart.
      const saved = readable.sort(newerFirst)[0] ?? null;
      const madeOf = (text: string): string | null => (saved ? copiedFrom(text, saved) : copyOf(text));
      const markers = entries.filter(({ key }) => key === copyKey(of));
      const made = markers.map(({ text }) => madeOf(text)).find((each) => each !== null) ?? null;
      if (made !== null) {
        const named = markers.filter(({ text }) => madeOf(text) === made).map(({ text }) => text);
        const listed = async (): Promise<boolean> => (await library.list().catch(() => [])).some((entry) => entry.id === made);
        const waiting = all.some((each) => mapOfKey(each.key) === made && isSaveKey(made, each.key));
        // The copy's own entry is taken in first where no tab has the copy.
        if (waiting && !(await ports.locks.names()).includes(lockName(made))) await takeIn(made);
        if (await listed()) {
          if (!(await landApart(id, { of, group, saved }, made, named))) refused ||= saved !== null;
          continue;
        }
        if (waiting) {
          refused ||= saved !== null;
          continue;
        }
      }
      const how = await apartOf(id, { of, group, saved });
      if (how === 'refused' || how === 'full' || how === 'unreached') {
        refused ||= saved !== null;
        if (how === 'full') full.add(id);
      }
    }
    const saves = entries.filter(({ key, text }) => isSaveKey(id, key) && !isUnclaimed(text))
      .map(({ key, text }) => ({ key, text, saved: journaledSave(id, text) }));
    const order = ({ saved }: typeof saves[number]): [number, number, number] => (saved ? [saved.stamp.bind, saved.stamp.seq, saved.n] : [-1, -1, -1]);
    saves.sort((a, b) => { const x = order(a), y = order(b); return y[0] - x[0] || y[1] - x[1] || y[2] - x[2]; });
    const left = new Set<string>();
    for (const { key, text, saved } of saves) {
      const how = saved ? await library.restore(id, saved.save, saved.facts, saved.at, saved.stamp).catch(() => 'unreached' as const) : 'owed';
      if (how === 'stored' || how === 'kept') void unjournal(key, text);
      else {
        waits = true;
        left.add(key);
      }
      // What this tab journaled itself is on its screen: it opens no map without it. A save the store
      // could not be reached for is not taken either: a tab that opened the map without it would save
      // the map past it, and the next take-in would let it go.
      if ((how === 'refused' || how === 'full' || how === 'unreached') && journaled.get(key)?.text !== text) {
        refused = true;
        if (how === 'full') full.add(id);
      }
    }
    // What says which copy was made of a save goes with that save, and that of another tab's
    // unclaimed save only once no carrier holds it: such a save goes nowhere but to its copy.
    for (const { key, text } of entries) {
      const base = key.slice(0, -copyKey('').length);
      if (isCopyKey(key) && !left.has(base) && !entries.some((each) => isUnclaimed(each.text) && (each.key === base || each.key.startsWith(`${base}/`)))) void unjournal(key, text);
    }
    // What was kept with the map after a save that waits is not kept with the record before that save.
    if (waits) return !refused;
    // The newest binding's first, as for saves: an earlier binding's then lands over nothing it kept.
    const kepts = entries.filter((entry) => !isSaveKey(id, entry.key) && !isCopyKey(entry.key) && !isUnclaimed(entry.text))
      .map(({ key, text }) => ({ key, text, kept: journaledKept(text) }));
    kepts.sort((a, b) => (b.kept?.stamp.bind ?? -1) - (a.kept?.stamp.bind ?? -1) || (b.kept?.stamp.seq ?? -1) - (a.kept?.stamp.seq ?? -1));
    for (const { key, text, kept } of kepts) {
      const how = kept ? await library.restoreKept(id, keptName(key), kept.value, kept.stamp).catch(() => 'unreached' as const) : 'owed';
      if (how === 'stored' || how === 'kept') void unjournal(key, text);
      if ((how === 'refused' || how === 'unreached') && journaled.get(key)?.text !== text) refused = true;
    }
    return !refused;
  };

  /** Takes into the library what the journal holds of maps no tab has open, one tab at a time; a map
   *  a tab holds is that tab's, and a tab that takes a map takes its journal in then (`ready`). */
  const takeInJournal = (): Promise<void> => ports.locks.alone(START_LOCK, async () => {
    const ids = new Set((await journalEntries())?.map(({ key }) => mapOfKey(key)));
    if (ids.size === 0) return;
    const open = new Set(await ports.locks.names());
    for (const id of ids) if (!open.has(lockName(id))) await takeIn(id);
  });

  const stopListening = ports.channel.listen((message) => {
    if (message.kind !== 'release' || state.id !== message.id || state.status !== 'own') return;
    const { id } = message;
    void (async () => {
      try { await letGo?.(); } catch (err) { console.error('[tab-map] the save before letting a map go failed:', err); }
      if (state.id !== id || state.status !== 'own') return;
      set(id, 'paused');
      drop();
      ports.channel.post({ kind: 'released', id });
    })();
  });

  return {
    state: () => state,
    subscribe: (listener) => moved.subscribe(() => listener()),
    async start(wanted = null, offered = false) {
      if (locked) await takeInJournal();
      const entries = (await library.list()).filter((entry) => !entry.unreadable);
      if (!locked) return entries[0] ? { open: entries[0].id } : { empty: true };
      if (wanted !== null) {
        // A page opened for a map this browser does not keep opens no other map as if it were that
        // one: the library shows what is kept here.
        if (!entries.some((entry) => entry.id === wanted)) return { library: null };
        const how = await reserve(wanted);
        return how === 'reserved' ? { open: wanted }
          : { library: wanted, ...(how === 'unready' ? { unready: true as const } : how === 'unread' ? { unread: true as const } : {}) };
      }
      // A map found to be offered is free where no tab holds its lock; one found to be opened is held from here.
      const mine = async (id: string): Promise<boolean> => (offered
        ? !(await ports.locks.names()).includes(lockName(id))
        : (await reserve(id)) === 'reserved');
      const remembered = ports.session.get();
      if (remembered !== null) {
        if (entries.some((entry) => entry.id === remembered) && (await mine(remembered))) return { open: remembered };
        ports.session.set(null);
      }
      const recent = entries[0];
      if (!recent) return { empty: true };
      return (await mine(recent.id)) ? { open: recent.id } : { library: recent.id };
    },
    reserve,
    opening: () => reserved?.id ?? null,
    unreserve,
    async bind(id, left) {
      if (!locked) return 'bound';
      if (hold?.id !== id) {
        if (reserved?.id !== id && (await reserve(id)) !== 'reserved') return 'held';
        const taken = reserved!;
        reserved = null;
        if (left) {
          // The claim just made gave the record this tab's binding, a later one than it left with;
          // the save that follows is the one the tab would have made next only where none came between.
          const now = library.next(id);
          if (now.bind <= left.bind || now.seq !== left.seq) {
            freeLock(id, taken.lock);
            return 'moved';
          }
        }
        keep(id, taken.lock);
      }
      own(id);
      return 'bound';
    },
    release() {
      // A tab with no map has none to let go: at a page's start, before the tab has asked what it
      // opens, the map it remembers from before a reload stays remembered.
      if (!locked || (state.status === 'none' && hold === null)) return;
      drop();
      ports.session.set(null);
      set(null, 'none');
    },
    async takeToOpen(id) {
      if (!locked || reserved?.id === id) return 'taken';
      const lock = await taken(id);
      if (typeof lock === 'string') return lock;
      unreserve();
      reserved = { id, lock };
      return 'taken';
    },
    async holding(id, work, anyway = false) {
      if (!locked) return work();
      if (hold?.id === id || reserved?.id === id) return 'held';
      const lock = await ports.locks.take(lockName(id));
      if (!lock) return 'held';
      working.add(id);
      try {
        const how = await ready(id);
        return how === 'ready' || how === 'unclaimed' || anyway ? await work() : 'unready';
      } finally {
        working.delete(id);
        freeLock(id, lock);
      }
    },
    async apart(id) {
      if (!locked || (await ports.locks.names()).includes(lockName(id))) return null;
      const all = (await journalEntries()) ?? [];
      type Saved = NonNullable<ReturnType<typeof journaledSave>>;
      // The newest save this build reads: a later build's stays in the journal for a build that reads it.
      const savesOf = (map: string): { key: string; text: string; saved: Saved }[] => all
        .filter(({ key }) => mapOfKey(key) === map && isSaveKey(map, key))
        .flatMap(({ key, text }) => { const saved = journaledSave(map, text); return saved && library.reads(saved.save) ? [{ key, text, saved }] : []; })
        .sort((a, b) => newerFirst(a.saved, b.saved));
      const found = savesOf(id)[0];
      if (!found) return null;
      const newest = found.saved;
      // A copy made of this save before, while the map still cannot take it, is opened again where it
      // still holds that save and no tab has it: no second copy is made.
      const marker = all.find(({ key }) => key === copyKey(found.key));
      const made = marker ? copiedFrom(marker.text, newest) : null;
      const again = made !== null ? await ports.locks.take(lockName(made)) : null;
      if (made !== null && again) {
        const entry = savesOf(made)[0];
        const read = await library.read(made).catch((): 'unreached' => 'unreached');
        const holds = read !== 'unreached' && read !== 'unreadable'
          && (entry ? entry.saved.save === newest.save : typeof read !== 'string' && read.save === newest.save);
        if (holds) {
          if (entry) journaled.set(entry.key, { write: ++writes, text: entry.text });
          unreserve();
          reserved = { id: made, lock: again };
          return { id: made, save: newest.save, full: full.has(id) };
        }
        freeLock(made, again);
      }
      // The copy's lock is held before anything of it is written: no other tab takes its entry in or opens it.
      const apartId = library.newId();
      const held = await ports.locks.take(lockName(apartId));
      if (!held) return null;
      const { bind, seq, first } = library.next(apartId);
      const key = saveKey(apartId, bind);
      const write = ++writes;
      const at = now();
      const { facts, save } = newest;
      const text = JSON.stringify({ v: JOURNAL, at, bind, seq, n: write, ...(first ? { first: true } : {}), facts, save });
      const giveUp = (): null => {
        if (journaled.get(key)?.text === text) journaled.delete(key);
        freeLock(apartId, held);
        return null;
      };
      try {
        const taken = ports.journal.set(key, text);
        const deep = ports.deepJournal ? await ports.deepJournal.set(key, text).catch(() => false) : false;
        if (!taken && !deep) return giveUp();
        journaled.set(key, { write, text });
        const named = JSON.stringify({ v: JOURNAL, copy: apartId, bind: newest.stamp.bind, seq: newest.stamp.seq, n: newest.n });
        ports.journal.set(copyKey(found.key), named);
        void ports.deepJournal?.set(copyKey(found.key), named).catch(() => false);
        // The record is made now where the store takes it, and this tab gets its stamp, by a claim or
        // else by reading it, so its saves land there; where the store does not take it, the entry
        // stays this tab's until a save of the copy is stored. A record this tab has no stamp of is
        // not opened: the copy stays stored, and its entry is taken in as any other.
        const how = await library.restore(apartId, save, facts, at, { bind, seq, ...(first ? { first: true } : {}) }).catch(() => 'unreached' as const);
        if (how === 'stored' || how === 'kept') {
          const stamped = (await library.claim(apartId).catch(() => 'unavailable' as const)) === 'stored'
            || typeof (await library.read(apartId).catch(() => 'missing' as const)) !== 'string';
          if (!stamped) return giveUp();
          journaled.delete(key);
          void unjournal(key, text);
        }
        unreserve();
        reserved = { id: apartId, lock: held };
        return { id: apartId, save, full: how === 'full' || full.has(id) };
      } catch {
        return giveUp();
      }
    },
    async heldElsewhere() {
      if (!locked) return new Set();
      // The browser answers with the locks as they stood when asked, so a lock this tab held or was letting go then is its own though it is free since.
      const then = [...working, ...freeing.values()];
      const names = await ports.locks.names();
      const mine = [hold?.id, reserved?.id, ...then, ...working, ...freeing.values()];
      return new Set(names.filter((name) => name.startsWith(LOCK_PREFIX)).map((name) => name.slice(LOCK_PREFIX.length)).filter((id) => !mine.includes(id)));
    },
    made: () => binding,
    starved: () => {
      if (!locked || !ports.journal.fits || state.status !== 'own' || state.id === null) return false;
      const chars = library.saveChars(state.id);
      return chars > 0 && !ports.journal.fits(journalRoom(chars));
    },
    write(save, facts, { immediate, worthy, made, prompt } = { immediate: false, worthy: true }) {
      // Made for a map the tab has left since: it is not this map's, and that map is no longer the tab's to write.
      if (made !== undefined && made !== binding) return 'left';
      if (state.status === 'paused') return 'paused';
      if (state.status === 'none' || state.id === null) {
        if (!worthy) return 'nothing';
        // A new map: its record's id is this tab's from the first save, and no other tab knows it.
        const id = library.newId();
        drop();
        ports.session.set(id);
        state = { id, status: 'own' };
        if (locked) void claim(id);
        // The record's write is issued before the tab says it has a map, so whatever is kept with
        // the map on that word (the assistant's session) waits behind the write that makes its record.
        const how = stored(id, save, facts, immediate);
        moved.emit();
        tell();
        return how;
      }
      const { id } = state;
      const held = hold;
      // A save made early for want of room in the journal goes straight to the store, whose guard
      // judges it as it judges a leaving page's: asking the lock first would only keep it waiting.
      if (!locked || immediate || prompt) return stored(id, save, facts, immediate);
      const still = (): SinkWrite | Promise<SinkWrite> => (state.id === id && state.status === 'own' ? stored(id, save, facts, false) : 'paused');
      // A tab without its lock, as after losing it to nobody, asks for it again before it writes.
      if (held?.id !== id) return claim(id).then(still);
      return held.lock.held().catch(() => true).then((mine) => {
        if (!mine && hold === held) {
          hold = null;
          return claim(id).then(still);
        }
        return still();
      });
    },
    keep(name, value, immediate = false, made) {
      if (made !== undefined && made !== binding) return 'left';
      const { id } = state;
      if (state.status !== 'own' || id === null) return 'unkept';
      // Kept under the record's binding only once this tab has claimed the record; journaled under
      // the tab's own key first, which a later take-in keeps with the save it goes with.
      if (locked && owed.has(id)) {
        const at = binding;
        const key = `${ownKey(id, library.next(id).bind)}/${name}`;
        const write = ++writes;
        const text = JSON.stringify({ v: JOURNAL, bind: 0, seq: write, unclaimed: true, value });
        if (immediate) journal(key, text, write);
        owedKept.set(id, (owedKept.get(id) ?? new Map()).set(name, { value, key, write }));
        return settle(id).then((how) => {
          // Held, in the journal as well, for the save that goes apart: the record is not this tab's
          // to keep anything with, and the separate map takes it whole.
          if (how === 'moved') {
            if (journaled.get(key)?.text !== text) journal(key, text, write);
            return 'stored' as const;
          }
          if (how !== 'clear') return how;
          if (binding !== at || state.id !== id || state.status !== 'own') return 'left' as const;
          return flushKept(id).get(name) ?? 'stored';
        });
      }
      return keepNow(id, name, value, immediate);
    },
    kept: (name) => (state.status === 'own' && state.id !== null ? library.attachment(state.id, name) : null),
    alone: (work) => (locked ? ports.locks.alone(START_LOCK, work) : work()),
    tell,
    onTold: (listener) => ports.channel.listen((message) => { if (message.kind === 'moved') listener(); }),
    onParted: (listener) => partedSignal.subscribe(() => listener()),
    onReturned: (listener) => ports.channel.listen((message) => { if (message.kind === 'returned' && message.id === state.id && state.status === 'paused') listener(); }),
    async takeBack(id) {
      const paused = (): boolean => locked && state.id === id && state.status === 'paused';
      if (!paused()) return false;
      const lock = await ports.locks.take(lockName(id));
      if (!lock || !paused()) {
        if (lock) freeLock(id, lock);
        return false;
      }
      keep(id, lock);
      own(id);
      return true;
    },
    onLetGo(run) {
      letGo = run;
      return () => { if (letGo === run) letGo = null; };
    },
    dispose() {
      stopListening();
      drop();
      unreserve();
    },
  };
}
