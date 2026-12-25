/**
 * The maps this browser keeps, as the library's window shows them: one external store over the
 * page's library and the tab's binding, read afresh when asked and after every change either tells
 * of. A map's title and its planet's name are text as the map holds it, so each is given only once
 * it has passed the text check; the window shows its own words for a map without one.
 */
import { DEFAULT_MAP } from '../../config/maps';
import { createSignal } from '../../core/base/signal';
import { uniqueName } from '../../core/base/text';
import { NOTE_LIMITS } from '../../core/model/notes';
import type { GridState } from '../../core/model/types';
import { autosaveWorthy } from '../../io/storage/facts';
import type { MapEntry } from '../../io/storage/maps/map-facts';
import { jpegLongSide } from '../../io/storage/maps/picture-size';
import { onTextVerdicts, shownMapTitle, textVerdictKnown } from '../../state/text-check/text-verdicts';
import { protectedImageNotes } from '../../state/map/notes-attribution';
import { liveMaps, liveTabMap, subscribeOtherTabs, subscribeTabMap } from '../live/tab-map';
import { mapNotKept } from '../live/leave-map';
import { reviewMapTitles } from '../review/edition-review';
import { translate } from '../../i18n/context';

/** A card's picture, width over height: the default planet's own shape in cells, so its map fills the picture. */
export const MAP_PICTURE_ASPECT = DEFAULT_MAP.width / DEFAULT_MAP.height;
/** The long side a map is drawn at for its kept picture, in px, before the sea that fills the
 *  picture's shape: about the device px the welcome-back offer shows it at on an upright phone,
 *  where a card of the window of maps shows it scaled down. */
export const MAP_PICTURE_LONG_SIDE = 1024;

/** How the picture kept with `entry` stands to the entry's save: `shown` where it is a picture of
 *  that save at the size pictures are drawn at now, `small` where it is one of that save as an
 *  earlier build kept it, under half that size, and `owed` where none is kept or the kept one shows
 *  an earlier save. A picture of that save whose size cannot be read is `unsized`: nothing draws
 *  it again and nothing takes it for a picture of the full size. */
export function keptPicture(entry: Pick<MapEntry, 'thumb' | 'thumbAt' | 'changedAt'>): 'shown' | 'small' | 'unsized' | 'owed' {
  if (entry.thumb === undefined || entry.thumbAt !== entry.changedAt) return 'owed';
  const side = jpegLongSide(entry.thumb);
  return side === null ? 'unsized' : side < MAP_PICTURE_LONG_SIDE / 2 ? 'small' : 'shown';
}

/** A stored map as the library's window lists it. */
export interface ShownMap {
  id: string;
  /** The map's title once it has passed the text check; null for a map without one, or one not yet checked or refused. */
  title: string | null;
  /** The title as stored, for the check and for a field that edits it; '' where the map has none. */
  rawTitle: string;
  /** The title is an imported picture's own, which nothing renames until the map has changed enough. */
  titleHeld: boolean;
  templateId: string;
  /** A custom planet's own name as stored, null for a built-in planet; shown only through the planet names' door. */
  planetName: string | null;
  /** When the map was last saved, in epoch ms. */
  changedAt: number;
  objects: number;
  terrainCells: number;
  thumb: string | null;
  /** The map this tab edits and saves: not the map of a tab another tab took over. */
  own: boolean;
  /** Another tab has the map open, or took it from this tab, which stands paused on it. */
  held: boolean;
  /** This build cannot read the map: it can be deleted and its text downloaded, nothing else. */
  unreadable: boolean;
}

export interface MapsShown {
  /** `reading` until the first read answers, `failed` when the browser's storage could not be read. */
  status: 'reading' | 'ready' | 'failed';
  /** Whether the browser keeps each map on its own; false where it keeps one map, which the next replaces. */
  several: boolean;
  /** Most recently saved first. */
  maps: readonly ShownMap[];
}

let shown: MapsShown = { status: 'reading', several: true, maps: [] };
let entries: readonly MapEntry[] = [];
let heldElsewhere: ReadonlySet<string> = new Set();
const moved = createSignal();
/** Counts the reads, so a slower earlier one never stands over a later one. */
let reads = 0;
let watching = false;
/** How many surfaces show the maps now, and whether what was read last is out of date for the next one. */
let listeners = 0;
let stale = true;

function settle(status: MapsShown['status']): void {
  const tab = liveTabMap().state();
  shown = {
    status,
    several: liveMaps().kind === 'many',
    maps: entries.map((entry) => ({
      id: entry.id,
      title: shownMapTitle(entry.title),
      rawTitle: entry.title,
      titleHeld: entry.titleHeld === true,
      templateId: entry.templateId,
      planetName: entry.planetName,
      changedAt: entry.changedAt,
      objects: entry.objects,
      terrainCells: entry.terrainCells,
      thumb: entry.thumb ?? null,
      own: tab.id === entry.id && tab.status === 'own',
      held: heldElsewhere.has(entry.id) || (tab.id === entry.id && tab.status === 'paused'),
      unreadable: entry.unreadable === true,
    })),
  };
  moved.emit();
}

/** Whether the browser keeps the map a tab leaves, so that opening another replaces nothing; false
 *  where it keeps one map, which the next replaces. */
export function keepsEachMap(): boolean {
  return liveMaps().kind === 'many';
}

/** What an import does to the map on screen: nothing to say of one that holds no content, else
 *  whether the browser keeps it beside the imported map, the import replaces it, or the browser
 *  refused its newest save, so that leaving it loses what was done since the save before
 *  (`live/leave-map.ts:mapNotKept`). */
