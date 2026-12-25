/**
 * Registry of every persisted key. Each preference defines its parser and fallback. New keys use
 * the `petit-planet-` prefix; existing non-prefixed keys remain stable for saved preferences.
 */
import type { Locale } from '../../core/model/locale';
import type { PlanetStart } from '../../core/model/planet/template';
import { EDITION_LOCALES } from '../build/edition';
import { FARM_PLOTS, type PlanetLevelSetting } from '../../core/game/profile';
import { storageOpen } from './storage-gate';
import {
  DOCK_SIDES, GRID_MODES, HINT_LEVELS, MOTION_PREFS, NEW_MAP_STARTS, QUALITIES_3D, TOUCH_UI_ZOOM_DEFAULT, TOUCH_WIDE_UI_ZOOM_DEFAULT,
  UI_ZOOM_DEFAULT, UI_ZOOM_MAX, UI_ZOOM_MIN, VIEW_MODES,
  type DockSide, type GridMode, type HintLevel, type MotionPref, type Quality3d, type ViewMode,
} from './setting-values';

/** The store the app's keys live in: the shape of the browser's local storage, which a host's container
 *  storage also takes (`container-store.ts`). `setItem` throws where the store refuses, as a browser's does. */
export interface KeyStore {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /** How the writes of `keys` issued so far ended once the store behind this one answered them;
   *  absent where a write has ended as `setItem` returns. */
  confirmed?(keys: readonly string[]): Promise<PrefWrite>;
  /** Whether every write and removal issued so far has been answered as done, after sending once more
   *  those the store behind this one did not take. */
  settled?(): Promise<boolean>;
  /** Removes every key `own` answers yes for, with whatever the store keeps beside them, those it could
   *  not read included; whether the store behind this one confirmed it holds none of them any more. */
  erase?(own: (key: string) => boolean): Promise<boolean>;
  /** Tells `listener` of a write the store behind this one did not take, where nobody asked how that
   *  write ended (`confirmed`); returns the stop. */
  onRefusal?(listener: (how: Exclude<PrefWrite, 'stored'>, key: string) => void): () => void;
  /** How `key` was read as the store opened where it could not be read whole: its newest value lost
   *  and the value before read in its place, or nothing readable; null where it read whole or held nothing. */
  readAtOpening?(key: string): OpeningRead | null;
  /** Every key the store could not read at all as it opened. */
  unreadAtOpening?(): readonly string[];
  /** The save of `key` the store opened behind the other by its stamp, where that save was written while the
   *  other could not be read, so the phone's clock alone put it behind; null where there is none. */
  behindAtOpening?(key: string): string | null;
}

/** A key the store could not read whole as it opened: read as the value before, or not read at all. */
export type OpeningRead = 'before' | 'unread';

/** The host's store, where the page keeps its data in a host's storage and not in the browser's. */
let hostStore: KeyStore | null = null;

/** Keeps every key of this page in `store` from now on, in the browser's storage's place: the
 *  host's entry calls it before the app's modules read a key (`src/lite/main-container.tsx`). */
export function keepInHostStore(store: KeyStore): void {
  hostStore = store;
}

/** The host's store where the page keeps its data in one, for what is kept beside the registry's keys
 *  (`blueprint-db.ts`); null where the browser's storage keeps it. */
export const hostKeyStore = (): KeyStore | null => hostStore;

/** Whether the page keeps its data in a host's storage; no browser database is opened there. */
export const keptByHost = (): boolean => hostStore !== null;

/** The store the app's keys are read from and written to. */
const keys = (): KeyStore => hostStore ?? localStorage;

/** What the tab remembers for itself where a host keeps the data: a host's storage has no tab's part. */
let tabMemory: string | null = null;
let tabVisitMemory: string | null = null;

export function __resetHostStore(): void {
  hostStore = null;
  tabMemory = null;
  tabVisitMemory = null;
}

/** Browser language by prefix (`fr-CA` to `fr`, `zh-Hant` to `zh`) among the languages this build
 *  offers, else English. */
