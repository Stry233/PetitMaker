// @vitest-environment jsdom
/** The welcome-back offer where the browser keeps each map as a record: which map a start offers,
 *  what its two answers leave stored, and how the offer meets the other tabs, a map the player asked
 *  for and a cancelled repair. The tabs share one store, as the tabs of one browser do. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { takeMap, tabWorld, type TabWorld, type WorldTab } from '../../_support/tab-world';
import { storedSave, workingMap } from '../../_support/stored-maps';
import { useEditorStore } from '../../../state/store';
import { installEditorSession } from '../../../editor/session/install';
import { RESTORE_AFTER_MS } from '../../../editor/opening/restore-clock';
import { __setRestoreOffer, acceptRestoreOffer, declineRestoreOffer, restoreOffer, showRestoreDeadline } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { cancelRepair, repairAutomatically, repairByHand } from '../../../editor/opening/landmark-repair';
import { routeImport } from '../../../editor/opening/import-flow';
import { runCommand } from '../../../editor/commands/run';
import { autosave } from '../../../editor/live/autosave';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps, liveTabMap } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { translateFor } from '../../../i18n/context';
import { exportableState } from '../../../io/export/exportable';
import { CURRENT_VERSION } from '../../../io/save/format';
import { mapLinkFor } from '../../../io/share';
import { createMapLibrary, type MapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { readStoredSave } from '../../../io/storage/stored-save';
import { createTabMap, TAKE_OVER_WAIT_MS, type TabMap } from '../../../io/storage/maps/tab-map';
import { planetNaming } from '../../../editor/planet/planet-names';
import { PREFS } from '../../../platform/storage/prefs';
import { setToastPresenter } from '../../../platform/channels/toast-bus';
import { TerrainType, type GridState } from '../../../core/model/types';
import { houseInGems, seen } from './_files';
import { paintMountain, settleAutosave } from '../../_support/autosave-steps';

const store = () => useEditorStore.getState();
let backend: MapBackend;
let world: TabWorld;
let maps: MapLibrary;
let stop = (): void => {};

/** The mountain cells of row 30, which the tests' edits paint. */
const painted = (state: GridState): number[] => state.cells[30]!.flatMap((cell, x) => (cell.terrain?.type === TerrainType.Mountain ? [x] : []));
const onScreen = (): number[] => painted(store().gridState!);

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
  store().setModal('maps', false);
  newMap(editorPort, 'hexia');
  stop = installEditorSession({ frameFlashMs: 0 });
  await act(async () => { await openTabMap(); });
}

/** A map titled `title` saved by a tab that has closed since, with its small picture and, where
 *  `log` is given, the assistant's session kept with it; answers its id and its stored text. */
async function savedMap(title: string, state: GridState = workingMap(title), log?: string): Promise<{ id: string; save: string }> {
  const page = world.open();
  const library = createMapLibrary(backend);
  const tab: TabMap = createTabMap(library, page.ports);
  const save = storedSave(state);
  expect(await tab.write(save, mapFacts(state))).toBe('stored');
  const id = tab.state().id!;
  expect(await library.setThumb(id, 'data:image/jpeg;base64,AAAA', library.entry(id)!.changedAt)).toBe('stored');
  if (log !== undefined) expect(await tab.keep('assistant-log', log)).toBe('stored');
  page.close();
  return { id, save };
}

/** What a card shows of map `id` and the save it stands beside; `bind` counts the tabs that held the map. */
async function asStored(id: string): Promise<{ entry: unknown; save: string | null; log: string | null }> {
  const { bind: _held, ...entry } = (await createMapLibrary(backend).list()).find((listed) => listed.id === id)!;
  return { entry, save: await backend.save(id), log: await backend.attachment(id, 'assistant-log') };
}

beforeEach(() => {
  localStorage.clear();
  // The start question is answered, so no window of its own stands over the visit.
  localStorage.setItem(PREFS.newMapStart.key, 'original');
  vi.useFakeTimers();
  publishChosenSurfaces(false);
  backend = memoryMapBackend();
  world = tabWorld();
});
afterEach(() => {
  cancelRepair();
  stop();
  stop = () => {};
  autosave.clear();
  __setRestoreOffer(null);
  __setLiveMaps();
  vi.useRealTimers();
  localStorage.clear();
  history.replaceState(null, '', location.pathname);
});

