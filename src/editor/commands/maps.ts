/**
 * The commands over the maps this browser keeps: the library's window and what its cards do. A
 * title a result names is the title as a surface may show it, once the text check has passed it. A change the browser could
 * not store says so in a toast, for a control and any other caller alike; a refusal the refreshed
 * list already shows (a map another tab opened or deleted meanwhile) says nothing more.
 */
import { MAP_PRESETS } from '../../config/maps/presets';
import { NOTE_LIMITS } from '../../core/model/notes';
import { translate } from '../../i18n/context';
import { downloadsReach, downloadsUntold } from '../../io/export/download';
import { showToast } from '../../platform/channels/toast-bus';
import { newTabSharesStorage, openTabForMap } from '../../platform/device/tab/page-address';
import { unleftVisits } from '../../platform/device/tab/visit-mark';
import { PLANET_ENTRY } from '../../state/slices/shell';
import { useEditorStore } from '../../state/store';
import { liveMaps, liveTabMap, subscribeTabMap } from '../live/tab-map';
import { autosave } from '../live/autosave';
import { downloadStoredMapFile, downloadStoredMapText } from '../export/files';
import { copyTitle, keepsEachMap, mapsShown, mapTitleTaken, refreshMapsShown, type ShownMap } from '../opening/map-library';
import { openPreset, presetsOffered, type PresetOpen } from '../opening/presets';
import { openStoredMap, storedMapOpening, takeStoredMap, type StoredOpen } from '../opening/restore';
import { resumeTabMap, type Resumed } from '../opening/take-back';
import { sayHanded, sayUnread, sayUnstored, type ResumePress } from '../opening/stored-map-notices';
import { reviewMapTitles } from '../review/edition-review';
import { NOT_SAVED, quoted, trimmed, withName } from './library';
import { type Command, type CommandRefusal, type CommandResult, refuse } from './types';

const store = () => useEditorStore.getState();

/** Whether this page downloads a map it can read without opening it: its last two visits ended on
 *  screen without a leave, and opening the map again is what may have ended them. */
export function downloadsUnopened(): boolean {
  return unleftVisits() >= 2;
}

/** The map `id` names among those stored, read afresh: another tab may have stored, opened or deleted one since the window last read. */
async function listed(id: string): Promise<ShownMap | CommandRefusal> {
  await refreshMapsShown();
  return mapsShown().maps.find((map) => map.id === id) ?? refuse(id ? `No stored map has the id ${id}; maps.list gives the ids.` : 'id must name a stored map.');
}

const named = (map: ShownMap): string => (map.title !== null ? quoted(map.title) : 'the untitled map');
const SEVERAL_ONLY = 'This browser keeps one map, so there is no other map to act on.';
const UNREADABLE = 'This build cannot read that map; it can only be deleted or downloaded as it is stored.';
const HELD = 'Another tab has that map open.';
const NOT_READ = 'The data the browser keeps for the maps could not be read this time, so the map did not open; ask again.';
const HANDED = 'The browser could not be reached to take the map from the tab that has it, so that tab goes on editing it; ask again.';
const TITLE_HELD = 'The title is the imported picture\'s own: it can be changed once the map has changed substantially.';

const OPENED: Readonly<Record<StoredOpen, CommandResult>> = {
  opened: 'The map is open in this tab; the map that was open is saved and stays in the library.',
  open: 'That map is already open in this tab.',
  asked: 'The map changes what stands under a landmark, so it opens once the user has chosen in the repair window.',
  held: refuse(HELD),
  missing: refuse('That map is no longer stored.'),
  unreadable: refuse(UNREADABLE),
  refused: refuse('The map on screen is set aside for a planet being edited or a repair by hand; end that first.'),
  unsaved: refuse('The browser could not store the newest changes of the map on screen, and no file of them was saved; save a map file or a Share Image first, or the changes are lost.'),
  busy: refuse('Another stored map is being opened in this tab; ask again once it is open.'),
  unstored: refuse(NOT_SAVED),
  unread: refuse(NOT_READ),
  handed: refuse(HANDED),
  separate: 'The browser refused to store the newest changes of that map, which another tab left unstored, so they are open in this tab as a map of their own, saved as a new map once the browser stores it; the stored map keeps what it held.',
};

