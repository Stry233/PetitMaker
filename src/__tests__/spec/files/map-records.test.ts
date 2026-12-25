// @vitest-environment jsdom
/** Maps kept as records of their own: what a tab opens at start, where its edits are saved, and what
 *  stays stored whatever a tab opens. The tabs share one store, as the tabs of one browser do. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { tabWorld, type TabWorld, type WorldTab } from '../../_support/tab-world';
import { storedSave, workingMap } from '../../_support/stored-maps';
import { useEditorStore } from '../../../state/store';
import { installEditorSession } from '../../../editor/session/install';
import { __setRestoreOffer, acceptRestoreOffer, declineRestoreOffer, openStoredMap, restoreOffer, restoreOfferHeldElsewhere, showRestoreDeadline } from '../../../editor/opening/restore';
import { openTabMap, START_HANG_MS } from '../../../editor/opening/tab-start';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { RESTORE_AFTER_MS } from '../../../editor/opening/restore-clock';
import { switchPlanet } from '../../../editor/opening/planet-switch';
import { __resetArrivals, subscribeArrival } from '../../../editor/opening/arrival';
import { commitImport } from '../../../editor/opening/import-flow';
import { createLinkImport } from '../../../editor/opening/link-import';
import { runCommand } from '../../../editor/commands/run';
import { autosave } from '../../../editor/live/autosave';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps, liveTabMap } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { inspectImportFile } from '../../../io/import/file';
import { serialize } from '../../../io/save/json-codec';
import { exportableState } from '../../../io/export/exportable';
import { mapLinkCode, mapLinkFor } from '../../../io/share';
import { CURRENT_VERSION } from '../../../io/save/format';
import { planetNaming } from '../../../editor/planet/planet-names';
import { AUTOSAVE_DEBOUNCE_MS } from '../../../io/storage/facts';
import { createMapLibrary, type MapLibrary } from '../../../io/storage/maps/map-library';
import { importLeaves, keepsOpenMap } from '../../../editor/opening/map-library';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { readStoredSave } from '../../../io/storage/stored-save';
import { createTabMap, type TabMap } from '../../../io/storage/maps/tab-map';
import { PREFS } from '../../../platform/storage/prefs';
import { setToastPresenter, type ToastAction } from '../../../platform/channels/toast-bus';
import { translateFor } from '../../../i18n/context';
import { TerrainType, type GridState } from '../../../core/model/types';
import { paintMountain, settleAutosave } from '../../_support/autosave-steps';

const store = () => useEditorStore.getState();
let backend: MapBackend;
let world: TabWorld;
let stop = (): void => {};
let maps: MapLibrary;
/** How the browser refuses a write of map `id`, null where it takes it. */
let refuses: (id: string) => 'full' | null = () => null;

/** The mountain cells of row 30, which the tests' edits paint. */
const painted = (state: GridState): number[] => state.cells[30]!.flatMap((cell, x) => (cell.terrain?.type === TerrainType.Mountain ? [x] : []));

/** One edit on the open map, as a brush tap makes it. */
/** Lets what was started end: the reading of the stored maps, the debounce, the saves handed over. */
/** Starts the editor in `tab`, as a page load does: the start's empty map, the session, and the
 *  tab's start, which stands the saved map it finds on offer. */
async function start(tab: WorldTab): Promise<void> {
  stop();
  autosave.clear();
  __setRestoreOffer(null);
  maps = createMapLibrary(backend);
  __setLiveMaps(maps, tab.ports);
  useEditorStore.getState().setModal('maps', false);
  newMap(editorPort, 'hexia');
  stop = installEditorSession({ frameFlashMs: 0 });
  await act(async () => { await openTabMap(); });
}

/** Loads the editor in `tab` and resumes the saved map on offer, where one is. */
async function load(tab: WorldTab): Promise<void> {
  await start(tab);
  await act(async () => { await acceptRestoreOffer(); });
}

/** The map on offer as painted cells, null where none stands. */
const offered = (): number[] | null => (restoreOffer() ? painted(restoreOffer()!.state) : null);

/** The map on screen as painted cells. */
const onScreen = (): number[] => painted(store().gridState!);