function browserLocale(): Locale {
  if (typeof navigator === 'undefined' || !navigator.language) return 'en';
  const tag = navigator.language.toLowerCase();
  return EDITION_LOCALES.find((locale) => tag.startsWith(locale)) ?? 'en';
}

interface PrefDef<T> {
  key: string;
  /** Return null to fall back. */
  parse: (raw: string) => T | null;
  /** Evaluated lazily: the locale fallback reads `navigator`. */
  fallback: () => T;
  /** The stored text; null removes the entry, so the fallback reads next. */
  write?: (value: T) => string | null;
}

const pref = <T,>(def: PrefDef<T>): PrefDef<T> => def;

/** How far a carry-over came: `started` once an earlier package's data was found in the browser,
 *  `carried` once the host's storage holds what the browser's did, `cleaned` once the browser's copy
 *  was gone through and removed where carried. */
export const CARRY_MARKS = ['started', 'carried', 'cleaned'] as const;
export type CarryMark = typeof CARRY_MARKS[number];

/** A structured record stored as JSON text; it is read through `jsonPref` and written through
 *  `writeJsonPref`, never parsed by hand. */
const jsonRecord = (key: string): PrefDef<string> & { readonly json: true } => ({ key, parse: raw, fallback: none, json: true });

const oneOf = <T extends string>(members: readonly T[]) => (raw: string): T | null =>
  (members as readonly string[]).includes(raw) ? (raw as T) : null;

const inRange = (lo: number, hi: number) => (raw: string): number | null => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
};

const parseNames = (raw: string): string[] | null => {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) && v.every((n) => typeof n === 'string') ? v : null;
  } catch { return null; }
};

const asBool = (raw: string): boolean | null => (raw === '1' ? true : raw === '0' ? false : null);
const fromBool = (v: boolean): string => (v ? '1' : '0');

/** What this browser's library was given of the example blueprints: their edition, when the latest
 *  example it was given joined (its `savedAt`), null in a mark written before that was kept, and the
 *  ids of the examples the player removed, null in a mark written before those were kept. */
interface ExamplesGiven { readonly edition: string; readonly joined: number | null; readonly removed: readonly string[] | null }

// '' and '0' are none; any other text is a mark from before the time was kept: '1' or an edition.
const parseExamplesGiven = (raw: string): ExamplesGiven | null => {
  if (raw === '' || raw === '0') return null;
  if (!raw.startsWith('{')) return { edition: raw, joined: null, removed: null };
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (typeof v.edition !== 'string' || typeof v.joined !== 'number' || !Number.isFinite(v.joined)) return null;
    const removed = Array.isArray(v.removed) ? v.removed.filter((id): id is string => typeof id === 'string') : null;
    return { edition: v.edition, joined: v.joined, removed };
  } catch { return null; }
};

const parsePlanetLevel = (raw: string): PlanetLevelSetting | null => {
  if (raw === 'unlimited') return raw;
  const level = Number(raw);
  return Number.isInteger(level) && level >= 1 && level <= FARM_PLOTS.maxLevel ? level : null;
};

/** For blobs another module parses: store and return the string untouched. */
const raw = (r: string): string => r;
const none = (): string => '';

