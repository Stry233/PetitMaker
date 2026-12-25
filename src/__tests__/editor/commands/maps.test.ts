// @vitest-environment jsdom
/** The commands over the maps this browser keeps, run as a control or any other caller runs them. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { tabWorld, type TabWorld } from '../../_support/tab-world';
import { stackedSave, storedSave, workingMap } from '../../_support/stored-maps';
import { buildSaveFile } from '../../../io/save/json-codec';
import { useEditorStore } from '../../../state/store';
import { installEditorSession } from '../../../editor/session/install';
import { acceptRestoreOffer } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { __resetMapsShown, mapsShown, refreshMapsShown, subscribeMapsShown } from '../../../editor/opening/map-library';
import { pressAndAwait, runCommand, commandControl } from '../../../editor/commands/run';
import { inspectImportFile } from '../../../io/import/file';
import { handFileIn } from '../../../editor/live/handed-file';
import { commitImport, createImportFlow } from '../../../editor/opening/import-flow';
import { cancelRepair, repairAutomatically } from '../../../editor/opening/landmark-repair';
import { translateFor } from '../../../i18n/context';
import { setToastPresenter } from '../../../platform/channels/toast-bus';
import { __resetArrivals, subscribeArrival, type Arrival } from '../../../editor/opening/arrival';
import { autosave } from '../../../editor/live/autosave';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps, liveTabMap } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { captureImageAttribution } from '../../../io/save/sections/image-attribution';
import { AUTOSAVE_DEBOUNCE_MS } from '../../../io/storage/facts';
import { createMapLibrary, type MapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { readStoredSave } from '../../../io/storage/stored-save';
import { createTabMap, TAKE_OVER_WAIT_MS } from '../../../io/storage/maps/tab-map';
import { __resetTextVerdicts } from '../../../state/text-check/text-verdicts';
import { __resetTriedMapTitles } from '../../../editor/review/background';
import { paintTerrainCommand } from '../../../core/model/command-build';
import { TerrainType, type GridState } from '../../../core/model/types';

const store = () => useEditorStore.getState();
let backend: MapBackend;
let world: TabWorld;
let maps: MapLibrary;
let stop = (): void => {};
/** The browser has no room for another write. */
let full = false;

/** Stores `state` as a map no tab has open; answers its id. */
async function kept(state: GridState): Promise<string> {
  const made = await createMapLibrary(backend).create(storedSave(state), mapFacts(state));
  expect(made.how).toBe('stored');
  return made.id;
}

/** Another tab with a map titled `title` open in it; answers the map's id. */
async function openElsewhere(title: string): Promise<string> {
  const tab = createTabMap(createMapLibrary(backend), world.open().ports);
  const state = workingMap(title);
  expect(await tab.write(storedSave(state), mapFacts(state))).toBe('stored');
  return tab.state().id!;
}

/** The editor loaded in a new tab: the start's empty map, the session, the tab's stored map. */
async function load(): Promise<void> {
  maps = createMapLibrary(backend);
  __setLiveMaps(maps, world.open().ports);
  __resetMapsShown();
  newMap(editorPort, 'hexia');
  stop = installEditorSession({ frameFlashMs: 0 });
  // The page stands the tab's saved map on offer, and the visitor resumes it.
  await act(async () => { await openTabMap(); await acceptRestoreOffer(); });
}