/** Another tab of the browser with a map titled `title` saved and open in it. */
async function otherTab(title: string): Promise<{ tab: TabMap; page: WorldTab; id: string; save: string }> {
  const page = world.open();
  const tab = createTabMap(createMapLibrary(backend), page.ports);
  const state = workingMap(title);
  const save = storedSave(state);
  expect(await tab.write(save, mapFacts(state))).toBe('stored');
  return { tab, page, id: tab.state().id!, save };
}

/** What the records hold, by id: the painted cells of each stored map. */
async function stored(): Promise<Record<string, number[]>> {
  const out: Record<string, number[]> = {};
  for (const [id] of await backend.entries()) out[id] = painted(readStoredSave((await backend.save(id))!)!.state);
  return out;
}

/** While true the database takes no write to its end, as when the page dies before a write it began is committed. */
let dying = false;

beforeEach(() => {
  localStorage.clear();
  // The start question is answered, so no window of its own stands over the visit.
  localStorage.setItem(PREFS.newMapStart.key, 'original');
  vi.useFakeTimers();
  publishChosenSurfaces(false);
  dying = false;
  refuses = () => null;
  const memory = memoryMapBackend((id) => refuses(id));
  backend = { ...memory, put: (id, entry, save, guard, carry) => (dying ? new Promise<never>(() => {}) : memory.put(id, entry, save, guard, carry)) };
  world = tabWorld();
});
afterEach(() => {
  stop();
  stop = () => {};
  autosave.clear();
  __setRestoreOffer(null);
  __setLiveMaps();
  vi.useRealTimers();
  localStorage.clear();
});