export const PREFS = {
  locale:         pref<Locale>({    key: 'petit-planet-locale',          parse: oneOf(EDITION_LOCALES), fallback: browserLocale }),
  uiZoom:         pref<number>({    key: 'petit-planet-ui-zoom',         parse: inRange(UI_ZOOM_MIN, UI_ZOOM_MAX), fallback: () => UI_ZOOM_DEFAULT }),
  touchUiZoom:    pref<number>({    key: 'petit-planet-touch-ui-zoom',   parse: inRange(UI_ZOOM_MIN, UI_ZOOM_MAX), fallback: () => TOUCH_UI_ZOOM_DEFAULT }),
  touchWideUiZoom: pref<number>({   key: 'petit-planet-touch-wide-ui-zoom', parse: inRange(UI_ZOOM_MIN, UI_ZOOM_MAX), fallback: () => TOUCH_WIDE_UI_ZOOM_DEFAULT }),
  viewMode:       pref<ViewMode>({  key: 'petit-planet-view-mode',       parse: oneOf(VIEW_MODES), fallback: () => '2d' }),
  hintLevel:      pref<HintLevel>({ key: 'petit-planet-hint-level',      parse: oneOf(HINT_LEVELS), fallback: () => 'full' }),
  quality3d:      pref<Quality3d>({ key: 'petit-planet-3d-quality',      parse: oneOf(QUALITIES_3D), fallback: () => 'auto' }),
  // Build tag of the last completed asset preload.
  splashDone:     pref<string>({    key: 'petit-planet-splash-done',     parse: raw, fallback: none }),
  // Wayland Chromium can mis-size custom cursor bitmaps under fractional display scaling.
  systemCursors:  pref<boolean>({   key: 'petit-planet-system-cursors',  parse: asBool, fallback: () => false, write: fromBool }),
  // How every new map starts, set in Settings and by the start question's answer; unset until either
  // set it, which the start question reads as never asked (`editor/greetings/start-choice.ts`).
  newMapStart:    pref<PlanetStart>({ key: 'petit-planet-map-start', parse: oneOf(NEW_MAP_STARTS), fallback: () => 'original' }),
  // Whether an installed app enters immersive mode at its first tap; the Settings button sets it.
  installedImmersive: pref<boolean>({ key: 'petit-planet-installed-immersive', parse: asBool, fallback: () => true, write: fromBool }),
  motionPref:     pref<MotionPref>({ key: 'petit-planet-motion',         parse: oneOf(MOTION_PREFS), fallback: () => 'system' }),
  // Dock state persists; transient open/closed state does not.
  assistantPinned: pref<boolean>({  key: 'petit-planet-assistant-pinned', parse: asBool, fallback: () => false, write: fromBool }),
  assistantDockSide: pref<DockSide>({ key: 'petit-planet-assistant-dock-side', parse: oneOf(DOCK_SIDES), fallback: () => 'left' }),
  enforceChunkLoad: pref<boolean>({ key: 'petit-planet-enforce-chunk-load', parse: asBool, fallback: () => true, write: fromBool }),
  // The planet level whose farm-plot limit maps are held to, or 'unlimited'.
  planetLevel:    pref<PlanetLevelSetting>({ key: 'petit-planet-planet-level', parse: parsePlanetLevel, fallback: () => FARM_PLOTS.maxLevel, write: String }),
  gridMode:       pref<GridMode>({  key: 'petit-planet-grid-mode',       parse: oneOf(GRID_MODES), fallback: migratedGridMode }),
  // The grid switch `gridMode` replaced, read once to carry its choice over and removed on the first write.
  legacyShowGrid: pref<boolean | null>({ key: 'petit-planet-show-grid', parse: asBool, fallback: () => null }),
  showChunkBounds: pref<boolean>({  key: 'petit-planet-chunk-bounds',    parse: asBool, fallback: () => true, write: fromBool }),
  keybinds:       pref<string>({    key: 'petit-planet-keybinds',        parse: raw, fallback: none }),
  // The keymap revision the saved keybinds were written at (`state/keymap/registry.ts:KEYMAP_REVISION`); 0 before it was kept.
  keybindsRevision: pref<number>({  key: 'petit-planet-keybinds-revision', parse: inRange(0, 1e6), fallback: () => 0 }),

  // Existing hint keys remain stable so dismissed hints stay dismissed.
  navGestureHint:  pref<boolean>({ key: 'petit.navGestureHintSeen',       parse: asBool, fallback: () => false, write: fromBool }),
  inAppBrowserSeen:pref<boolean>({ key: 'petit.inAppBrowserNoticeSeen',   parse: asBool, fallback: () => false, write: fromBool }),
  // The object shelf's brush button has been pointed out once, or pressed before it was.
  brushHintSeen:   pref<boolean>({ key: 'petit-planet-brush-hint-seen',  parse: asBool, fallback: () => false, write: fromBool }),
  // What the example blueprints this browser's library was given, null for none, with the ones the
  // player removed, so a deleted one never comes back and a lost one does; releases before editions
  // stored '1' for given and '0' for not.
  blueprintExamplesGiven: pref<ExamplesGiven | null>({
    key: 'petit-planet-blueprint-examples-given', parse: parseExamplesGiven, fallback: () => null,
    write: (v) => (v === null ? null : JSON.stringify(v.removed === null ? { edition: v.edition, joined: v.joined } : v)),
  }),
  // The app version this browser last opened; empty until a first visit records one.
  lastSeenVersion: pref<string>({  key: 'petit-planet-last-seen-version', parse: raw, fallback: none }),

  // Blobs their owning modules parse. `tourSeen` is read through
  // `readStoredPref` because an unset flag means unseen, while unavailable storage suppresses the tour.
  tourSeen:      pref<string>({ key: 'petit-planet-tour-seen',  parse: raw, fallback: none }),
  autosave:      pref<string>({ key: 'petit-planet-autosave',    parse: raw, fallback: none }),
  // Undo history is separate so quota pressure cannot discard the autosaved map.
  autosaveHistory: pref<string>({ key: 'petit-planet-autosave-history', parse: raw, fallback: none }),
  agentSettings: pref<string>({ key: 'petit-agent-settings-v1',  parse: raw, fallback: none }),
  // A null Agent log means no persisted session.
  agentLogV3:    pref<string | null>({ key: 'petit-agent-log-v3', parse: raw, fallback: () => null }),
  // Filed and cleared Agent records are keyed to the current session log.
  agentMarksV3:  pref<string | null>({ key: 'petit-agent-marks-v3', parse: raw, fallback: () => null }),

  // Structured records, read through `jsonPref` with their owner's validator.
  // Illustration settings and an optional vault-sealed key.
  stylize:       jsonRecord('petit-planet-stylize-v1'),
  // Content digests of this browser's own image exports, never included in shared files.
  ownImageExports: jsonRecord('petit-planet-own-image-exports'),
  // Export preset, parts, footer template, and size; title and description are not persisted.
  exportOptions: jsonRecord('petit-planet-export-options'),
  // The blueprint share image's preset and parts; the blueprints and their words are never kept.
  blueprintImageOptions: jsonRecord('petit-planet-blueprint-image-options'),
  // Custom planets the player saved or opened, in the owner's record envelope.
  customPlanets: jsonRecord('petit-planet-custom-planets'),
  // The last blueprint author name used; null reads as anonymous.
  blueprintAuthor: pref<string | null>({ key: 'petit-planet-blueprint-author', parse: raw, fallback: () => null, write: (v) => v }),
  // Blueprint folder names in order, so a folder holding nothing survives.
  blueprintFolders: pref<string[]>({ key: 'petit-planet-blueprint-folders', parse: parseNames, fallback: () => [], write: (v) => JSON.stringify(v) }),
  // Blueprint record ids in the order the library shows them, never written into a file.
  blueprintOrder: pref<string[]>({ key: 'petit-planet-blueprint-order', parse: parseNames, fallback: () => [], write: (v) => JSON.stringify(v) }),
  // How far the carry-over of an earlier package's browser data into a host's storage came (`carry-over.ts`), kept in that storage alone.
  carried: pref<CarryMark | null>({ key: 'petit-planet-carried', parse: oneOf(CARRY_MARKS), fallback: () => null }),
  // Set where the earlier package's database did not answer in time, so later openings do not wait for it; kept in a host's storage alone.
  carryUnanswered: pref<string | null>({ key: 'petit-planet-carry-unanswered', parse: raw, fallback: () => null }),
  // A fingerprint of each value the carry-over carried, by key, so a browser copy equal to it is never carried again; kept in a host's storage alone.
  carriedSums: jsonRecord('petit-planet-carried-sums'),
} as const;