const PRESET_OPENED: Readonly<Record<PresetOpen, CommandResult>> = {
  opened: 'A copy of the preset is open in this tab as a new map; the map that was open is saved and stays in the library, and the preset is unchanged.',
  asked: OPENED.asked,
  unknown: refuse('No preset has that id; maps.list gives the presets.'),
  unread: refuse('The preset\'s file could not be read.'),
  'one-map': refuse('This browser keeps one map, where the presets are not offered.'),
  refused: OPENED.refused,
  unsaved: OPENED.unsaved,
  busy: OPENED.busy,
};

const RESUMED: Readonly<Record<Resumed | 'busy', CommandResult>> = {
  resumed: 'This tab has its map back and goes on where it stood; the map was not saved in another tab meanwhile.',
  opened: 'This tab has its map back as it was last saved in another tab, under whatever this tab was in the middle of that could stay.',
  asked: 'The map as it was last saved in another tab changes what stands under a landmark, so it opens once the user has chosen in the repair window.',
  apart: 'No stored map could take what this tab shows (the map was deleted, cannot be read, or holds work here that the browser refused to store), so this tab keeps the map on screen as a map of its own, stored as a new map.',
  open: 'This tab already has its map.',
  busy: refuse('Another stored map is being opened in this tab; ask again once it is open.'),
  unstored: refuse(NOT_SAVED),
  unread: refuse(NOT_READ),
  handed: refuse(HANDED),
  separate: 'The browser refused to store the newest changes another tab left of this map, so they are open in this tab as a map of their own, saved as a new map once the browser stores it; the stored map keeps what it held.',
};

/** Takes back the map another tab took from this one, and puts the window of maps away once the tab has a map of its own again. */
async function resume(press: ResumePress = 'resume'): Promise<CommandResult> {
  const how = await resumeTabMap(press);
  if (how !== 'busy' && how !== 'open' && how !== 'unstored' && how !== 'unread' && how !== 'handed') store().setModal('maps', false);
  return RESUMED[how];
}

/** Opens the stored map, taken first from the tab that has it where `take` says so, and puts the
 *  window of maps away once the map, or the repair question it raised, stands in its place. */
async function open(id: string, take = false): Promise<CommandResult> {
  const how = await (take ? takeStoredMap(id) : openStoredMap(id));
  if (how === 'opened' || how === 'asked' || how === 'separate') store().setModal('maps', false);
  if (how === 'unsaved') showToast(translate('maps.leave_unsaved'), 'error');
  if (how === 'unstored') sayUnstored();
  if (how === 'unread') sayUnread();
  if (how === 'handed') sayHanded();
  return OPENED[how];
}