export function importLeaves(onScreen: GridState | null): 'kept' | 'replaced' | 'unsaved' | null {
  if (!onScreen || !autosaveWorthy(onScreen)) return null;
  if (!keepsEachMap()) return 'replaced';
  return mapNotKept() ? 'unsaved' : 'kept';
}

/** Whether New map and the like may say that the map on screen stays kept: the browser keeps each
 *  map and holds this one as it stands. */
export function keepsOpenMap(): boolean {
  return keepsEachMap() && !mapNotKept();
}

/** Reads the library and the tabs' holds afresh and tells the subscribers. */
export async function refreshMapsShown(): Promise<void> {
  const read = ++reads;
  try {
    const [listed, held] = await Promise.all([liveMaps().list(), liveTabMap().heldElsewhere()]);
    if (read !== reads) return;
    entries = listed;
    heldElsewhere = held;
    settle('ready');
    // A stored title carries no verdict over a reload, so each one not yet answered for is checked as it is listed.
    if (listed.some((entry) => entry.title.trim() !== '' && !textVerdictKnown(entry.title.trim()))) void reviewMapTitles(listed.map((entry) => entry.title));
  } catch (err) {
    console.error('[maps] the stored maps could not be listed', err);
    if (read === reads) settle('failed');
  }
}

/** The maps as last read; the same object until they move. */
export function mapsShown(): MapsShown {
  return shown;
}

/** Reads again where anyone shows the maps; else only notes that what was read is stale, so a page
 *  whose Maps window is closed reads nothing at each save, and the next surface to show them stands
 *  as reading until its own read answers instead of on the maps as they were. */
function moveShown(): void {
  if (listeners > 0) { void refreshMapsShown(); return; }
  stale = true;
  if (shown.status === 'ready') shown = { ...shown, status: 'reading' };
}

/** Hears each change of what `mapsShown` answers; the first subscriber starts the watch of the
 *  library, the tab, the other tabs and the text check, and a subscriber that finds the maps unread
 *  or stale reads them. Returns the stop. */
export function subscribeMapsShown(listener: () => void): () => void {
  if (!watching) {
    watching = true;
    liveMaps().onChange(moveShown);
    subscribeTabMap(moveShown);
    // What another tab saves, renames, deletes, opens or lets go reaches this one by its word; a tab
    // that closed says nothing, so the page reads again as it comes back into view.
    subscribeOtherTabs(moveShown);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') moveShown(); });
    }
    onTextVerdicts(() => settle(shown.status));
  }
  listeners++;
  if (stale) {
    stale = false;
    void refreshMapsShown();
  }
  const stop = moved.subscribe(() => listener());
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    listeners--;
    stop();
  };
}

/** Tests only: forgets what was read and the watch, as a page that never opened the library. */
export function __resetMapsShown(): void {
  shown = { status: 'reading', several: true, maps: [] };
  entries = [];
  heldElsewhere = new Set();
  watching = false;
  listeners = 0;
  stale = true;
  reads++;
}

/** The titles the stored maps other than `id` hold, as stored and trimmed; an untitled map holds none. */
const titlesBesides = (id: string | null): string[] => mapsShown().maps.flatMap((m) => (m.id !== id && m.rawTitle.trim() ? [m.rawTitle.trim()] : []));

/** Whether a stored map other than `id` holds `title`, trimmed, which a rename may not take. */
export function mapTitleTaken(id: string, title: string): boolean {
  return titlesBesides(id).includes(title.trim());
}

/** Gives each other stored map that holds `title`, trimmed, the title the open map carries now, a free
 *  numbered title of its own, as a copy is numbered, so the open map keeps the title it was given and no
 *  export waits on it. Not a map another tab has open or this tab is opening, one whose title an imported
 *  picture holds, or one this build cannot read; nothing where the browser keeps one map or for an empty
 *  title. A refused write leaves that map as it was and says nothing. */
export async function freeOpenMapTitle(title: string | undefined): Promise<void> {
  const wanted = title?.trim();
  if (!wanted || !keepsEachMap()) return;
  await refreshMapsShown();
  const tab = liveTabMap();
  const own = tab.state().id;
  const taken = new Set([wanted, ...titlesBesides(null)]);
  for (const map of mapsShown().maps) {
    if (map.id === own || map.rawTitle.trim() !== wanted || map.held || map.titleHeld || map.unreadable || tab.opening() === map.id) continue;
    const next = uniqueName(wanted, taken, NOTE_LIMITS.title);
    taken.add(next);
    try {
      await tab.holding(map.id, () => liveMaps().rename(map.id, next));
    } catch (err) {
      console.error('[maps] a map holding the open map\'s title could not be renamed', err);
    }
  }
}

/** The title a copy of `map` takes: the interface language's copy name of its title, numbered past every
 *  stored title; undefined for an untitled map, whose copy stays untitled. */
export function copyTitle(map: Pick<ShownMap, 'rawTitle'>): string | undefined {
  const title = map.rawTitle.trim();
  return title ? uniqueName(translate('planet.copy_suffix', { name: title }), titlesBesides(null), NOTE_LIMITS.title) : undefined;
}

/** Gives the map `state` that is about to be stored as a new map a title no stored map holds, its own
 *  numbered where one does, once the stored maps are read afresh. A title an imported picture holds stays
 *  the picture's own, and where the browser keeps one map, which the new one replaces, nothing changes. */
export async function freeNewMapTitle(state: GridState): Promise<void> {
  const notes = state.notes;
  const title = notes?.title?.trim();
  if (!notes || !title || !keepsEachMap() || protectedImageNotes(state)?.title) return;
  await refreshMapsShown();
  // In place, so the preview an import shows before it opens the map carries the same title.
  notes.title = uniqueName(title, titlesBesides(null), NOTE_LIMITS.title);
}