/** The IndexedDB databases this app opens, declared beside the localStorage keys. */
export const BROWSER_DATABASES = {
  agentVault: 'petit-agent-vault',
  /** Help figures' computed worlds, keyed by build (`figure-cache.ts`). */
  figureCache: 'petit-figure-cache',
  /** The blueprint library's records (`blueprint-db.ts`). */
  blueprints: 'petit-blueprints',
  /** The map library's records (`maps-db.ts`). */
  maps: 'petit-maps',
} as const;

/** The key under which a tab remembers which map it edits, in the tab's own session storage, so a
 *  reload returns to it and no other tab reads it. */
const TAB_MAP_KEY = 'petit-planet-tab-map';

/** The id of the map this tab edits, null when it remembers none or its storage cannot be read. */
export function readTabMapId(): string | null {
  if (hostStore) return tabMemory;
  try { return sessionStorage.getItem(TAB_MAP_KEY); } catch { return null; }
}

/** Remembers `id` as the map this tab edits; null forgets it. Nothing once a local data reset closed storage. */
export function writeTabMapId(id: string | null): void {
  if (hostStore) { if (id === null || storageOpen()) tabMemory = id; return; }
  try {
    if (id === null) sessionStorage.removeItem(TAB_MAP_KEY);
    else if (storageOpen()) sessionStorage.setItem(TAB_MAP_KEY, id);
  } catch { /* storage disabled: the tab starts as a new one after a reload */ }
}