export const MAP_COMMANDS: readonly Command[] = [
  {
    id: 'maps.library', effect: 'answer', target: 'app', labelKey: 'modal.new_title',
    description: 'Opens the Change planet window, which the menu\'s entry of that name opens: it lists the maps this browser keeps, with New map first and the presets after them. Where the edition keeps one map it opens the planet choice instead.',
    args: [],
    invoke() {
      store().setModal(PLANET_ENTRY, true);
      return PLANET_ENTRY === 'maps' ? 'The Change planet window is open on the stored maps.' : 'The Change planet window is open.';
    },
  },
  {
    id: 'maps.list', effect: 'answer', target: 'app', labelKey: 'modal.new_title',
    description: 'Lists the maps this browser keeps, most recently saved first: each with its id, its title, its planet, when it was last saved, and whether it is this tab\'s, open in another tab or unreadable.',
    args: [],
    async invoke() {
      await refreshMapsShown();
      // A listing names a map by its title only once the check has passed it, so it waits for the check.
      await reviewMapTitles(mapsShown().maps.map((map) => map.rawTitle));
      const { status, maps, several } = mapsShown();
      if (status === 'failed') return refuse('The browser\'s storage could not be read.');
      const presets = presetsOffered()
        ? `\nPresets, each opened as a copy by maps.open_preset:\n${MAP_PRESETS.map((preset) => `${preset.id}, ${preset.templateId}, ${preset.objects} objects`).join('\n')}`
        : '';
      if (maps.length === 0) return `No map is stored yet: a map is kept from its first save that holds something.${presets}`;
      const lines = maps.map((map) => [
        map.id, named(map), map.templateId, new Date(map.changedAt).toISOString(),
        map.own ? 'this tab\'s map' : map.held ? 'open in another tab' : map.unreadable ? 'unreadable' : 'stored',
      ].join(', '));
      return `${several ? `${maps.length} stored` : 'This browser keeps one map'}:\n${lines.join('\n')}${presets}`;
    },
  },
  {
    id: 'maps.open', effect: 'destroy', target: 'map', labelKey: 'maps.open', discardsHistory: true,
    description: 'Opens a stored map in this tab, as Open does on its card: the map on screen is saved first and stays in the library, and the stored map takes its place with its own undo history and camera. Refused for a map another tab has open (maps.take_over takes it) and for one this build cannot read.',
    args: [{ name: 'map', kind: 'string', description: 'The map id from maps.list.' }],
    async invoke({ map }) {
      // A press that lands while a map is being opened opens nothing more.
      if (storedMapOpening()) return OPENED.busy;
      const found = await listed(String(map));
      if ('ok' in found) return found;
      if (found.unreadable) return refuse(UNREADABLE);
      if (found.held) return refuse(HELD);
      return open(found.id);
    },
  },
  {
    id: 'maps.open_preset', effect: 'destroy', target: 'map', labelKey: 'maps.open', discardsHistory: true,
    description: 'Opens a copy of a preset map in this tab as a new map, as a press on its card does: the map on screen is saved first and stays in the library, the copy is stored as a map of its own at its first save, and the preset never changes. Offered where the browser keeps each map.',
    offered: { now: presetsOffered },
    args: [{ name: 'preset', kind: 'enum', values: MAP_PRESETS.map((preset) => preset.id), description: 'The preset\'s id from maps.list.' }],
    async invoke({ preset }) {
      const how = await openPreset(String(preset));
      if (how === 'opened' || how === 'asked') store().setModal('maps', false);
      if (how === 'unsaved') showToast(translate('maps.leave_unsaved'), 'error');
      if (how === 'unread') showToast(translate('maps.preset_unread'), 'error');
      return PRESET_OPENED[how];
    },
  },
  {
    id: 'maps.open_in_tab', effect: 'outward', target: 'app', labelKey: 'maps.open_in_tab',
    description: 'Opens a stored map in a new browser tab, which edits it there while this tab goes on with its own map. Read the maps first (maps.list). Not offered where the browser keeps one map; refused for this tab\'s own map, for a map another tab has open and for one this build cannot read.',
    // Offered where another tab would find the maps: not where the browser keeps one, nor where a page of another origin frames this one.
    offered: { now: () => keepsEachMap() && newTabSharesStorage() },
    args: [{ name: 'map', kind: 'string', description: 'The map id from maps.list.' }],
    // Nothing is awaited: a browser opens a tab only within the press that asked for it.
    invoke({ map }) {
      const found = mapsShown().maps.find((entry) => entry.id === String(map));
      if (!found) return refuse(`No listed map has the id ${String(map)}; maps.list reads the ids.`);
      if (found.unreadable) return refuse(UNREADABLE);
      if (found.own) return refuse('This tab has that map open.');
      if (found.held) return refuse(HELD);
      return openTabForMap(found.id) ? 'The map is opening in a new tab.' : refuse('The browser opened no tab.');
    },
  },
  {
    id: 'maps.take_over', effect: 'destroy', target: 'map', labelKey: 'maps.take_over', discardsHistory: true,
    description: 'Opens in this tab a map another tab has open, or takes back the map this tab was editing when another tab took it over: the other tab saves it, lets it go and stands paused. Asked of the user once before a control runs it.',
    args: [{ name: 'map', kind: 'string', description: 'The map id from maps.list.' }],
    async invoke({ map }) {
      if (storedMapOpening()) return OPENED.busy;
      const found = await listed(String(map));
      if ('ok' in found) return found;
      if (found.unreadable) return refuse(UNREADABLE);
      // The map another tab took from this one comes back to what this tab holds of it.
      const mine = liveTabMap().state();
      if (mine.status === 'paused' && mine.id === found.id) return resume();
      return open(found.id, found.held);
    },
  },
  {
    id: 'maps.resume', effect: 'destroy', target: 'map', labelKey: 'maps.paused_resume', discardsHistory: true,
    description: 'Takes back the map this tab was editing after another tab took it over, as Edit here does in the notice, whatever this tab is in the middle of (a planet being drawn, a repair by hand, an open window): the other tab saves it, lets it go and stands frozen in turn. Where the map was not saved elsewhere meanwhile, this tab goes on exactly where it stood; where it was, the stored map is the map, a repair by hand of the older content ends, and a planet being drawn stays with the stored map behind it. Offered only in a tab whose map another tab took over.',
    offered: { now: () => liveTabMap().state().status === 'paused', watch: subscribeTabMap },
    args: [{
      name: 'from', kind: 'enum', values: ['notice', 'export_first'], optional: true,
      description: 'The control the take-back is pressed from, which a refusal names: the notice\'s Edit here, or Export first in the Change planet window, which exports once the map is back. Left out, the notice.',
    }],
    invoke({ from }) {
      if (liveTabMap().state().status !== 'paused') return refuse('No other tab took this tab\'s map over.');
      return resume(from === 'export_first' ? 'export' : 'resume');
    },
  },
  {
    id: 'maps.rename', effect: 'change', target: 'app', labelKey: 'maps.rename',
    description: 'Gives a stored map another title, the one name a map has. Refused for a title another stored map holds, for a title an imported picture still holds, for a map another tab has open and for one this build cannot read; this tab\'s own map is renamed through map.notes.',
    args: [
      { name: 'map', kind: 'string', description: 'The map id from maps.list.' },
      { name: 'title', kind: 'string', description: `The new title, at most ${NOTE_LIMITS.title} characters.` },
    ],
    async invoke({ map, title }) {
      const found = await listed(String(map));
      if ('ok' in found) return found;
      if (found.unreadable) return refuse(UNREADABLE);
      if (found.held) return refuse(HELD);
      if (found.titleHeld) return refuse(TITLE_HELD);
      const next = trimmed(title);
      if (next !== found.rawTitle && mapTitleTaken(found.id, next)) return refuse(`Another stored map is already titled ${quoted(next)}; choose another title.`);
      return withName(next, found.rawTitle, 'title', NOTE_LIMITS.title, async () => {
        if (found.own) {
          const live = store().gridState;
          if (!live) return refuse(NOT_SAVED);
          store().setMapNotes({ ...live.notes, title: next });
          if (store().gridState?.notes?.title !== next) return refuse(TITLE_HELD);
          autosave.flush();
          await autosave.settled();
          return `The map is now titled ${quoted(next)}.`;
        }
        // Held for this tab while it is read and written, as a deletion holds it, so no tab opens
        // it with the earlier title in hand and no deletion lands between the two.
        // The map this tab is opening is held for it until it is on screen, and is not renamed meanwhile.
        const tab = liveTabMap();
        const opening = tab.opening() === found.id;
        const renamed = opening ? false : await tab.holding(found.id, () => liveMaps().rename(found.id, next));
        if (renamed === 'held') return refuse(HELD);
        if (renamed === true) return `The map is now titled ${quoted(next)}.`;
        showToast(translate('maps.rename_refused'), 'error');
        return opening ? OPENED.busy : refuse(NOT_SAVED);
      });
    },
  },
  {
    id: 'maps.duplicate', effect: 'change', target: 'app', labelKey: 'maps.duplicate',
    description: 'Stores a copy of a stored map as another map, titled as a copy of its title and numbered where that title is taken, with nothing of the assistant\'s conversation about the original. Refused where the browser keeps one map and for a map this build cannot read.',
    args: [{ name: 'map', kind: 'string', description: 'The map id from maps.list.' }],
    async invoke({ map }) {
      if (liveMaps().kind === 'one') return refuse(SEVERAL_ONLY);
      const found = await listed(String(map));
      if ('ok' in found) return found;
      if (found.unreadable) return refuse(UNREADABLE);
      if (found.own) {
        autosave.flush();
        await autosave.settled();
      }
      // A title an imported picture holds is the picture's own, so its copy keeps it unchanged.
      const copy = await liveMaps().duplicate(found.id, found.titleHeld ? undefined : copyTitle(found));
      if (copy !== null) return `A copy of ${named(found)} is stored as map ${copy}.`;
      showToast(translate('maps.duplicate_refused'), 'error');
      return refuse(NOT_SAVED);
    },
  },
  {
    id: 'maps.delete', effect: 'destroy', target: 'app', labelKey: 'maps.delete',
    description: 'Deletes a stored map for good, with the assistant\'s conversation about it. Refused for a map any tab has open, this tab\'s own included. Asked of the user before a control runs it.',
    args: [{ name: 'map', kind: 'string', description: 'The map id from maps.list.' }],
    async invoke({ map }) {
      const found = await listed(String(map));
      if ('ok' in found) return found;
      if (found.own || found.held) return refuse(found.own ? 'This tab has that map open; open another map first.' : HELD);
      // The map this tab is opening is held for it until it is on screen, and is not deleted meanwhile.
      const tab = liveTabMap();
      if (tab.opening() === found.id) {
        showToast(translate('maps.delete_refused'), 'error');
        return OPENED.busy;
      }
      // Held for this tab while it is deleted, so no tab opens it meanwhile.
      try {
        // A deletion needs nothing of the map: it runs where the store refuses the map's journal too.
        if ((await tab.holding(found.id, () => liveMaps().remove(found.id), true)) === 'held') return refuse(HELD);
      } catch (err) {
        console.error('[maps] delete failed', err);
        showToast(translate('maps.delete_refused'), 'error');
        return refuse('The browser could not delete the map.');
      }
      return `${found.title !== null ? `Map ${quoted(found.title)}` : 'The untitled map'} is deleted.`;
    },
  },
  {
    id: 'maps.download', effect: 'outward', target: 'app', labelKey: 'maps.download',
    description: 'Downloads a stored map without opening it: the stored text of a map this build cannot read, exactly as the browser holds it, so it can be kept before the map is deleted, or, on a page whose last two visits ended without the page being left, a map file of a map it can read. The export notice opens first, and the file is written only once the user has read and accepted it there.',
    offered: { now: downloadsReach },
    args: [{ name: 'map', kind: 'string', description: 'The map id from maps.list.' }],
    async invoke({ map }, ctx) {
      const found = await listed(String(map));
      if ('ok' in found) return found;
      if (!found.unreadable && !downloadsUnopened()) return refuse('That map can be read: open it and save a map file from Save and share.');
      if (!ctx.exportNotice) return refuse('The export notice cannot be shown here, so no file is written.');
      const how = await (found.unreadable ? downloadStoredMapText : downloadStoredMapFile)(found.id, { confirmNotice: ctx.exportNotice });
      if (how === 'held') return refuse('No download reaches the player here.');
      if (how === 'none') return refuse('The browser holds no text for that map.');
      if (how === 'written' && downloadsUntold()) return 'The download was started; this page cannot tell whether the file arrived.';
      if (how === 'declined') return refuse('The user did not accept the export notice, so no file was written.');
      if (how === 'refused') return refuse('The map file was not written, and the player was told why.');
      return found.unreadable ? 'The map\'s stored text was downloaded.' : 'The map was downloaded as a map file without being opened.';
    },
  },
];