const run = async (id: string, args: Record<string, string> = {}) => {
  let outcome!: Awaited<ReturnType<typeof runCommand>>;
  await act(async () => { outcome = await runCommand(id, args); });
  return outcome;
};
const titleOf = async (id: string): Promise<string | undefined> => readStoredSave((await backend.save(id))!)?.state.notes?.title;

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  full = false;
  backend = memoryMapBackend(() => (full ? 'full' : null));
  world = tabWorld();
  __resetTextVerdicts();
  __resetTriedMapTitles();
});
afterEach(() => {
  // A repair still landing has no Cancel; it lands whole first.
  repairAutomatically();
  if (store().repairSession) cancelRepair();
  stop();
  stop = () => {};
  autosave.clear();
  __setLiveMaps();
  __resetMapsShown();
  store().setModal('maps', false);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the maps commands', () => {
  it('lists the stored maps with what the window shows of each', async () => {
    const mine = await kept(workingMap('Mine'));
    const theirs = await openElsewhere('Theirs');
    await load();
    await refreshMapsShown();
    const shown = mapsShown();
    expect(shown.status).toBe('ready');
    expect(shown.several).toBe(true);
    const facts = Object.fromEntries(shown.maps.map((m) => [m.id, { own: m.own, held: m.held, unreadable: m.unreadable }]));
    expect(facts).toEqual({ [theirs]: { own: false, held: true, unreadable: false }, [mine]: { own: true, held: false, unreadable: false } });
  });

  it('shows a title only once it has passed the text check', async () => {
    await kept(workingMap('Harbour town'));
    await load();
    const unsubscribe = subscribeMapsShown(() => {});
    await refreshMapsShown();
    // Listed before the check has answered, the title is withheld; the reading asks the check itself.
    expect(mapsShown().maps[0]).toMatchObject({ title: null, rawTitle: 'Harbour town' });
    await vi.waitFor(() => expect(mapsShown().maps[0]?.title).toBe('Harbour town'));
    unsubscribe();
  });

  /** Reads the save text `text` as a file and opens it through the import, as a drop does. */
  async function importFile(text: string): Promise<void> {
    const blob = new Blob([text], { type: 'application/json' });
    let inspection: Awaited<ReturnType<typeof inspectImportFile>> | null = null;
    void inspectImportFile(blob, 'map.json').then((got) => { inspection = got; });
    for (let i = 0; i < 400 && !inspection; i++) await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    if (inspection!.status !== 'ready') throw new Error('the file was not read');
    act(() => { commitImport({ inspection: inspection as never, name: 'map.json', file: blob }); });
  }

  const opens: { how: string; open: (orchard: string) => Promise<unknown> }[] = [
    { how: 'a stored map\'s card is pressed', open: (orchard) => pressAndAwait('maps.open', { map: orchard }) },
    { how: 'a file is opened', open: () => importFile(JSON.stringify(buildSaveFile(workingMap('Orchard')))) },
  ];
  for (const { how, open } of opens) {
    it(`[PLAN-39] lands a repair whole and stores its map when ${how} while it lands, then opens the other map`, async () => {
      await load();
      const orchard = await kept(workingMap('Orchard'));
      await importFile(stackedSave());
      // Every reading of the clock from here moves it 60 ms, so each of the landing's slices lands one step.
      let at = 0;
      vi.spyOn(performance, 'now').mockImplementation(() => (at += 60));
      void runCommand('repair.apply', { how: 'automatic' });
      const session = store().repairSession;
      const repaired = session?.phase === 'choose' ? session.pending : null;
      expect(session?.phase === 'choose' && !!session.landing).toBe(true);
      await act(async () => { await open(orchard); });
      expect(store().gridState?.notes?.title).toBe('Orchard');
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS); });
      await autosave.settled();
      const stored: number[] = [];
      for (const [id] of await backend.entries()) {
        const read = readStoredSave((await backend.save(id))!);
        if (read?.state.template.id === 'tafa') stored.push(read.state.objects.size);
      }
      expect(stored).toEqual([repaired!.objects.size]);
    });
  }

  it('opens a stored map in place of the tab\'s, which stays stored', async () => {
    const first = await kept(workingMap('First'));
    await load();
    act(() => { expect(store().commandExecutor!.execute(paintTerrainCommand([{ x: 30, y: 30 }], TerrainType.Mountain, 1)).success).toBe(true); });
    const other = await kept(workingMap('Second'));
    await run('maps.library');
    expect(store().modals.maps).toBe(true);
    __resetArrivals();
    const heard: Arrival[] = [];
    subscribeArrival((arrival) => { heard.push(arrival); });
    expect((await run('maps.open', { map: other })).ok).toBe(true);
    expect(store().modals.maps).toBe(false);
    // A map chosen among the stored ones arrives as any map does, not as the session a start brings back.
    expect(heard.map((arrival) => arrival.kind)).toEqual(['boot']);
    expect(store().gridState?.notes?.title).toBe('Second');
    expect(liveTabMap().state()).toEqual({ id: other, status: 'own' });
    await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS); });
    await autosave.settled();
    expect(readStoredSave((await backend.save(first))!)!.state.cells[30]![30]!.terrain?.type).toBe(TerrainType.Mountain);
  });

  it('opens one stored map at a time: of several openings and a take-over asked for at once, one runs and the others are refused', async () => {
    await kept(workingMap('Mine'));
    const asked = [
      { command: 'maps.open', map: await kept(workingMap('Orchard')), title: 'Orchard' },
      { command: 'maps.open', map: await kept(workingMap('Quay')), title: 'Quay' },
      { command: 'maps.take_over', map: await openElsewhere('Theirs'), title: 'Theirs' },
    ];
    await load();
    // The Maps window is open, so the stored maps are read as it shows them.
    const unsubscribe = subscribeMapsShown(() => {});
    await refreshMapsShown();
    let outcomes: { ok: boolean }[] = [];
    await act(async () => { outcomes = await Promise.all(asked.map(({ command, map }) => runCommand(command, { map }))); });
    const ran = asked.filter((_, at) => outcomes[at]!.ok);
    expect(ran).toHaveLength(1);
    expect(store().gridState?.notes?.title).toBe(ran[0]!.title);
    expect(liveTabMap().state()).toEqual({ id: ran[0]!.map, status: 'own' });
    // A map whose opening was refused opens when asked for again.
    const next = asked.find((one) => one !== ran[0] && one.command === 'maps.open')!;
    expect((await run('maps.open', { map: next.map })).ok).toBe(true);
    expect(liveTabMap().state()).toEqual({ id: next.map, status: 'own' });
    unsubscribe();
  });

  it('refuses to open or delete a map another tab has open, and takes it over when asked to', async () => {
    await kept(workingMap('Mine'));
    const theirs = await openElsewhere('Theirs');
    await load();
    expect(await run('maps.open', { map: theirs })).toMatchObject({ ok: false });
    expect(await run('maps.delete', { map: theirs })).toMatchObject({ ok: false });
    expect(store().gridState?.notes?.title).toBe('Mine');
    expect((await run('maps.take_over', { map: theirs })).ok).toBe(true);
    expect(store().gridState?.notes?.title).toBe('Theirs');
    expect(liveTabMap().state()).toEqual({ id: theirs, status: 'own' });
    expect((await maps.list()).map((m) => m.title).sort()).toEqual(['Mine', 'Theirs']);
  });

  it('reads the map of a tab another tab took over as open in another tab, and renames nothing there', async () => {
    const mine = await kept(workingMap('Harbour'));
    await load();
    expect(liveTabMap().state()).toEqual({ id: mine, status: 'own' });
    // Another tab takes the map over and then closes: this tab stands paused with the map free.
    const page = world.open();
    const other = createTabMap(createMapLibrary(backend), page.ports);
    await act(async () => { await other.takeToOpen(mine); });
    page.close();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(liveTabMap().state()).toEqual({ id: mine, status: 'paused' });

    await refreshMapsShown();
    expect(mapsShown().maps.find((map) => map.id === mine)).toMatchObject({ own: false, held: true });
    expect(await run('maps.rename', { map: mine, title: 'Renamed while paused' })).toMatchObject({ ok: false });
    expect(store().gridState?.notes?.title).toBe('Harbour');
    expect(await titleOf(mine)).toBe('Harbour');
    // Taking it back opens it here again.
    expect((await run('maps.take_over', { map: mine })).ok).toBe(true);
    expect(liveTabMap().state()).toEqual({ id: mine, status: 'own' });
    await refreshMapsShown();
    expect(mapsShown().maps.find((map) => map.id === mine)).toMatchObject({ own: true, held: false });
  });

  it('never deletes the map the tab has open, and deletes another for good with what was kept with it', async () => {
    const mine = await kept(workingMap('Mine'));
    await load();
    const other = await kept(workingMap('Other'));
    await backend.setAttachment(other, 'assistant-log', 'a conversation');
    expect(await run('maps.delete', { map: mine })).toMatchObject({ ok: false });
    expect((await run('maps.delete', { map: other })).ok).toBe(true);
    expect((await maps.list()).map((m) => m.id)).toEqual([mine]);
    expect(await backend.attachment(other, 'assistant-log')).toBeNull();
    expect(world.held()).toEqual([`petit-map:${mine}`]);
  });

  it('keeps a map held for the tab while another map is renamed or deleted', async () => {
    const mine = await kept(workingMap('Mine'));
    await load();
    const waiting = await kept(workingMap('Waiting'));
    const other = await kept(workingMap('Other'));
    const spare = await kept(workingMap('Spare'));
    // A stored map is held for the tab from its reading until its content installs, as while its load waits on the repair's question.
    expect(await liveTabMap().reserve(waiting)).toBe('reserved');
    const held = [`petit-map:${mine}`, `petit-map:${waiting}`].sort();
    expect((await run('maps.rename', { map: other, title: 'Lakeside' })).ok).toBe(true);
    expect(world.held().sort()).toEqual(held);
    expect((await run('maps.delete', { map: spare })).ok).toBe(true);
    expect(world.held().sort()).toEqual(held);
    expect((await maps.list()).map((m) => m.title).sort()).toEqual(['Lakeside', 'Mine', 'Waiting']);
  });

  it('refuses to rename or delete the map this tab is opening, in the words a refused rename and deletion have', async () => {
    const mine = await kept(workingMap('Mine'));
    await load();
    const waiting = await kept(workingMap('Waiting'));
    expect(await liveTabMap().reserve(waiting)).toBe('reserved');
    const toasts: string[] = [];
    const unpresent = setToastPresenter((text) => { toasts.push(text); });
    try {
      const renamed = await run('maps.rename', { map: waiting, title: 'Lakeside' });
      const deleted = await run('maps.delete', { map: waiting });
      expect([renamed.ok, deleted.ok]).toEqual([false, false]);
      // No other tab has the map: neither answer says one does.
      expect(JSON.stringify([renamed, deleted])).not.toContain('Another tab');
      expect(toasts).toEqual([translateFor('en', 'maps.rename_refused'), translateFor('en', 'maps.delete_refused')]);
    } finally {
      unpresent();
    }
    expect(await titleOf(waiting)).toBe('Waiting');
    expect(world.held().sort()).toEqual([`petit-map:${mine}`, `petit-map:${waiting}`].sort());
  });

  it('[FILE-51] says the data saved in the browser could not be read, not that it could not be saved, where a map is opened while the journal cannot be read', async () => {
    await kept(workingMap('Mine'));
    let unreadable = false;
    maps = createMapLibrary(backend);
    __setLiveMaps(maps, {
      ...world.open().ports,
      deepJournal: {
        set: () => Promise.resolve(true),
        remove: () => Promise.resolve(true),
        all: () => (unreadable ? Promise.reject(new Error('the database cannot be read')) : Promise.resolve([])),
      },
    });
    __resetMapsShown();
    newMap(editorPort, 'hexia');
    stop = installEditorSession({ frameFlashMs: 0 });
    await act(async () => { await openTabMap(); await acceptRestoreOffer(); });
    const other = await kept(workingMap('Nothing journaled'));
    const toasts: string[] = [];
    const unpresent = setToastPresenter((text) => { toasts.push(text); });
    try {
      unreadable = true;
      expect((await run('maps.open', { map: other })).ok).toBe(false);
      expect(toasts).toEqual([translateFor('en', 'maps.open_unread')]);
      unreadable = false;
      expect((await run('maps.open', { map: other })).ok).toBe(true);
      expect(store().gridState?.notes?.title).toBe('Nothing journaled');
    } finally {
      unpresent();
    }
  });

  it('opens a copy of the latest changes of a map the browser refuses to store as a map of its own, stored as a new map once the browser can, and the stored map takes them in as well then', async () => {
    await kept(workingMap('Mine'));
    await load();
    const left = await kept(workingMap('Left as it was stored'));
    // The map's page hid with an edit and was gone before the database stored it: the edit is in the journal alone.
    const never = (): Promise<never> => new Promise<never>(() => {});
    const page = world.open();
    const closing = createMapLibrary({ ...backend, put: never });
    const closed = createTabMap(closing, page.ports);
    await closing.read(left);
    expect(await closed.bind(left)).toBe('bound');
    const edited = workingMap('Edited as its page hid');
    void closed.write(storedSave(edited), mapFacts(edited), { immediate: true, worthy: true });
    page.close();

    const toasts: string[] = [];
    const unpresent = setToastPresenter((text) => { toasts.push(text); });
    try {
      full = true;
      expect((await run('maps.open', { map: left })).ok).toBe(true);
      expect(toasts[0]).toBe(translateFor('en', 'maps.opened_apart_full'));
      expect(store().gridState?.notes?.title).toBe('Edited as its page hid');
      const apart = liveTabMap().state();
      expect(apart.status).toBe('own');
      expect(apart.id).not.toBe(left);
      full = false;
      act(() => { expect(store().commandExecutor!.execute(paintTerrainCommand([{ x: 31, y: 30 }], TerrainType.Mountain, 1)).success).toBe(true); });
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS); await autosave.settled(); });
      expect(await titleOf(apart.id!), 'the separate map, stored').toBe('Edited as its page hid');
      expect(await titleOf(left), 'the stored map, not yet opened').toBe('Left as it was stored');
      // The journal still holds those changes for the stored map, which its next opening takes in.
      expect(world.journal().filter(([key]) => !key.endsWith('~copy')).map(([key]) => key.split('@')[0])).toEqual([left]);
      expect((await run('maps.open', { map: left })).ok).toBe(true);
      expect(store().gridState?.notes?.title).toBe('Edited as its page hid');
      expect(world.journal()).toEqual([]);
    } finally {
      unpresent();
    }
  });

  it('opens the latest changes as a map of their own from a card that showed the map open in another tab whose page has closed since, as any other opening does', async () => {
    await kept(workingMap('Mine'));
    await load();
    const left = await kept(workingMap('Left as it was stored'));
    // The card shows the map open elsewhere; that page hides with an edit the database never stores,
    // and closes once the press has read it as open there.
    const page = world.open();
    const closing = createMapLibrary({ ...backend, put: () => new Promise<never>(() => {}) });
    const closed = createTabMap(closing, page.ports);
    await closing.read(left);
    expect(await closed.bind(left)).toBe('bound');
    const edited = workingMap('Edited as its page hid');
    void closed.write(storedSave(edited), mapFacts(edited), { immediate: true, worthy: true });
    const tab = liveTabMap();
    const take = tab.takeToOpen.bind(tab);
    const closes = vi.spyOn(tab, 'takeToOpen').mockImplementation((id) => { page.close(); return take(id); });

    const toasts: string[] = [];
    const unpresent = setToastPresenter((text) => { toasts.push(text); });
    try {
      full = true;
      expect((await run('maps.take_over', { map: left })).ok).toBe(true);
      expect(closes).toHaveBeenCalled();
      expect(toasts[0]).toBe(translateFor('en', 'maps.opened_apart_full'));
      expect(store().gridState?.notes?.title).toBe('Edited as its page hid');
      expect(liveTabMap().state().id).not.toBe(left);
    } finally {
      closes.mockRestore();
      unpresent();
      full = false;
    }
  });

  it('gives a map it could not take from another tab back to that tab, which goes on with it, where the browser has no room for the save that tab made as it let go', async () => {
    // FILE-51, FILE-52. A message reaches a tab as a later task, and each read of the store takes one, as in a browser.
    world = tabWorld({ tasks: true });
    const store0 = backend;
    let slow = false;
    const tasked = (run: (...args: never[]) => unknown) => async (...args: never[]): Promise<unknown> => {
      if (slow) await new Promise((resolve) => { setTimeout(resolve, 0); });
      return run(...args);
    };
    backend = Object.fromEntries(Object.entries(store0).map(([key, value]) => [key, typeof value === 'function' ? tasked(value as (...args: never[]) => unknown) : value])) as unknown as MapBackend;
    await kept(workingMap('Mine'));
    await act(async () => {
      const loaded = load();
      await vi.advanceTimersByTimeAsync(100);
      await loaded;
    });
    // The other tab has its map, and takes it back when the tab that asked for it did not take it, as every tab does.
    const holder = createTabMap(createMapLibrary(store0), world.open().ports);
    holder.onReturned(() => { void holder.takeBack(holder.state().id!); });
    const theirs = workingMap('Theirs');
    expect(await holder.write(storedSave(theirs), mapFacts(theirs))).toBe('stored');
    const id = holder.state().id!;
    await vi.advanceTimersByTimeAsync(0);
    expect(world.held()).toContain(`petit-map:${id}`);
    // Its page is hidden while the browser has no room: its save is in the journal alone.
    full = true;
    const edited = workingMap('Theirs, as its page hid');
    expect(await holder.write(storedSave(edited), mapFacts(edited), { immediate: true, worthy: true })).toBe('full');

    const toasts: string[] = [];
    const unpresent = setToastPresenter((text) => { toasts.push(text); });
    slow = true;
    try {
      let outcome!: Awaited<ReturnType<typeof runCommand>>;
      await act(async () => {
        const asked = runCommand('maps.take_over', { map: id });
        await vi.advanceTimersByTimeAsync(TAKE_OVER_WAIT_MS + 500);
        outcome = await asked;
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(outcome.ok).toBe(false);
      expect(toasts).toEqual([translateFor('en', 'maps.open_unstored')]);
      expect(store().gridState?.notes?.title).toBe('Mine');
      expect(liveTabMap().opening()).toBeNull();
      expect(holder.state(), 'the other tab has its map back').toEqual({ id, status: 'own' });
      expect(world.held()).toContain(`petit-map:${id}`);
    } finally {
      unpresent();
      slow = false;
      full = false;
    }
    const later = workingMap('Theirs, later');
    expect(await holder.write(storedSave(later), mapFacts(later))).toBe('stored');
    expect(await titleOf(id)).toBe('Theirs, later');
  });

  it('deletes a map whose latest changes the browser refuses to store, with what its page left of them', async () => {
    const mine = await kept(workingMap('Mine'));
    await load();
    const left = await kept(workingMap('Left as it was stored'));
    const page = world.open();
    const closing = createMapLibrary({ ...backend, put: () => new Promise<never>(() => {}) });
    const closed = createTabMap(closing, page.ports);
    await closing.read(left);
    expect(await closed.bind(left)).toBe('bound');
    const edited = workingMap('Edited as its page hid');
    void closed.write(storedSave(edited), mapFacts(edited), { immediate: true, worthy: true });
    page.close();

    full = true;
    expect((await run('maps.delete', { map: left })).ok).toBe(true);
    expect((await maps.list()).map((m) => m.id)).toEqual([mine]);
    full = false;
    // The next page that starts finds nothing of the deleted map to bring back.
    const next = world.open();
    const later = createMapLibrary(backend);
    await createTabMap(later, next.ports).start(null, true);
    expect((await later.list()).map((m) => m.id)).toEqual([mine]);
    expect(world.journal()).toEqual([]);
  });

  it('renames a stored map in its save, and the tab\'s own map on screen', async () => {
    const mine = await kept(workingMap('Mine'));
    await load();
    const other = await kept(workingMap('Other'));
    expect((await run('maps.rename', { map: other, title: 'Lakeside' })).ok).toBe(true);
    expect(await titleOf(other)).toBe('Lakeside');
    expect((await run('maps.rename', { map: mine, title: 'Hillside' })).ok).toBe(true);
    expect(store().gridState?.notes?.title).toBe('Hillside');
    expect(await titleOf(mine)).toBe('Hillside');
    expect(await run('maps.rename', { map: other, title: '   ' })).toMatchObject({ ok: false });
  });

  it('opens a map no tab has open in a new tab, by an address that names it', async () => {
    const mine = await kept(workingMap('Mine'));
    const theirs = await openElsewhere('Theirs');
    await load();
    const other = await kept(workingMap('Other'));
    await refreshMapsShown();
    const opened: string[] = [];
    const open = vi.spyOn(window, 'open').mockImplementation((address) => { opened.push(String(address)); return null; });
    try {
      expect(await run('maps.open_in_tab', { map: mine })).toMatchObject({ ok: false });
      expect(await run('maps.open_in_tab', { map: theirs })).toMatchObject({ ok: false });
      expect(opened).toEqual([]);
      expect((await run('maps.open_in_tab', { map: other })).ok).toBe(true);
      expect(opened).toHaveLength(1);
      const address = new URL(opened[0]!, location.href);
      expect([address.hash, address.search], 'the map is named in the fragment, which no server is sent').toEqual([`#open=${other}`, '']);
      expect(liveTabMap().state(), 'this tab goes on with its own map').toEqual({ id: mine, status: 'own' });
    } finally {
      open.mockRestore();
    }
  });

  it('offers no new tab where a page of another origin frames the editor, whose new tab would not find the maps', async () => {
    const mine = await kept(workingMap('Mine'));
    await load();
    const other = await kept(workingMap('Other'));
    await refreshMapsShown();
    expect(commandControl('maps.open_in_tab')!.offered()).toBe(true);
    const another = { get location(): Location { throw new DOMException('cross-origin', 'SecurityError'); } };
    const framed = vi.spyOn(window, 'top', 'get').mockReturnValue(another as unknown as Window);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      expect(commandControl('maps.open_in_tab')!.offered()).toBe(false);
      expect(await run('maps.open_in_tab', { map: other })).toMatchObject({ ok: false });
      expect(open).not.toHaveBeenCalled();
      expect(liveTabMap().state()).toEqual({ id: mine, status: 'own' });
    } finally {
      framed.mockRestore();
      open.mockRestore();
    }
  });

  it('says so when the browser stores no copy, and stores none', async () => {
    const toasts: string[] = [];
    const unpresent = setToastPresenter((text) => { toasts.push(text); });
    try {
      const mine = await kept(workingMap('Mine'));
      await load();
      const other = await kept(workingMap('Other'));
      full = true;
      expect(await run('maps.duplicate', { map: other })).toMatchObject({ ok: false });
      expect(toasts).toEqual([translateFor('en', 'maps.duplicate_refused')]);
      expect((await maps.list()).map((m) => m.id).sort()).toEqual([mine, other].sort());
    } finally {
      unpresent();
    }
  });

  it('refuses to rename a map whose title an imported picture still holds', async () => {
    const fromPicture = workingMap('From a picture');
    fromPicture.imageAttribution = captureImageAttribution(fromPicture);
    await kept(workingMap('Mine'));
    const locked = await kept(fromPicture);
    await load();
    if (liveTabMap().state().id === locked) throw new Error('the locked map must not be the tab\'s own here');
    expect(await run('maps.rename', { map: locked, title: 'Mine now' })).toMatchObject({ ok: false });
    expect(await titleOf(locked)).toBe('From a picture');
  });

  it('copies a stored map as another map under the copy name, numbered once that name is taken', async () => {
    const mine = await kept(workingMap('Mine'));
    await load();
    expect((await run('maps.duplicate', { map: mine })).ok).toBe(true);
    const listed = await maps.list();
    expect(listed.map((m) => m.title).sort()).toEqual(['Mine', 'Mine copy']);
    expect(new Set(listed.map((m) => m.id)).size).toBe(2);
    expect((await run('maps.duplicate', { map: mine })).ok).toBe(true);
    expect((await maps.list()).map((m) => m.title).sort()).toEqual(['Mine', 'Mine copy', 'Mine copy 2']);
  });

  it('copies an untitled map untitled', async () => {
    const mine = await kept(workingMap(''));
    await load();
    expect((await run('maps.duplicate', { map: mine })).ok).toBe(true);
    expect((await maps.list()).map((m) => m.title)).toEqual(['', '']);
  });

  it('refuses a rename to a title another stored map holds, and changes nothing', async () => {
    const mine = await kept(workingMap('Mine'));
    await load();
    const other = await kept(workingMap('Other'));
    expect(await run('maps.rename', { map: other, title: 'Mine' })).toMatchObject({ ok: false });
    expect(await run('maps.rename', { map: mine, title: ' Other ' })).toMatchObject({ ok: false });
    expect(await titleOf(other)).toBe('Other');
    expect(store().gridState?.notes?.title).toBe('Mine');
    expect((await run('maps.rename', { map: other, title: 'Mine 2' })).ok).toBe(true);
    expect(await titleOf(other)).toBe('Mine 2');
  });

  /** `p`'s value once it settles, the clock moved on meanwhile as a page's moves. */
  async function settled<T>(p: Promise<T>): Promise<T> {
    let done = false;
    let value!: T;
    void p.then((got) => { value = got; done = true; });
    for (let i = 0; i < 400 && !done; i++) await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    if (!done) throw new Error('it never settled');
    return value;
  }

  it('opens a file whose title a stored map holds under that title numbered', async () => {
    await kept(workingMap('Orchard'));
    await kept(workingMap('Orchard 2'));
    await load();
    const flow = createImportFlow({ routing: { map: 'read', planet: 'card', video: 'card', unknown: 'read' } });
    await settled(flow.take(new File([JSON.stringify(buildSaveFile(workingMap('Orchard')))], 'map.json', { type: 'application/json' })));
    act(() => { flow.confirm(); });
    expect(store().gridState?.notes?.title).toBe('Orchard 3');
  });

  it('stores a map file the assistant hands in under its title numbered where a stored map holds it', async () => {
    await kept(workingMap('Orchard'));
    await load();
    handFileIn(JSON.stringify(buildSaveFile(workingMap('Orchard'))));
    expect((await settled(runCommand('files.import_map', {}))).ok).toBe(true);
    expect((await maps.list()).map((m) => m.title).sort()).toEqual(['Orchard', 'Orchard 2']);
  });

  it('keeps stored maps that already share a title as they are', async () => {
    const one = await kept(workingMap('Twin'));
    const two = await kept(workingMap('Twin'));
    await load();
    expect((await maps.list()).map((m) => m.title)).toEqual(['Twin', 'Twin']);
    expect([await titleOf(one), await titleOf(two)]).toEqual(['Twin', 'Twin']);
  });

  it('offers a map this build cannot read nothing but its deletion', async () => {
    await kept(workingMap('Readable'));
    const damaged = await kept(workingMap('Damaged'));
    await backend.putEntry(damaged, { format: 'something newer' });
    await load();
    for (const id of ['maps.open', 'maps.take_over', 'maps.duplicate']) expect(await run(id, { map: damaged }), id).toMatchObject({ ok: false });
    expect(await run('maps.rename', { map: damaged, title: 'Renamed' })).toMatchObject({ ok: false });
    expect((await backend.entries()).find(([id]) => id === damaged)![1]).toEqual({ format: 'something newer' });
    expect((await run('maps.delete', { map: damaged })).ok).toBe(true);
    expect((await maps.list()).map((m) => m.title)).toEqual(['Readable']);
  });
});
