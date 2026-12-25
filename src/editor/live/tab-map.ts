// The page's map library and this tab's binding to one of its maps (`io/storage/maps/tab-map.ts`), over
// the browser's own locks, channel and session storage where maps are records of their own.
import { createSignal } from '../../core/base/signal';
import { createMapLibrary, mapLibrary, type MapLibrary } from '../../io/storage/maps/map-library';
import { provedMapBackend } from '../../io/storage/maps/map-backend';
import { createTabMap, type TabMap, type TabPorts } from '../../io/storage/maps/tab-map';
import { browserTabChannel, browserTabLocks } from '../../platform/async/tab-locks';
import { journalMapDb, readMapJournalDb, unjournalMapDb } from '../../platform/storage/maps-db';
import { mapJournalFits, readMapJournals, readTabMapId, removeMapJournal, storeMapJournal, writeTabMapId } from '../../platform/storage/prefs';

/** The channel the tabs of this app tell each other of their maps on. */
const TAB_CHANNEL = 'petit-maps';

/** What a tab is given where the browser keeps one map: nothing is locked, told or remembered. */
const NO_TABS: TabPorts = {
  locks: { take: async () => null, steal: () => new Promise(() => {}), names: async () => [], heldByOther: async () => false, alone: (_name, work) => work() },
  channel: { post: () => {}, listen: () => () => {} },
  session: { get: () => null, set: () => {} },
  journal: { set: () => false, remove: () => {}, all: () => [] },
};

const browserPorts = (): TabPorts => ({
  locks: browserTabLocks,
  channel: browserTabChannel(TAB_CHANNEL),
  session: { get: readTabMapId, set: writeTabMapId },
  journal: { set: storeMapJournal, remove: removeMapJournal, all: readMapJournals, fits: mapJournalFits },
  deepJournal: {
    set: (key, text) => journalMapDb(key, text).then((how) => how === 'stored', () => false),
    remove: (key) => unjournalMapDb(key).then((how) => how === 'stored', () => false),
    all: readMapJournalDb,
  },
});

/** The page's library and its tab's binding, made on first use. */
let maps: MapLibrary = mapLibrary;
let tab: TabMap | null = null;

/** The library this page keeps its maps in. */
export function liveMaps(): MapLibrary {
  return maps;
}

const moved = createSignal<void>(undefined, (err) => console.error('[tab-map] listener failed:', err));
const told = createSignal<void>(undefined, (err) => console.error('[tab-map] listener failed:', err));
/** The page's tab over `ports`, whose changes reach `subscribeTabMap`, which tells the other tabs of
 *  each change that lands in the page's library, and whose word from them reaches `subscribeOtherTabs`. */
const made = (ports: TabPorts): TabMap => {
  const next = createTabMap(maps, ports);
  next.subscribe(() => moved.emit());
  next.onTold(() => told.emit());
  maps.onChange(() => { if (tab === next) next.tell(); });
  return next;
};

/** This tab's binding to its map. */
export function liveTabMap(): TabMap {
  tab ??= made(maps.kind === 'many' ? browserPorts() : NO_TABS);
  return tab;
}

/** Hears another tab say that the stored maps, or which tab has which open, changed; returns the stop. */
export function subscribeOtherTabs(listener: () => void): () => void {
  return told.subscribe(() => listener());
}

/** Hears each change of the tab's map or of how the tab stands to it; returns the stop. */
export function subscribeTabMap(listener: () => void): () => void {
  return moved.subscribe(() => listener());
}

/** The proof of the page's storage, asked once a page. */
let settled: Promise<void> | null = null;

/** Settles which library the page keeps its maps in before its start reads anything: the records'
 *  where their storage works, proved by a round trip (`map-backend.ts:provedMapBackend`), else one
 *  over the one slot, with a tab that locks nothing. A page whose database is there and fails, or
 *  never answers, so goes on as a browser that keeps one map does, and whoever asks hears `moved`. */
export function settleLiveMaps(): Promise<void> {
  settled ??= (async () => {
    const asked = maps;
    if (asked !== mapLibrary || asked.kind === 'one') return;
    const backend = await provedMapBackend();
    if (backend.kind !== 'one' || maps !== asked) return;
    tab?.dispose();
    tab = null;
    maps = createMapLibrary(backend);
    moved.emit();
  })();
  return settled;
}

/** Tests only: stands `library` as the page's, with a tab over `ports`; no arguments bring the page's own back. */
export function __setLiveMaps(library: MapLibrary = mapLibrary, ports?: TabPorts): void {
  tab?.dispose();
  maps = library;
  tab = ports ? made(ports) : null;
  settled = null;
}