describe('maps kept as records', () => {
  spec('FILE-16', 'saves a tab\'s edits as that tab\'s own map', async () => {
    await load(world.open());
    paintMountain(30);
    await settleAutosave();
    const id = liveTabMap().state().id!;
    expect(await stored()).toEqual({ [id]: [30] });
    paintMountain(31);
    await settleAutosave();
    expect(await stored()).toEqual({ [id]: [30, 31] });
  });

  spec('FILE-16', 'keeps an edit saved as the tab was closed, though the page died before the database had stored it', async () => {
    const tab = world.open();
    await load(tab);
    paintMountain(30);
    await settleAutosave();
    const id = liveTabMap().state().id!;
    paintMountain(31);
    dying = true;
    window.dispatchEvent(new Event('pagehide'));
    tab.close();
    expect((await stored())[id]).toEqual([30]);

    dying = false;
    await load(world.open(tab.ports.session.get()));
    expect(onScreen()).toEqual([30, 31]);
    expect((await stored())[id]).toEqual([30, 31]);
    expect(world.journal()).toEqual([]);
  });

  spec('FILE-17', 'offers the tab\'s saved map at start over a fresh map, and resuming it brings the map back with the steps that undo it', async () => {
    const tab = world.open();
    await load(tab);
    paintMountain(30);
    paintMountain(31);
    await settleAutosave();
    tab.close();
    await start(world.open(tab.ports.session.get()));
    expect(onScreen(), 'the start stands on a fresh map').toEqual([]);
    expect(offered()).toEqual([30, 31]);
    expect(store().modals.maps).toBe(false);
    await act(async () => { expect(await acceptRestoreOffer()).toBe(true); });
    expect(restoreOffer()).toBeNull();
    expect(onScreen()).toEqual([30, 31]);
    act(() => { store().commandExecutor!.undo(); });
    expect(onScreen()).toEqual([30]);
  });

  spec('FILE-52', 'offers a reloaded tab the map it was editing and, once resumed, saves what follows to that map', async () => {
    const tab = world.open();
    await load(tab);
    paintMountain(30);
    await settleAutosave();
    const id = liveTabMap().state().id!;
    // Another tab saves a map later, so this tab's map is not the most recent one.
    const other = createMapLibrary(backend);
    const later = workingMap('Saved later elsewhere');
    await other.create(storedSave(later), mapFacts(later));

    tab.close();
    await start(world.open(tab.ports.session.get()));
    expect(offered(), 'the tab\'s own map, not the one saved later').toEqual([30]);
    await act(async () => { await acceptRestoreOffer(); });
    expect(onScreen()).toEqual([30]);
    paintMountain(31);
    await settleAutosave();
    expect((await stored())[id]).toEqual([30, 31]);
    expect(Object.keys(await stored())).toHaveLength(2);
  });

  spec('FILE-52', 'offers a new tab the saved map another tab has open, opens no Maps window, and keeps each tab\'s work apart once it starts fresh', async () => {
    const other = await otherTab('Open in the other tab');
    await start(world.open());
    expect(restoreOffer()?.state.notes?.title).toBe('Open in the other tab');
    expect(restoreOfferHeldElsewhere()).toBe(true);
    expect(store().modals.maps).toBe(false);
    act(() => { declineRestoreOffer(); });
    expect(onScreen()).toEqual([]);
    paintMountain(50);
    await settleAutosave();
    expect(await backend.save(other.id)).toBe(other.save);
    expect(Object.keys(await stored())).toHaveLength(2);
    expect((await stored())[liveTabMap().state().id!]).toEqual([50]);
    expect(other.tab.state()).toEqual({ id: other.id, status: 'own' });
    expect(liveTabMap().state().id).not.toBe(other.id);
  });

  spec('FILE-52', 'treats a duplicated tab as a new tab: it starts fresh while its original has the map open', async () => {
    const original = await otherTab('Open in the original tab');
    await start(world.open(original.page.ports.session.get()));
    act(() => { declineRestoreOffer(); });
    expect(store().gridState?.notes?.title).toBeUndefined();
    paintMountain(60);
    await settleAutosave();
    expect(await backend.save(original.id)).toBe(original.save);
    expect(Object.keys(await stored())).toHaveLength(2);
  });

  spec('FILE-52', 'takes the offered map over from the tab that has it open when the visitor resumes it: that tab saves it, lets it go and stands paused', async () => {
    const other = await otherTab('Taken over');
    await start(world.open());
    await act(async () => {
      const resumed = acceptRestoreOffer();
      await vi.advanceTimersByTimeAsync(0);
      await resumed;
    });
    expect(store().gridState?.notes?.title).toBe('Taken over');
    expect(liveTabMap().state()).toEqual({ id: other.id, status: 'own' });
    expect(other.tab.state()).toEqual({ id: other.id, status: 'paused' });
  });

  spec('FILE-52', 'offers the map as any saved map once the tab that had it open closes, and resumes it without asking any tab', async () => {
    const other = await otherTab('Let go meanwhile');
    await start(world.open());
    expect(restoreOfferHeldElsewhere()).toBe(true);
    other.page.close();
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(restoreOfferHeldElsewhere()).toBe(false);
    await act(async () => { await acceptRestoreOffer(); });
    expect(store().gridState?.notes?.title).toBe('Let go meanwhile');
    expect(liveTabMap().state()).toEqual({ id: other.id, status: 'own' });
  });

  spec('FILE-17', 'never resumes by itself a saved map another tab has open', async () => {
    const other = await otherTab('Left alone');
    await start(world.open());
    const off = showRestoreDeadline();
    await act(async () => { await vi.advanceTimersByTimeAsync(RESTORE_AFTER_MS * 2); });
    off();
    expect(restoreOffer()?.state.notes?.title).toBe('Left alone');
    expect(other.tab.state()).toEqual({ id: other.id, status: 'own' });
    expect(liveTabMap().state().id).not.toBe(other.id);
  });

  spec('FILE-52', 'offers the saved map in a new tab once the tab that had it open is closed', async () => {
    const other = await otherTab('Left by a closed tab');
    other.page.close();
    await start(world.open());
    expect(restoreOffer()?.state.notes?.title).toBe('Left by a closed tab');
    expect(store().modals.maps).toBe(false);
    await act(async () => { await acceptRestoreOffer(); });
    expect(store().gridState?.notes?.title).toBe('Left by a closed tab');
    expect(liveTabMap().state()).toEqual({ id: other.id, status: 'own' });
  });

  spec('FILE-52', 'resumes the map the tab was editing after a reload, though another map was saved since', async () => {
    const tab = world.open();
    await load(tab);
    paintMountain(30);
    await settleAutosave();
    const mine = liveTabMap().state().id!;
    // Another tab saves a newer map and closes; this tab is then reloaded.
    vi.setSystemTime(Date.now() + 60_000);
    const newer = await otherTab('Saved later in another tab');
    newer.page.close();
    tab.close();
    stop();
    autosave.clear();
    await load(world.open(tab.ports.session.get()));
    expect(liveTabMap().state()).toEqual({ id: mine, status: 'own' });
    expect(onScreen()).toEqual([30]);
  });

  spec('FILE-52', 'opens the map a new tab was opened for, and takes the map\'s name out of the address', async () => {
    const tab = world.open();
    await load(tab);
    paintMountain(30);
    await settleAutosave();
    const asked = liveTabMap().state().id!;
    tab.close();
    vi.setSystemTime(Date.now() + 60_000);
    const newer = await otherTab('Saved later in another tab');
    newer.page.close();
    stop();
    autosave.clear();
    history.replaceState(null, '', `${location.pathname}#open=${asked}`);
    try {
      await start(world.open());
      expect(restoreOffer(), 'a map the player asked for opens with no offer').toBeNull();
      expect(liveTabMap().state()).toEqual({ id: asked, status: 'own' });
      expect(onScreen()).toEqual([30]);
      expect(location.hash, 'a reload offers the tab\'s own map, and a copied address names none').toBe('');
    } finally {
      history.replaceState(null, '', location.pathname);
    }
  });

  spec('FILE-52', 'announces the map a tab was opened for as a map the player chose, and a reloaded tab\'s map, once resumed, as the last session', async () => {
    /** The arrival the page's presenter would be handed now. */
    const arrived = (): string | undefined => {
      let kind: string | undefined;
      subscribeArrival((arrival) => { kind = arrival.kind; })();
      return kind;
    };
    const tab = world.open();
    await load(tab);
    paintMountain(30);
    await settleAutosave();
    const asked = liveTabMap().state().id!;
    tab.close();
    __resetArrivals();
    await start(world.open(tab.ports.session.get()));
    expect(arrived(), 'the fresh map the offer stands over').toBe('boot');
    await act(async () => { await acceptRestoreOffer(); });
    expect(arrived(), 'a reload, resumed').toBe('restored');
    stop();
    autosave.clear();
    history.replaceState(null, '', `${location.pathname}#open=${asked}`);
    try {
      __resetArrivals();
      await start(world.open());
      expect(liveTabMap().state()).toEqual({ id: asked, status: 'own' });
      expect(arrived(), 'a tab opened for the map').toBe('boot');
    } finally {
      history.replaceState(null, '', location.pathname);
    }
  });

  spec('FILE-17', 'a start whose stored maps never answer gives the editor back with an empty map, and installs nothing over it later', async () => {
    const tab = world.open();
    await load(tab);
    paintMountain(30);
    await settleAutosave();
    // The page starts again and the reading of its map never answers, as a database that stalls does.
    let answer = (): void => {};
    const stalled = new Promise<void>((resolve) => { answer = resolve; });
    const memory = backend;
    backend = { ...memory, record: async (id) => { await stalled; return memory.record(id); } };
    stop();
    autosave.clear();
    maps = createMapLibrary(backend);
    __setLiveMaps(maps, tab.ports);
    newMap(editorPort, 'hexia');
    stop = installEditorSession({ frameFlashMs: 0 });
    const said: { text: string; type: string; action?: ToastAction }[] = [];
    const unsay = setToastPresenter((text, type, action) => { said.push({ text, type, ...(action ? { action } : {}) }); });
    const started = openTabMap();
    await act(async () => { await vi.advanceTimersByTimeAsync(START_HANG_MS - 1); });
    expect(store().mapArriving, 'the editor is held while the map is read').toBe(true);
    expect(said).toEqual([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(store().mapArriving, 'past the limit the editor takes presses again').toBe(false);
    expect(onScreen()).toEqual([]);
    // The player is told, once, with the way to the saved maps.
    expect(said.map(({ text, type }) => ({ text, type }))).toEqual([{ text: translateFor('en', 'maps.start_unread'), type: 'error' }]);
    expect(said[0]!.action).toMatchObject({ label: translateFor('en', 'modal.new_title'), shelf: true });
    act(() => { said[0]!.action!.run(); });
    expect(store().modals.maps).toBe(true);
    act(() => { store().setModal('maps', false); });
    unsay();
    paintMountain(40);
    // The reading answers after all: what the visitor drew meanwhile stays on screen, and nothing is offered over it.
    answer();
    await act(async () => { await started; });
    expect(onScreen()).toEqual([40]);
    expect(restoreOffer()).toBeNull();
    expect(world.held(), 'the map read too late is let go').toEqual([]);
    expect(store().mapArriving).toBe(false);
  });

  spec('FILE-17', 'a start whose stored maps cannot be read says so with the way to them, and leaves the empty map', async () => {
    const tab = world.open();
    await load(tab);
    paintMountain(30);
    await settleAutosave();
    const memory = backend;
    backend = { ...memory, record: async () => { throw new Error('the database failed'); } };
    stop();
    autosave.clear();
    maps = createMapLibrary(backend);
    __setLiveMaps(maps, tab.ports);
    newMap(editorPort, 'hexia');
    stop = installEditorSession({ frameFlashMs: 0 });
    const said: string[] = [];
    const unsay = setToastPresenter((text) => { said.push(text); });
    await act(async () => { await openTabMap(); });
    unsay();
    expect(said).toEqual([translateFor('en', 'maps.start_unread')]);
    expect(onScreen()).toEqual([]);
    expect(restoreOffer()).toBeNull();
    expect(store().mapArriving).toBe(false);
  });

  spec('FILE-51', 'does not leave a map whose newest changes the browser refused to store as if it were kept, until a file of it is saved', async () => {
    const tab = world.open();
    await load(tab);
    paintMountain(30);
    await settleAutosave();
    const first = liveTabMap().state().id!;
    const other = await otherTab('Saved in another tab');
    other.page.close();
    const stored = await backend.save(first);
    // From here the browser takes no save of this map: the changes that follow are kept nowhere.
    refuses = (id) => (id === first ? 'full' : null);
    paintMountain(31);
    await settleAutosave();
    expect(autosave.fault()).toBe('full');
    expect(importLeaves(store().gridState), 'what the import question says of the map on screen').toBe('unsaved');
    expect(keepsOpenMap(), 'whether New map may say the map stays kept').toBe(false);
    expect(await openStoredMap(other.id), 'opening another map from Maps').toBe('unsaved');
    expect(liveTabMap().state()).toEqual({ id: first, status: 'own' });
    expect(onScreen()).toEqual([30, 31]);
    expect(await backend.save(first)).toBe(stored);

    // A file of the map was saved: its work is kept there, and the map may be left.
    act(() => { store().markExported(); });
    expect(importLeaves(store().gridState)).toBe('kept');
    expect(await openStoredMap(other.id)).toBe('opened');
    expect(liveTabMap().state()).toEqual({ id: other.id, status: 'own' });
  });

  spec('FILE-51', 'takes no map from the tab that has it open while the newest changes of the map on screen are kept nowhere', async () => {
    await load(world.open());
    paintMountain(30);
    await settleAutosave();
    const first = liveTabMap().state().id!;
    const other = await otherTab('Open in the other tab');
    refuses = (id) => (id === first ? 'full' : null);
    paintMountain(31);
    await settleAutosave();
    expect(autosave.fault()).toBe('full');

    let outcome: { ok: boolean } | undefined;
    await act(async () => {
      const running = runCommand('maps.take_over', { map: other.id });
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS);
      outcome = await running;
    });
    expect(outcome?.ok).toBe(false);
    // The other tab was not asked for its map: it goes on editing it, and this tab keeps its own.
    expect(other.tab.state()).toEqual({ id: other.id, status: 'own' });
    expect(liveTabMap().state()).toEqual({ id: first, status: 'own' });
    expect(onScreen()).toEqual([30, 31]);
    const theirs = workingMap('Edited on in the other tab');
    expect(await other.tab.write(storedSave(theirs), mapFacts(theirs))).toBe('stored');
  });

  spec('FILE-51', 'leaves a map that was opened and left unchanged as it was stored: its text, its time and its picture', async () => {
    const tab = world.open();
    await load(tab);
    paintMountain(30);
    await settleAutosave();
    const first = liveTabMap().state().id!;
    expect(await maps.setThumb(first, 'data:image/jpeg;base64,AAAA', maps.entry(first)!.changedAt)).toBe('stored');
    vi.setSystemTime(Date.now() + 60_000);
    const other = await otherTab('Saved later in another tab');
    other.page.close();
    const before = { entry: maps.entry(first), save: await backend.save(first) };

    // Opened by a reload, looked at for a while, and left for another map with no edit made.
    tab.close();
    stop();
    autosave.clear();
    vi.setSystemTime(Date.now() + 60_000);
    await load(world.open(tab.ports.session.get()));
    expect(liveTabMap().state()).toEqual({ id: first, status: 'own' });
    await settleAutosave();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(await openStoredMap(other.id)).toBe('opened');
    await settleAutosave();

    const listed = await maps.list();
    // Everything a card shows of it and the save it stands beside; `bind` counts the tabs that took the map, this one included.
    const { bind: _taken, ...asListed } = listed.find((entry) => entry.id === first)!;
    const { bind: _before, ...asBefore } = before.entry!;
    expect(asListed).toEqual(asBefore);
    expect(await backend.save(first)).toBe(before.save);
    expect(listed.map((entry) => entry.id), 'its place in the list').toEqual([other.id, first]);
  });

  spec('FILE-52', 'says the saved map is being read while it is, and offers it once it is', async () => {
    const tab = world.open();
    await load(tab);
    paintMountain(30);
    await settleAutosave();
    tab.close();

    stop();
    autosave.clear();
    maps = createMapLibrary(backend);
    __setLiveMaps(maps, world.open(tab.ports.session.get()).ports);
    newMap(editorPort, 'hexia');
    stop = installEditorSession({ frameFlashMs: 0 });
    let opening!: Promise<void>;
    act(() => { opening = openTabMap(); });
    expect(store().mapArriving).toBe(true);
    expect(onScreen()).toEqual([]);
    await act(async () => { await opening; });
    expect(store().mapArriving).toBe(false);
    expect(onScreen()).toEqual([]);
    expect(offered()).toEqual([30]);
    await act(async () => { await acceptRestoreOffer(); });
    expect(onScreen()).toEqual([30]);
    // A shell mounted again joins the start that ran: the stored map is never offered or opened over the live one twice.
    paintMountain(31);
    await act(async () => { await openTabMap(); });
    expect(restoreOffer()).toBeNull();
    expect(onScreen()).toEqual([30, 31]);
  });

  spec('FILE-17', 'holds nothing back at a start with no saved map where the browser keeps one map', async () => {
    stop();
    autosave.clear();
    localStorage.clear();
    __setLiveMaps();
    newMap(editorPort, 'hexia');
    stop = installEditorSession({ frameFlashMs: 0 });
    let opening!: Promise<void>;
    act(() => { opening = openTabMap(); });
    expect(store().mapArriving).toBe(false);
    await act(async () => { await opening; });
    expect(store().mapArriving).toBe(false);
  });

  spec('FILE-51', 'keeps the session an earlier version saved as the first map and offers it', async () => {
    const earlier = workingMap('Saved by an earlier version');
    localStorage.setItem(PREFS.autosave.key, storedSave(earlier));
    await start(world.open());
    expect(restoreOffer()?.state.notes?.title).toBe('Saved by an earlier version');
    await act(async () => { await acceptRestoreOffer(); });
    expect(store().gridState?.notes?.title).toBe('Saved by an earlier version');
    expect(localStorage.getItem(PREFS.autosave.key)).toBeNull();
    expect((await maps.list()).map((entry) => entry.title)).toEqual(['Saved by an earlier version']);
    paintMountain(30);
    await settleAutosave();
    expect(await maps.list()).toHaveLength(1);
    expect(Object.values(await stored())).toEqual([[30]]);
  });

  spec('FILE-53', 'offers nothing for a saved map this version cannot read, and never saves over it', async () => {
    const newer = JSON.stringify({ version: 99, templateId: 'hexia', cells: 'written by a later version', objects: [] });
    localStorage.setItem(PREFS.autosave.key, newer);
    await start(world.open());
    expect(restoreOffer()).toBeNull();
    expect(onScreen()).toEqual([]);
    const [unreadable] = await maps.list();
    expect(unreadable?.unreadable).toBe(true);
    paintMountain(30);
    await settleAutosave();
    expect(await backend.save(unreadable!.id)).toBe(newer);
    expect(await maps.list()).toHaveLength(2);

    // The next visit offers the readable map, and the unreadable one is still there.
    world = tabWorld();
    await start(world.open());
    expect(offered()).toEqual([30]);
    expect(await backend.save(unreadable!.id)).toBe(newer);
  });
});

describe('opening another map', () => {
  /** A tab with a saved map holding one painted cell; answers that map's id and its stored text. */
  async function withSavedMap(): Promise<{ id: string; text: string }> {
    await load(world.open());
    paintMountain(30);
    await settleAutosave();
    const id = liveTabMap().state().id!;
    return { id, text: (await backend.save(id))! };
  }
  /** After another map was opened: the map that was open is stored as it was, and the tab's saves are another map's. */
  async function keptBeside(was: { id: string; text: string }, opened: (state: GridState) => void): Promise<void> {
    paintMountain(40);
    await settleAutosave();
    expect(readStoredSave((await backend.save(was.id))!)!.state.cells).toEqual(readStoredSave(was.text)!.state.cells);
    expect(painted(readStoredSave((await backend.save(was.id))!)!.state)).toEqual([30]);
    const now = liveTabMap().state().id!;
    expect(now).not.toBe(was.id);
    expect(Object.keys(await stored())).toHaveLength(2);
    opened(readStoredSave((await backend.save(now))!)!.state);
  }
  /** A save file of a map titled `title`, read as Import reads it; the answer opens it. The file is
   *  read on the real clock, which its reader waits on. */
  async function readFile(title: string): Promise<() => void> {
    vi.useRealTimers();
    const file = new Blob([serialize(workingMap(title))], { type: 'application/json' });
    const inspection = await inspectImportFile(file, 'map.json');
    vi.useFakeTimers();
    if (inspection.status !== 'ready') throw new Error(inspection.status);
    return () => act(() => { expect(commitImport({ inspection, name: 'map.json', file })).toBe(true); });
  }

  spec('FILE-51', 'New map leaves the map that was open saved as it was', async () => {
    const was = await withSavedMap();
    act(() => { switchPlanet('tafa', 'flat'); });
    await keptBeside(was, (state) => expect(state.template.id).toBe('tafa'));
  });

  spec('FILE-51', 'a map brought along to another planet is a new map, and the one it came from stays saved', async () => {
    const was = await withSavedMap();
    act(() => { switchPlanet('tafa', 'carry'); });
    await keptBeside(was, (state) => expect(state.template.id).toBe('tafa'));
  });

  spec('FILE-51', 'an opened file leaves the map that was open saved as it was', async () => {
    const open = await readFile('From a file');
    const was = await withSavedMap();
    open();
    await keptBeside(was, (state) => expect(state.notes?.title).toBe('From a file'));
  });

  spec('FILE-51', 'a map opened from a link leaves the map that was open saved as it was', async () => {
    const was = await withSavedMap();
    const path = await mapLinkFor('/toy', exportableState(workingMap('From a link'), planetNaming('en')), null, { appVersion: 'test', saveVersion: CURRENT_VERSION, createdAt: '2026-01-01T00:00:00.000Z' });
    const code = mapLinkCode(new URL(path!, 'https://example.test').search)!;
    const link = createLinkImport(() => code);
    const unwatch = link.watch();
    await vi.waitFor(() => expect(link.snapshot()).not.toBeNull());
    act(() => { link.confirm(); });
    unwatch();
    await keptBeside(was, (state) => expect(state.notes?.title).toBe('From a link'));
  });

  spec('FILE-51', 'the planet switch a command runs leaves the map that was open saved as it was', async () => {
    const was = await withSavedMap();
    await act(async () => {
      const running = runCommand('planets.switch', { planet: 'tafa' });
      await vi.advanceTimersByTimeAsync(1000);
      expect((await running).ok).toBe(true);
    });
    await keptBeside(was, (state) => expect(state.template.id).toBe('tafa'));
  });

  spec('FILE-51', 'opening a stored map saves the one that was open and brings the stored one back as it was saved', async () => {
    const first = await withSavedMap();
    act(() => { switchPlanet('hexia', 'flat'); });
    paintMountain(40);
    await settleAutosave();
    const second = liveTabMap().state().id!;
    paintMountain(41);
    let how = '';
    await act(async () => { how = await openStoredMap(first.id); });
    expect(how).toBe('opened');
    expect(onScreen()).toEqual([30]);
    await settleAutosave();
    expect(await stored()).toEqual({ [first.id]: [30], [second]: [40, 41] });
    expect(liveTabMap().state()).toEqual({ id: first.id, status: 'own' });
  });

  /** Stores a map titled `title` that no tab has open; answers its id. */
  async function keptMap(title: string): Promise<string> {
    const state = workingMap(title);
    return (await createMapLibrary(backend).create(storedSave(state), mapFacts(state))).id;
  }
  const storedTitle = async (id: string): Promise<string | undefined> => readStoredSave((await backend.save(id))!)?.state.notes?.title;

  spec('FILE-54', 'opens one saved map at a time: a second one asked for while the first is being opened opens nothing', async () => {
    await withSavedMap();
    const orchard = await keptMap('Orchard');
    const quay = await keptMap('Quay');
    let ended: string[] = [];
    await act(async () => { ended = await Promise.all([openStoredMap(orchard), openStoredMap(quay)]); });
    expect(ended).toEqual(['opened', 'busy']);
    expect(store().gridState?.notes?.title).toBe('Orchard');
    expect(liveTabMap().state()).toEqual({ id: orchard, status: 'own' });
    // What is drawn next is saved as the map on screen, and the map not opened is free and as it was.
    paintMountain(50);
    await settleAutosave();
    expect(painted(readStoredSave((await backend.save(orchard))!)!.state)).toEqual([50]);
    expect(await storedTitle(quay)).toBe('Quay');
    expect(world.held()).toEqual([`petit-map:${orchard}`]);
    let later = '';
    await act(async () => { later = await openStoredMap(quay); });
    expect(later).toBe('opened');
  });

  spec('FILE-54', 'a saved map asked for twice in a row is opened once', async () => {
    await withSavedMap();
    const orchard = await keptMap('Orchard');
    const installs: (string | undefined)[] = [];
    const off = useEditorStore.subscribe((next, was) => { if (next.gridState !== was.gridState) installs.push(next.gridState?.notes?.title); });
    const arrivals: string[] = [];
    __resetArrivals();
    const offArrival = subscribeArrival((arrival) => { if (arrival) arrivals.push(arrival.kind); });
    let ended: string[] = [];
    await act(async () => {
      const first = openStoredMap(orchard);
      // The second press lands once the map is held for the tab and is being read.
      for (let turn = 0; turn < 3; turn++) await Promise.resolve();
      ended = await Promise.all([first, openStoredMap(orchard)]);
    });
    off();
    offArrival();
    expect(ended).toEqual(['opened', 'busy']);
    expect(installs).toEqual(['Orchard']);
    expect(arrivals).toEqual(['boot']);
    expect(liveTabMap().state()).toEqual({ id: orchard, status: 'own' });
  });

  spec('FILE-52', 'refuses to open a map another tab has open, and leaves the map on screen', async () => {
    const mine = await withSavedMap();
    const other = await otherTab('Open in the other tab');
    let how = '';
    await act(async () => { how = await openStoredMap(other.id); });
    expect(how).toBe('held');
    expect(onScreen()).toEqual([30]);
    expect(liveTabMap().state()).toEqual({ id: mine.id, status: 'own' });
  });
});