describe('the saved map a start offers', () => {
  spec('FILE-52', 'is, in a new tab, the most recently saved map no other tab has open', async () => {
    await savedMap('Saved first');
    vi.setSystemTime(Date.now() + 60_000);
    const recent = await savedMap('Saved last');
    await start(world.open());
    expect(onScreen(), 'the start stands on a fresh map').toEqual([]);
    expect(store().gridState?.notes?.title).toBeUndefined();
    expect(restoreOffer()?.state.notes?.title).toBe('Saved last');
    expect(liveTabMap().state()).toEqual({ id: null, status: 'none' });
    await act(async () => { expect(await acceptRestoreOffer()).toBe(true); });
    expect(liveTabMap().state()).toEqual({ id: recent.id, status: 'own' });
    expect(store().gridState?.notes?.title).toBe('Saved last');
  });

  spec('FILE-17', 'resumes by itself once it has stood on screen for twelve seconds', async () => {
    const saved = await savedMap('Left yesterday');
    await start(world.open());
    const leave = showRestoreDeadline();
    await act(async () => { await vi.advanceTimersByTimeAsync(RESTORE_AFTER_MS - 1); });
    expect(restoreOffer()).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    leave();
    expect(restoreOffer()).toBeNull();
    expect(liveTabMap().state()).toEqual({ id: saved.id, status: 'own' });
    expect(store().gridState?.notes?.title).toBe('Left yesterday');
  });

  spec('FILE-17', 'stays stored as it was after Start fresh, with what is kept with it, and the work that follows is saved as another map', async () => {
    const saved = await savedMap('Left yesterday', undefined, '{"kept":"with the map"}');
    const before = await asStored(saved.id);
    expect(before.log).toBe('{"kept":"with the map"}');
    vi.setSystemTime(Date.now() + 60_000);

    await start(world.open());
    expect(restoreOffer()).not.toBeNull();
    expect((await runCommand('session.decline_restore')).ok).toBe(true);
    expect(restoreOffer()).toBeNull();
    expect(world.held(), 'the declined map is held by no tab, as it was while on offer').toEqual([]);
    expect(liveTabMap().state()).toEqual({ id: null, status: 'none' });
    await settleAutosave();
    expect(await asStored(saved.id)).toEqual(before);

    paintMountain(40);
    await settleAutosave();
    const mine = liveTabMap().state().id!;
    expect(mine).not.toBe(saved.id);
    expect(painted(readStoredSave((await backend.save(mine))!)!.state)).toEqual([40]);
    expect(await asStored(saved.id)).toEqual(before);
    expect(await backend.entries()).toHaveLength(2);
  });

  spec('FILE-51', 'leaves no record of the fresh map while nothing is drawn on it, whichever answer the offer got', async () => {
    const saved = await savedMap('Left yesterday');
    await start(world.open());
    // On offer: the fresh map on screen is not stored, however long it stands or however the page is hidden.
    await settleAutosave();
    window.dispatchEvent(new Event('pagehide'));
    await settleAutosave();
    expect((await backend.entries()).map(([id]) => id)).toEqual([saved.id]);
    act(() => { declineRestoreOffer(); });
    await settleAutosave();
    window.dispatchEvent(new Event('pagehide'));
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    await settleAutosave();
    expect((await backend.entries()).map(([id]) => id)).toEqual([saved.id]);
    expect(liveTabMap().state()).toEqual({ id: null, status: 'none' });
    expect(world.journal()).toEqual([]);
  });

  spec('FILE-17', 'ends at the visitor\'s first edit, which is saved as another map beside the one that was offered', async () => {
    const saved = await savedMap('Left yesterday');
    const before = await asStored(saved.id);
    await start(world.open());
    paintMountain(41);
    expect(restoreOffer()).toBeNull();
    await settleAutosave();
    expect(world.held().filter((name) => name.endsWith(saved.id)), 'the map that was offered is free').toEqual([]);
    expect(await asStored(saved.id)).toEqual(before);
    expect(painted(readStoredSave((await backend.save(liveTabMap().state().id!))!)!.state)).toEqual([41]);
  });

  spec('FILE-17', 'is offered again after a reload while the fresh map holds nothing', async () => {
    const tab = world.open();
    await start(tab);
    paintMountain(30);
    await settleAutosave();
    const mine = liveTabMap().state().id!;
    tab.close();

    const reloaded = world.open(tab.ports.session.get());
    await start(reloaded);
    expect(restoreOffer() && painted(restoreOffer()!.state)).toEqual([30]);
    act(() => { declineRestoreOffer(); });
    await settleAutosave();
    reloaded.close();

    await start(world.open(reloaded.ports.session.get()));
    expect(restoreOffer() && painted(restoreOffer()!.state), 'the tab still remembers its map').toEqual([30]);
    await act(async () => { await acceptRestoreOffer(); });
    expect(liveTabMap().state()).toEqual({ id: mine, status: 'own' });
  });
});