/** The key under which a tab marks a visit that is on screen, in the tab's own session storage, so
 *  a start in the same tab can tell a visit that ended there without a leave and no other tab reads it. */
const TAB_VISIT_KEY = 'petit-planet-visit';

/** The mark the tab's last visit left standing: how many visits before it had ended on screen
 *  without a leave, and the name of the lock that visit's page held while it lived, null for a
 *  mark that names none. Null where no mark stands or the tab's storage cannot be read. */
export function readTabVisit(): { ends: number; lock: string | null } | null {
  try {
    const mark = hostStore ? tabVisitMemory : sessionStorage.getItem(TAB_VISIT_KEY);
    if (mark === null) return null;
    const [count, lock] = mark.split(' ');
    const ends = Number(count);
    return { ends: Number.isInteger(ends) && ends >= 0 ? ends : 0, lock: lock ? lock : null };
  } catch { return null; }
}

/** Stands the tab's mark with `ends` and the name of the lock the visit's page holds, where it
 *  holds one; null takes the mark down. Nothing once a local data reset closed storage. */
export function writeTabVisit(ends: number | null, lock: string | null = null): void {
  if (hostStore) {
    if (ends === null || storageOpen()) tabVisitMemory = ends === null ? null : lock === null ? String(ends) : `${ends} ${lock}`;
    return;
  }
  try {
    if (ends === null) sessionStorage.removeItem(TAB_VISIT_KEY);
    else if (storageOpen()) sessionStorage.setItem(TAB_VISIT_KEY, lock === null ? String(ends) : `${ends} ${lock}`);
  } catch { /* storage disabled: every start reads a visit that was left */ }
}

/** The keys of the map journal: what a tab saved as its page was hidden or left, written here on
 *  the page's own thread because a database write begun at that moment may never commit, and taken
 *  into the map library at the next start. One key a map (`<id>`) and one for each thing kept with it
 *  (`<id>/<name>`), each removed once the database holds what it says. */
const MAP_JOURNAL_PREFIX = 'petit-planet-map-journal:';

/** Writes `text` to the journal under `key`; whether the browser took it. Nothing once a local data reset closed storage. */
export function storeMapJournal(key: string, text: string): boolean {
  journalRoom = null;
  if (!storageOpen()) return false;
  try { keys().setItem(MAP_JOURNAL_PREFIX + key, text); return true; } catch { return false; }
}

export function removeMapJournal(key: string): void {
  journalRoom = null;
  try { keys().removeItem(MAP_JOURNAL_PREFIX + key); } catch { /* storage disabled: nothing was journaled */ }
}