describe('one saved map offered in several tabs', () => {
  /** Another tab's start, as the page's own start asks it: the map it would offer, held by no tab. */
  const offeredTo = (tab: TabMap) => tab.start(null, true);
  /** Another tab resuming the map it was offered, as the page's own resume does: the lock, the word to the others, the binding. */
  async function resumeIn(tab: TabMap, id: string): Promise<'bound' | 'held' | 'moved'> {
    if ((await tab.reserve(id)) === 'held') return 'held';
    tab.tell();
    return tab.bind(id);
  }

  spec('FILE-52', 'is offered in every new tab, two or three, and held by none of them while their cards stand', async () => {
    const saved = await savedMap('Left yesterday');
    const second = createTabMap(createMapLibrary(backend), world.open().ports);
    const third = createTabMap(createMapLibrary(backend), world.open().ports);
    expect(await offeredTo(second)).toEqual({ open: saved.id });
    await start(world.open());
    expect(restoreOffer()?.state.notes?.title).toBe('Left yesterday');
    expect(store().modals.maps).toBe(false);
    expect(await offeredTo(third)).toEqual({ open: saved.id });
    expect(world.held(), 'an offer holds nothing').toEqual([]);
  });

  spec('FILE-17', 'opens in the tab that answers first, and the card closes in this tab, which stays on its fresh map and says nothing', async () => {
    const saved = await savedMap('Left yesterday');
    const before = await asStored(saved.id);
    const said: string[] = [];
    const unsay = setToastPresenter((text) => { said.push(text); });
    await start(world.open());
    const leave = showRestoreDeadline();
    const second = createTabMap(createMapLibrary(backend), world.open().ports);
    const third = createTabMap(createMapLibrary(backend), world.open().ports);
    expect(await offeredTo(second)).toEqual({ open: saved.id });
    expect(await offeredTo(third)).toEqual({ open: saved.id });

    expect(await resumeIn(second, saved.id)).toBe('bound');
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(restoreOffer(), 'the card closes here as the other tab resumes').toBeNull();
    expect(await resumeIn(third, saved.id), 'and the third tab\'s answer comes too late').toBe('held');
    expect(second.state()).toEqual({ id: saved.id, status: 'own' });
    expect(liveTabMap().state()).toEqual({ id: null, status: 'none' });
    expect(onScreen()).toEqual([]);
    // The wait this tab's card had left runs out: nothing opens, and nothing is said.
    await act(async () => { await vi.advanceTimersByTimeAsync(RESTORE_AFTER_MS * 2); });
    leave();
    expect(onScreen()).toEqual([]);
    expect(store().gridState?.notes?.title).toBeUndefined();
    expect(liveTabMap().state()).toEqual({ id: null, status: 'none' });
    unsay();
    expect(said).toEqual([]);
    // What is drawn here afterwards is a map of its own, and the resumed map is as it was.
    paintMountain(42);
    await settleAutosave();
    expect(liveTabMap().state().id).not.toBe(saved.id);
    expect(await asStored(saved.id)).toEqual(before);
  });

  spec('FILE-17', 'opens here where this tab answers first, and the other tabs\' answers then find it taken', async () => {
    const saved = await savedMap('Left yesterday');
    await start(world.open());
    const second = createTabMap(createMapLibrary(backend), world.open().ports);
    const third = createTabMap(createMapLibrary(backend), world.open().ports);
    expect(await offeredTo(second)).toEqual({ open: saved.id });
    expect(await offeredTo(third)).toEqual({ open: saved.id });
    await act(async () => { expect(await acceptRestoreOffer()).toBe(true); });
    expect(liveTabMap().state()).toEqual({ id: saved.id, status: 'own' });
    expect(store().gridState?.notes?.title).toBe('Left yesterday');
    expect(await resumeIn(second, saved.id)).toBe('held');
    expect(await resumeIn(third, saved.id)).toBe('held');
    expect(second.state().status).toBe('none');
  });

  spec('FILE-17', 'a countdown that ends just after another tab took the map opens nothing and says nothing', async () => {
    const saved = await savedMap('Left yesterday');
    const said: string[] = [];
    const unsay = setToastPresenter((text) => { said.push(text); });
    await start(world.open());
    const leave = showRestoreDeadline();
    await act(async () => { await vi.advanceTimersByTimeAsync(RESTORE_AFTER_MS - 1); });
    // The other tab has the lock and its word has not reached this tab yet, as at one instant.
    const second = createTabMap(createMapLibrary(backend), world.open().ports);
    expect(await second.reserve(saved.id)).toBe('reserved');
    expect(restoreOffer()).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    leave();
    expect(restoreOffer()).toBeNull();
    expect(liveTabMap().state()).toEqual({ id: null, status: 'none' });
    expect(store().gridState?.notes?.title).toBeUndefined();
    expect(store().repairSession).toBeNull();
    unsay();
    expect(said).toEqual([]);
    expect(await second.bind(saved.id)).toBe('bound');
  });

  spec('FILE-17', 'stays on offer in the other tabs after Start fresh in this one', async () => {
    const saved = await savedMap('Left yesterday');
    await start(world.open());
    const second = createTabMap(createMapLibrary(backend), world.open().ports);
    expect(await offeredTo(second)).toEqual({ open: saved.id });
    act(() => { declineRestoreOffer(); });
    await settleAutosave();
    expect(await offeredTo(second)).toEqual({ open: saved.id });
    expect(await resumeIn(second, saved.id)).toBe('bound');
  });

  spec('FILE-52', 'closes its card at once when another tab opens the offered map any other way', async () => {
    const saved = await savedMap('Left yesterday');
    await start(world.open());
    expect(restoreOffer()).not.toBeNull();
    const other = createTabMap(createMapLibrary(backend), world.open().ports);
    let taken = false;
    void takeMap(other, saved.id).then(() => { taken = true; });
    // Well inside the wait a tab that does not answer is given: the map was free.
    await act(async () => { await vi.advanceTimersByTimeAsync(TAKE_OVER_WAIT_MS / 10); });
    expect(taken).toBe(true);
    expect(other.state()).toEqual({ id: saved.id, status: 'own' });
    expect(restoreOffer()).toBeNull();
    expect(liveTabMap().state()).toEqual({ id: null, status: 'none' });
    expect(onScreen()).toEqual([]);
  });
});

describe('a map the player asked for', () => {
  spec('FILE-58', 'a page opened with a map link is offered nothing, and the saved map stays stored and free', async () => {
    const saved = await savedMap('Left yesterday');
    const before = await asStored(saved.id);
    const state = exportableState(workingMap('Sent by a friend'), planetNaming('en'));
    const link = await mapLinkFor('', state, null, { appVersion: 'test', saveVersion: CURRENT_VERSION, createdAt: '2026-01-01T00:00:00.000Z' });
    history.replaceState(null, '', `${location.pathname}${link!.slice(link!.indexOf('?'))}`);
    await start(world.open());
    expect(restoreOffer()).toBeNull();
    expect(store().mapArriving).toBe(false);
    expect(onScreen()).toEqual([]);
    expect(world.held()).toEqual([]);
    expect(await asStored(saved.id)).toEqual(before);
  });

  spec('FILE-17', 'a file handed to the page ends the offer, and the saved map stays stored and free', async () => {
    const saved = await savedMap('Left yesterday');
    const before = await asStored(saved.id);
    await start(world.open());
    expect(restoreOffer()).not.toBeNull();
    vi.useRealTimers();
    await routeImport(new File(['words'], 'notes.txt', { type: 'text/plain' }), 'notes.txt', { map: 'read', planet: 'card', video: 'card', unknown: 'refuse' });
    vi.useFakeTimers();
    expect(restoreOffer()).toBeNull();
    expect(world.held()).toEqual([]);
    expect(await asStored(saved.id)).toEqual(before);
  });
});