/** The key a probe of the journal's room is written under and removed from at once. */
const MAP_JOURNAL_PROBE = 'petit-planet-map-journal-probe';
/** A character outside Latin-1: WebKit counts a text that holds one two bytes a character, as it
 *  counts a journal entry whose map has a title in such a script. */
const PROBE_FILLER = '\u0100';
/** The step a probe first tries, in characters: where a size rounded up to it fits, a map that
 *  grows by a stroke at a time is asked about again only once its save has outgrown that size. */
const PROBE_STEP = 65_536;
/** The last answer about the journal's room: the largest size known to fit, or the smallest known
 *  not to; null once the store may have changed. */
let journalRoom: { chars: number; fits: boolean } | null = null;
let hearsOtherPages = false;

/** Whether local storage takes `chars` two-byte characters under the probe's key, which is removed at once. */
function probeTaken(chars: number): boolean {
  let taken = true;
  try { keys().setItem(MAP_JOURNAL_PROBE, PROBE_FILLER.repeat(chars)); } catch { taken = false; }
  try { keys().removeItem(MAP_JOURNAL_PROBE); } catch { /* storage disabled: nothing was written */ }
  return taken;
}

/**
 * Whether local storage would take a journal entry of `chars` characters now, learned by writing
 * and removing a text: first one of `chars` rounded up to `PROBE_STEP`, and where that is refused
 * one of `chars` itself, so the answer is of the entry and never of the step. The text is of
 * two-byte characters, as an engine counts an entry that holds one such character, so an entry of
 * Latin-1 alone can fit where this says it does not. The answer stands until this page writes or
 * removes a key of its own or another page of the origin writes, which a `storage` event tells; an
 * origin a host shares among tools can be filled by any of them. Another page's own probe leaves
 * the store as it was and changes no answer. False where storage refuses the write for any reason.
 */
export function mapJournalFits(chars: number): boolean {
  // A host's storage answers a write after the call, so a probe written and removed says nothing there.
  if (hostStore) return true;
  if (!hearsOtherPages && typeof window !== 'undefined') {
    hearsOtherPages = true;
    window.addEventListener('storage', (event) => { if (event.key !== MAP_JOURNAL_PROBE) journalRoom = null; });
  }
  if (journalRoom && (journalRoom.fits ? journalRoom.chars >= chars : journalRoom.chars <= chars)) return journalRoom.fits;
  const step = Math.ceil(chars / PROBE_STEP) * PROBE_STEP;
  journalRoom = probeTaken(step) ? { chars: step, fits: true } : { chars, fits: step !== chars && probeTaken(chars) };
  return journalRoom.fits;
}

/** Every journal entry under its key, none where storage cannot be read. */
export function readMapJournals(): { key: string; text: string }[] {
  const found: { key: string; text: string }[] = [];
  try {
    const store = keys();
    for (let i = 0; i < store.length; i++) {
      const stored = store.key(i);
      const text = stored?.startsWith(MAP_JOURNAL_PREFIX) ? store.getItem(stored) : null;
      if (stored && text !== null) found.push({ key: stored.slice(MAP_JOURNAL_PREFIX.length), text });
    }
  } catch { /* storage disabled */ }
  return found;
}

/** The prefixes every key of this app begins with, in local and in session storage: a key of the
 *  registry, a journal entry and the tab's entry alike. An origin may be shared with other tools,
 *  whose keys begin otherwise and are theirs. */
export const OWN_KEY_PREFIXES: readonly string[] = ['petit-planet-', 'petit-agent-', 'petit.'];

const isOwn = (key: string): boolean => OWN_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));

/** The keys of this app in `store`, none where it cannot be read. */
function ownKeysOf(store: KeyStore): string[] {
  const own: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key !== null && isOwn(key)) own.push(key);
  }
  return own;
}

/** Removes every key this app stored in local and in session storage, and no other key of the origin;
 *  where a host keeps the data, every key of this app in its store too. */