describe('a saved map whose latest changes the browser refuses to store', () => {
  /** A saved map whose page hid with an edit and was gone before the database stored it; answers its id. */
  async function leftInTheJournal(): Promise<string> {
    const { id } = await savedMap('Left as it was stored');
    const never = (): Promise<never> => new Promise<never>(() => {});
    const page = world.open();
    const closing = createMapLibrary({ ...backend, put: never });
    const closed = createTabMap(closing, page.ports);
    await closing.read(id);
    expect(await closed.bind(id)).toBe('bound');
    const edited = workingMap('Edited as its page hid');
    void closed.write(storedSave(edited), mapFacts(edited), { immediate: true, worthy: true });
    page.close();
    return id;
  }
  let full = false;
  beforeEach(() => {
    full = false;
    backend = memoryMapBackend(() => (full ? 'full' : null));
  });

  spec('FILE-51', 'is resumed from the offer as a copy of its own with those changes, which the stored map takes in as well once the browser can', async () => {
    const id = await leftInTheJournal();
    const said: string[] = [];
    const unsay = setToastPresenter((text) => { said.push(text); });
    try {
      full = true;
      await start(world.open());
      expect(restoreOffer()).not.toBeNull();
      await act(async () => { expect(await acceptRestoreOffer()).toBe(true); });
      expect(said[0]).toBe(translateFor('en', 'maps.opened_apart_full'));
      expect(store().gridState?.notes?.title).toBe('Edited as its page hid');
      expect(liveTabMap().state().status).toBe('own');
      expect(liveTabMap().state().id).not.toBe(id);
      full = false;
      paintMountain(31);
      await settleAutosave();
      expect((await createMapLibrary(backend).list()).map((m) => m.title).sort()).toEqual(['Edited as its page hid', 'Left as it was stored']);
      // The journal still holds those changes for the stored map, which the next start takes in.
      expect(world.journal().filter(([key]) => !key.endsWith('~copy')).map(([key]) => key.split('@')[0])).toEqual([id]);
      await act(async () => { await createTabMap(createMapLibrary(backend), world.open().ports).start(); });
      expect((await createMapLibrary(backend).list()).map((m) => m.title)).toEqual(['Edited as its page hid', 'Edited as its page hid']);
      expect(world.journal()).toEqual([]);
    } finally {
      unsay();
    }
  });

  spec('FILE-51', 'is opened in a page opened for it as a map of its own with those changes', async () => {
    const id = await leftInTheJournal();
    const said: string[] = [];
    const unsay = setToastPresenter((text) => { said.push(text); });
    try {
      full = true;
      history.replaceState(null, '', `${location.pathname}#open=${id}`);
      await start(world.open());
      expect(said[0]).toBe(translateFor('en', 'maps.opened_apart_full'));
      expect(store().modals.maps).toBe(false);
      expect(store().gridState?.notes?.title).toBe('Edited as its page hid');
      expect(liveTabMap().state().id).not.toBe(id);
    } finally {
      unsay();
    }
  });
});

describe('a resume the repair stopped', () => {
  /** A saved map whose house grew since, so resuming it asks for a repair; returns the catalog's restore. */
  async function visitAfterTheHouseGrew(): Promise<{ restore: () => void; id: string; before: unknown }> {
    const { w, grow } = houseInGems();
    const saved = await savedMap('A house among gems', w.state);
    const before = await asStored(saved.id);
    const restore = grow();
    await start(world.open());
    return { restore, id: saved.id, before };
  }

  spec('FILE-17', 'is on offer again when the question is cancelled, and no longer resumes by itself', async () => {
    const { restore, id, before } = await visitAfterTheHouseGrew();
    try {
      const fresh = store().gridState;
      const offered = seen(restoreOffer()!.state);
      await act(async () => { expect(await acceptRestoreOffer()).toBe(true); });
      expect(store().repairSession?.phase).toBe('choose');
      expect(restoreOffer()).toBeNull();
      await act(async () => { cancelRepair(); await vi.advanceTimersByTimeAsync(0); });
      expect(store().gridState).toBe(fresh);
      expect(restoreOffer() && seen(restoreOffer()!.state)).toBe(offered);
      expect(world.held(), 'on offer again, and held by no tab').toEqual([]);
      // On screen for longer than the offer's own wait, it does not open the question again by itself.
      const leave = showRestoreDeadline();
      await act(async () => { await vi.advanceTimersByTimeAsync(RESTORE_AFTER_MS * 2); });
      leave();
      expect(store().repairSession).toBeNull();
      expect(restoreOffer()).not.toBeNull();
      expect(await asStored(id)).toEqual(before);
    } finally {
      restore();
    }
  });

  spec('FILE-17', 'is on offer again when the hand repair it opened is cancelled, and the saved map is as it was', async () => {
    const { restore, id, before } = await visitAfterTheHouseGrew();
    try {
      const fresh = store().gridState;
      const offered = seen(restoreOffer()!.state);
      await act(async () => { expect(await acceptRestoreOffer()).toBe(true); });
      act(() => { expect(repairByHand()).toBe(true); });
      expect(store().gridState).not.toBe(fresh);
      await act(async () => { cancelRepair(); await vi.advanceTimersByTimeAsync(0); });
      expect(store().gridState).toBe(fresh);
      expect(restoreOffer() && seen(restoreOffer()!.state)).toBe(offered);
      expect(world.held(), 'on offer again, and held by no tab').toEqual([]);
      await settleAutosave();
      expect(await asStored(id)).toEqual(before);
      expect(liveTabMap().state()).toEqual({ id: null, status: 'none' });
      // Resumed again and repaired, the map is the tab's own.
      await act(async () => { expect(await acceptRestoreOffer()).toBe(true); });
      act(() => { expect(repairAutomatically()).not.toBeNull(); });
      expect(liveTabMap().state()).toEqual({ id, status: 'own' });
    } finally {
      restore();
    }
  });
});

describe('the saved map of an earlier version that the library could not take in', () => {
  spec('FILE-17', 'is offered from the place it was saved in, which stays as it was, and joins the saved maps at the next start that has room', async () => {
    let full = true;
    backend = memoryMapBackend(() => (full ? 'full' : null));
    const slot = storedSave(workingMap('Saved by an earlier version'));
    localStorage.setItem(PREFS.autosave.key, slot);

    await start(world.open());
    expect(restoreOffer()?.state.notes?.title).toBe('Saved by an earlier version');
    expect(await maps.list()).toEqual([]);
    await act(async () => { expect(await acceptRestoreOffer()).toBe(true); });
    expect(store().gridState?.notes?.title).toBe('Saved by an earlier version');
    // What is drawn on it finds no room either, and the earlier version's save is written over by nothing.
    paintMountain(31);
    await settleAutosave();
    expect(autosave.fault()).toBe('full');
    expect(localStorage.getItem(PREFS.autosave.key)).toBe(slot);

    full = false;
    await start(world.open());
    const listed = await maps.list();
    expect(listed.map((entry) => entry.title)).toEqual(['Saved by an earlier version']);
    expect(await backend.save(listed[0]!.id)).toBe(slot);
    expect(localStorage.getItem(PREFS.autosave.key)).toBeNull();
    expect(restoreOffer()?.state.notes?.title).toBe('Saved by an earlier version');
  });
});