export function removeOwnStorage(): void {
  removeBrowserKept();
  try {
    if (hostStore) for (const key of ownKeysOf(hostStore)) hostStore.removeItem(key);
  } catch { /* the host's storage cannot be read: nothing is held there */ }
  tabMemory = null;
}

/** Whether nothing of this app's is stored any more once `removeOwnStorage` ran: at once in a browser,
 *  whose storage finishes on the calling thread; in a host's storage once it removed every key of the
 *  app's it holds, those this page could not read among them, and confirmed it. */
export function ownStorageSettled(): Promise<boolean> {
  return hostStore?.erase?.(isOwn) ?? hostStore?.settled?.() ?? Promise.resolve(true);
}

/** Tells `listener` of a setting or other key a host's storage did not take after the write was
 *  answered as stored, which only a store that answers later than the call can do; a write whose end
 *  its own caller asks for (`prefWritesConfirmed`) is that caller's to tell. Returns the stop. */
export function onStoreRefusal(listener: (how: Exclude<PrefWrite, 'stored'>, key: string) => void): () => void {
  return hostStore?.onRefusal?.(listener) ?? (() => undefined);
}

/** How the writes of the prefs `ids` issued so far ended, where the store answers a write later than
 *  the call (a host's storage); null where a write has ended as the call returns. */
export function prefWritesConfirmed(ids: readonly PrefId[]): Promise<PrefWrite> | null {
  return hostStore?.confirmed?.(ids.map((id) => PREFS[id].key)) ?? null;
}

/** What an earlier build of a host's package kept in the browser's local storage under this app's
 *  prefixes, for the one carry-over into the host's storage (`carry-over.ts`); null where the
 *  browser's storage cannot be read, which is not the same as holding nothing. */
export function readBrowserKept(): { key: string; text: string }[] | null {
  try {
    const found: { key: string; text: string }[] = [];
    for (const key of ownKeysOf(localStorage)) {
      const text = localStorage.getItem(key);
      if (text !== null && key !== MAP_JOURNAL_PROBE) found.push({ key, text });
    }
    return found;
  } catch { return null; }
}

/** Removes from the browser's local storage each of `keys` whose text is still the one given, for a
 *  carry-over that has the host's storage confirm it holds that text. */
export function removeBrowserCarried(keys: readonly { key: string; text: string }[]): void {
  try {
    for (const { key, text } of keys) if (localStorage.getItem(key) === text) localStorage.removeItem(key);
  } catch { /* storage disabled: the browser's copy stays where it is */ }
}

/** Removes every key of this app from the browser's local and session storage, or from local storage
 *  only those `carried` answers yes for, with their text: a carry-over removes what the host's storage
 *  holds as the browser held it and leaves the rest where it is. */
export function removeBrowserKept(carried?: (key: string, text: string) => boolean): void {
  for (const reach of [() => localStorage, () => sessionStorage]) {
    try {
      const storage = reach();
      for (const key of ownKeysOf(storage)) {
        if (!carried || storage !== localStorage || carried(key, storage.getItem(key) ?? '')) storage.removeItem(key);
      }
    } catch { /* storage disabled: nothing was stored there */ }
  }
}

/** A grid switched off stays off; a grid that was on follows the active tool. */
function migratedGridMode(): GridMode {
  return readPref('legacyShowGrid') === false ? 'off' : 'auto';
}

export type PrefId = keyof typeof PREFS;
/** The preferences that hold a JSON record. */
type JsonPrefId = { [K in PrefId]: (typeof PREFS)[K] extends { readonly json: true } ? K : never }[PrefId];
export type ValueOf<K extends PrefId> = (typeof PREFS)[K] extends PrefDef<infer T> ? T : never;

export function readPref<K extends PrefId>(id: K): ValueOf<K> {
  const def = PREFS[id] as unknown as PrefDef<ValueOf<K>>;
  let stored: string | null = null;
  try { stored = keys().getItem(def.key); } catch { /* storage disabled */ }
  if (stored === null) return def.fallback();
  return def.parse(stored) ?? def.fallback();
}

/** A stored value before parsing. `available: false` means storage cannot be read at all, which
 *  some callers treat differently from a key that was never written (`raw: null`). */
type StoredPref = { readonly available: false } | { readonly available: true; readonly raw: string | null };

export function readStoredPref(id: PrefId): StoredPref {
  try { return { available: true, raw: keys().getItem(PREFS[id].key) }; } catch { return { available: false }; }
}

/** How pref `id` was read as a host's storage opened, where it could not be read whole; null in a
 *  browser, whose storage reads a key whole or not at all as it is asked. */
export function prefReadAtOpening(id: PrefId): OpeningRead | null {
  return hostStore?.readAtOpening?.(PREFS[id].key) ?? null;
}

/** Whether a host's storage could not read, as it opened, a key other than those of prefs `except`: a
 *  blueprint, a setting or a list, which the opening then goes without; false in a browser. */
export function otherKeyUnreadAtOpening(except: readonly PrefId[]): boolean {
  const known = new Set(except.map((id) => PREFS[id].key));
  return (hostStore?.unreadAtOpening?.() ?? []).some((key) => !known.has(key));
}

/** Whether localStorage can be read in this browser session. */
export function prefStorageAvailable(): boolean {
  try { void keys().length; return true; } catch { return false; }
}

/** Whether the key is gone afterwards; false when storage refused the removal. */
export function removePref(id: PrefId): boolean {
  journalRoom = null;
  try { keys().removeItem(PREFS[id].key); return true; } catch { return false; }
}

/** How a write ended: stored, or why not. `full` is the browser's own word that the site's space ran
 *  out; `refused` is every other refusal, whose reason the browser does not give. */
export type PrefWrite = 'stored' | 'full' | 'refused';

/** Whether `error` is the browser saying the site's storage is full, under each engine's name for it. */
export const saysFull = (error: unknown): boolean =>
  error instanceof DOMException && (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED' || error.code === 22);

/** Writes the pref and says how the write ended; refused once a local data reset closed storage. */
export function storePref<K extends PrefId>(id: K, value: ValueOf<K>): PrefWrite {
  if (!storageOpen()) return 'refused';
  journalRoom = null;
  const def = PREFS[id] as unknown as PrefDef<ValueOf<K>>;
  try {
    const text = def.write ? def.write(value) : String(value);
    if (text === null) keys().removeItem(def.key); else keys().setItem(def.key, text);
    return 'stored';
  } catch (error) {
    return saysFull(error) ? 'full' : 'refused';
  }
}

/** Whether localStorage accepted the write. */
export function writePref<K extends PrefId>(id: K, value: ValueOf<K>): boolean {
  return storePref(id, value) === 'stored';
}

/**
 * A JSON record preference as `validate` accepts it. `decode` unwraps an envelope its owner wrote
 * (`writeJsonPref`'s `encode`) and may throw, which reaches the caller. An unset key, unreadable
 * storage or text that is not JSON reads as null, as does a value `validate` refuses.
 */
export function jsonPref<T>(id: JsonPrefId, validate: (data: unknown) => T | null, decode: (stored: string) => string = (s) => s): T | null {
  const stored = readStoredPref(id);
  return stored.available ? jsonRecordOf(stored.raw, validate, decode) : null;
}

/** `jsonPref` over `raw`, a JSON record's stored text its caller already read (`readStoredPref`). */
export function jsonRecordOf<T>(raw: string | null, validate: (data: unknown) => T | null, decode: (stored: string) => string = (s) => s): T | null {
  if (!raw) return null;
  let data: unknown;
  try { data = JSON.parse(decode(raw)); } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
  return validate(data);
}

/** Store `value` as a JSON record, wrapped by `encode`; whether localStorage accepted it. */
export function writeJsonPref(id: JsonPrefId, value: unknown, encode: (json: string) => string = (s) => s): boolean {
  return writePref(id, encode(JSON.stringify(value)));
}

/** `data` when it is a JSON object (not an array), else null; the first check of most validators. */
export function jsonObject(data: unknown): Record<string, unknown> | null {
  return data !== null && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : null;
}
