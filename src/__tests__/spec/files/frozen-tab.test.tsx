// @vitest-environment jsdom
/** FILE-52: a tab whose map another tab took over freezes in whatever state it is in, and takes the
 *  map back from there. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { takeMap, tabWorld, type TabWorld, type WorldTab } from '../../_support/tab-world';
import { storedSave, workingMap } from '../../_support/stored-maps';
import { translations } from '../../_support/locale-tables';
import { I18nProvider, translateFor } from '../../../i18n/context';
import { setToastPresenter } from '../../../platform/channels/toast-bus';
import { useEditorStore } from '../../../state/store';
import { holdEditInFlight } from '../../../state/session/edits-in-flight';
import { installEditorSession } from '../../../editor/session/install';
import { __setRestoreOffer, acceptRestoreOffer, onSessionRestored, openStoredMap, restoreOffer } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { __resetMapsShown } from '../../../editor/opening/map-library';
import { cancelRepair, repairByHand } from '../../../editor/opening/landmark-repair';
import { stopPlanetEditing } from '../../../editor/planet/planet-editing';
import { host } from '../../../editor/host/host';
import { autosave } from '../../../editor/live/autosave';
import { runCommand } from '../../../editor/commands/run';
import { LANDING_WAIT_MS } from '../../../editor/live/leave-map';
import { paintTerrainCommand } from '../../../core/model/command-build';
import { CommandType, TerrainType, type GridState, type MacroCoord } from '../../../core/model/types';
import { CellZone } from '../../../core/game/zones';
import { readStoredSave } from '../../../io/storage/stored-save';
import { listPlanets } from '../../../io/storage/planet-library';
import { AUTOSAVE_DEBOUNCE_MS } from '../../../io/storage/facts';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps, liveTabMap } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { createMapLibrary, type MapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { createTabMap, type TabMap } from '../../../io/storage/maps/tab-map';
import { PREFS } from '../../../platform/storage/prefs';
import { MapHold } from '../../../ui/chrome/guards/MapHold';
import { houseInGems } from './_files';

vi.mock('../../../pipelines/moderation/text/run/reviewer', async (original) => ({
  ...(await original<typeof import('../../../pipelines/moderation/text/run/reviewer')>()),
  reviewText: vi.fn(async () => ({ allowed: true })),
}));

const en = translations.en;
const store = () => useEditorStore.getState();
const tab = () => liveTabMap().state();
let backend: MapBackend;
let world: TabWorld;
let other: TabMap;
/** The other tab's own reading of the stored maps. */
let others: MapLibrary;
let stop = (): void => {};
/** Whether the browser refuses every write of a map now, for want of room. */
let full = false;

/** Loads the editor in `page` as a page load does: the start stands the saved map on offer, and
 *  the visitor resumes it unless `resume` says the offer is left standing. */
async function load(page: WorldTab, resume = true, ports = page.ports): Promise<void> {
  __setLiveMaps(createMapLibrary(backend), ports);
  __resetMapsShown();
  newMap(editorPort, 'hexia');
  stop = installEditorSession({ frameFlashMs: 0 });
  await act(async () => { await openTabMap(); });
  if (resume) await act(async () => { await acceptRestoreOffer(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}

async function keep(state: GridState): Promise<string> {
  return (await createMapLibrary(backend).create(storedSave(state), mapFacts(state))).id;
}

function paint(x: number, y = 30): void {
  act(() => { expect(store().commandExecutor!.execute(paintTerrainCommand([{ x, y }], TerrainType.Mountain, 1)).success).toBe(true); });
}

/** Ground drawn on the planet canvas, enough for the planet to be saved. */
function drawIsland(): void {
  const cells: MacroCoord[] = [];
  for (let y = 100; y < 140; y++) for (let x = 100; x < 150; x++) cells.push({ x, y });
  const ground = { type: CommandType.PaintTerrain, cells, terrainType: TerrainType.Mountain, elevation: 0, ground: CellZone.Grass } as const;
  act(() => { store().commandExecutor!.execute(ground); });
}

const storedTitle = async (id: string): Promise<string | undefined> => readStoredSave((await backend.save(id))!)?.state.notes?.title;

/** The other tab takes map `id`, as a tab that opens it from Maps does. */
async function taken(id: string): Promise<void> {
  await act(async () => {
    expect(await takeMap(other, id)).toBe('bound');
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(tab()).toEqual({ id, status: 'paused' });
}

/** The other tab, which has map `id` open, stores `title` as its content, as its own edit and autosave do. */
async function savedElsewhere(id: string, title: string): Promise<void> {
  const state = workingMap(title);
  await act(async () => {
    await others.read(id);
    expect(await other.write(storedSave(state), mapFacts(state))).toBe('stored');
  });
}

/** Another tab's page: its own reading of the stored maps and its binding. */
function otherTab(): TabMap {
  others = createMapLibrary(backend);
  return createTabMap(others, world.open().ports);
}

/** Presses Edit here in the notice and lets the take-over run. */
async function editHere(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: en['maps.paused_resume'] }));
    await vi.advanceTimersByTimeAsync(2000);
  });
}

async function settle(): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS); });
  await act(async () => { await autosave.settled(); });
}

beforeEach(async () => {
  localStorage.clear();
  localStorage.setItem(PREFS.newMapStart.key, 'original');
  vi.useFakeTimers();
  publishChosenSurfaces(false);
  full = false;
  backend = memoryMapBackend(() => (full ? 'full' : null));
  world = tabWorld();
});
afterEach(() => {
  cleanup();
  other?.dispose();
  // A session a failed case left on would hold the next case's map.
  cancelRepair();
  stopPlanetEditing({ discard: true });
  host.camera.takeQueued();
  stop();
  stop = () => {};
  autosave.clear();
  __setRestoreOffer(null);
  __setLiveMaps();
  __resetMapsShown();
  for (const id of ['maps', 'settings', 'landmarkRepair', 'newProject'] as const) store().setModal(id, false);
  vi.useRealTimers();
  localStorage.clear();
});

describe('a frozen tab whose browser data cannot be read', () => {
  let unreadable = false;
  beforeEach(async () => {
    unreadable = false;
    await keep(workingMap('Harbour'));
    const page = world.open();
    await load(page, true, {
      ...page.ports,
      deepJournal: {
        set: () => Promise.resolve(true),
        remove: () => Promise.resolve(true),
        all: () => (unreadable ? Promise.reject(new Error('the database cannot be read')) : Promise.resolve([])),
      },
    });
    other = otherTab();
    render(<MapHold />, { wrapper: I18nProvider });
    act(() => { store().finishTour(); });
  });

  it('[FILE-51] says by Edit it here again that the data saved in the browser could not be read, and stays frozen', async () => {
    const id = tab().id!;
    await taken(id);
    unreadable = true;
    const said: string[] = [];
    const unsay = setToastPresenter((text) => { said.push(text); });
    try {
      await editHere();
      expect(said).toEqual([translateFor('en', 'maps.resume_unread')]);
      expect(tab()).toEqual({ id, status: 'paused' });
    } finally {
      unsay();
    }
  });

  it('[FILE-51] says by Export first that the data saved in the browser could not be read, and exports nothing', async () => {
    const id = tab().id!;
    await taken(id);
    unreadable = true;
    const said: string[] = [];
    const unsay = setToastPresenter((text) => { said.push(text); });
    try {
      await act(async () => {
        const pressed = runCommand('maps.resume', { from: 'export_first' });
        await vi.advanceTimersByTimeAsync(2000);
        expect((await pressed).ok).toBe(false);
      });
      expect(said).toEqual([translateFor('en', 'maps.export_first_unread')]);
      expect(tab()).toEqual({ id, status: 'paused' });
      expect(store().modals.share).toBeFalsy();
    } finally {
      unsay();
    }
  });
});

describe('a tab frozen in the planet editor', () => {
  beforeEach(async () => {
    await keep(workingMap('Harbour'));
    await load(world.open());
    other = otherTab();
    render(<MapHold />, { wrapper: I18nProvider });
    act(() => { store().finishTour(); });
    expect((await runCommand('planet.edit')).ok).toBe(true);
    drawIsland();
  });

  it('[FILE-52] is taken from, keeps the planet as drawn, and runs neither of the session\'s endings while frozen', async () => {
    const id = tab().id!;
    const canvas = store().gridState;
    const drawn = store().commandExecutor!.historyDepth();
    await taken(id);
    expect(store().planetSession).not.toBeNull();
    expect(store().gridState).toBe(canvas);
    expect((await runCommand('planet.leave', { discard: true })).ok).toBe(false);
    expect((await runCommand('planet.finish', { name: 'Drawn while frozen' })).ok).toBe(false);
    expect(store().gridState).toBe(canvas);
    expect(store().commandExecutor!.historyDepth()).toBe(drawn);
    expect(listPlanets()).toEqual([]);
  });

  it('[FILE-52] takes the map back with Edit here and leaves the planet editor to the map it had', async () => {
    const id = tab().id!;
    const canvas = store().gridState;
    await taken(id);
    await editHere();
    expect(tab()).toEqual({ id, status: 'own' });
    expect(other.state().status).toBe('paused');
    expect(store().planetSession, 'the planet is still being drawn').not.toBeNull();
    expect(store().gridState).toBe(canvas);
    await act(async () => { expect((await runCommand('planet.leave', { discard: true })).ok).toBe(true); });
    expect(store().planetSession).toBeNull();
    expect(store().gridState?.notes?.title).toBe('Harbour');
    paint(31);
    await settle();
    expect(readStoredSave((await backend.save(id))!)!.state.cells[30]![31]!.terrain?.type).toBe(TerrainType.Mountain);
  });

  it('[FILE-52] takes the map back with Edit here and finishes the planet, which is saved', async () => {
    const id = tab().id!;
    await taken(id);
    await editHere();
    expect(tab()).toEqual({ id, status: 'own' });
    await act(async () => { expect((await runCommand('planet.finish', { name: 'Kept through the freeze' })).ok).toBe(true); });
    expect(store().planetSession).toBeNull();
    expect(listPlanets().map((entry) => entry.name)).toEqual(['Kept through the freeze']);
    expect(store().gridState?.notes?.title).toBe('Harbour');
  });

  it('[FILE-52] keeps the planet being drawn over the map as another tab saved it meanwhile, and writes nothing over that save', async () => {
    const id = tab().id!;
    const canvas = store().gridState;
    await taken(id);
    await savedElsewhere(id, 'Changed elsewhere');
    await editHere();
    expect(tab()).toEqual({ id, status: 'own' });
    expect(store().planetSession).not.toBeNull();
    expect(store().gridState, 'the canvas is the one that was drawn on').toBe(canvas);
    await act(async () => { expect((await runCommand('planet.finish', { name: 'Drawn across a take-over' })).ok).toBe(true); });
    expect(listPlanets().map((entry) => entry.name)).toEqual(['Drawn across a take-over']);
    expect(store().gridState?.notes?.title, 'the map behind the planet is the stored one').toBe('Changed elsewhere');
    await settle();
    expect(await storedTitle(id)).toBe('Changed elsewhere');
  });

  it('[FILE-52] keeps the planet and the map behind it as a map of its own once the stored map was deleted elsewhere', async () => {
    const id = tab().id!;
    await taken(id);
    other.release();
    await act(async () => { await others.remove(id); });
    await editHere();
    expect(tab().status).toBe('none');
    expect(store().planetSession).not.toBeNull();
    await act(async () => { expect((await runCommand('planet.leave', { discard: true })).ok).toBe(true); });
    expect(store().gridState?.notes?.title).toBe('Harbour');
    paint(31);
    await settle();
    expect(tab().status).toBe('own');
    expect(tab().id).not.toBe(id);
    expect(await backend.save(id), 'the deleted map stays deleted').toBeNull();
  });
});

describe('a tab frozen in a hand repair', () => {
  let first = '';
  let second = '';
  let restore = (): void => {};

  beforeEach(async () => {
    first = await keep(workingMap('Harbour'));
    await load(world.open());
    expect(tab()).toEqual({ id: first, status: 'own' });
    const { w, grow } = houseInGems();
    w.state.notes = { title: 'Gem house' };
    second = await keep(w.state);
    restore = grow();
    await act(async () => { expect(await openStoredMap(second)).toBe('asked'); });
    act(() => { expect(repairByHand()).toBe(true); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(tab()).toEqual({ id: second, status: 'own' });
    other = otherTab();
    render(<MapHold />, { wrapper: I18nProvider });
  });
  afterEach(() => restore());

  it('[FILE-52] is taken from and runs neither of the repair\'s endings while frozen', async () => {
    const under = store().gridState;
    await taken(second);
    expect(store().repairSession?.phase).toBe('hand');
    expect((await runCommand('repair.cancel')).ok).toBe(false);
    expect((await runCommand('repair.rest')).ok).toBe(false);
    expect((await runCommand('repair.finish')).ok).toBe(false);
    expect(store().gridState).toBe(under);
    expect(store().repairSession?.phase).toBe('hand');
  });

  it('[FILE-52] takes the map back with Edit here and cancels the repair, back on the map it had', async () => {
    const record = await backend.save(second);
    await taken(second);
    await editHere();
    expect(tab()).toEqual({ id: second, status: 'own' });
    expect(store().repairSession?.phase, 'the repair goes on').toBe('hand');
    await act(async () => {
      expect((await runCommand('repair.cancel')).ok).toBe(true);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(store().repairSession).toBeNull();
    expect(store().gridState?.notes?.title).toBe('Harbour');
    expect(tab()).toEqual({ id: first, status: 'own' });
    await settle();
    expect(await backend.save(second), 'the map under repair stays stored as it was').toBe(record);
  });

  it('[FILE-52] takes the map back with Edit here and finishes the repair, which is saved', async () => {
    await taken(second);
    await editHere();
    await act(async () => { expect((await runCommand('repair.rest')).ok).toBe(true); });
    await act(async () => { expect((await runCommand('repair.finish')).ok).toBe(true); });
    expect(store().repairSession).toBeNull();
    expect(tab()).toEqual({ id: second, status: 'own' });
    const shown = store().gridState!.objects.size;
    await settle();
    expect(readStoredSave((await backend.save(second))!)!.state.objects.size).toBe(shown);
  });

  it('[FILE-52] ends the repair and opens the map as another tab saved it meanwhile', async () => {
    await taken(second);
    await savedElsewhere(second, 'Repaired elsewhere');
    await editHere();
    expect(tab()).toEqual({ id: second, status: 'own' });
    expect(store().repairSession).toBeNull();
    expect(store().gridState?.notes?.title).toBe('Repaired elsewhere');
    await settle();
    expect(await storedTitle(second)).toBe('Repaired elsewhere');
    expect(await storedTitle(first), 'the map the tab had before the repair stays stored').toBe('Harbour');
  });
});

describe('a tab frozen while it edits', () => {
  beforeEach(async () => {
    await keep(workingMap('Harbour'));
    await load(world.open());
    other = otherTab();
    render(<MapHold />, { wrapper: I18nProvider });
  });

  it('[FILE-52] goes on where it stood once it has the map back: the map, its undo steps, the selection and an open window', async () => {
    const id = tab().id!;
    paint(31);
    await settle();
    const map = store().gridState;
    const steps = store().commandExecutor!.historyDepth();
    const record = await backend.save(id);
    await act(async () => { await runCommand('window.open', { window: 'settings' }); });
    await taken(id);
    expect(store().modals.settings, 'the window stays as it stood').toBe(true);
    expect((await runCommand('window.open', { window: 'help' })).ok, 'no window but those that open a map opens there').toBe(false);
    expect((await runCommand('window.open', { window: 'newProject' })).ok).toBe(true);
    act(() => { store().setModal('newProject', false); });
    let reread = 0;
    const off = onSessionRestored(() => { reread++; });
    await editHere();
    off();
    expect(tab()).toEqual({ id, status: 'own' });
    expect(store().gridState).toBe(map);
    expect(store().commandExecutor!.historyDepth()).toBe(steps);
    expect(store().modals.settings).toBe(true);
    expect(reread, 'what is kept with the map is read again').toBe(1);
    await settle();
    expect(await backend.save(id), 'a map taken back unchanged is not written again').toBe(record);
    act(() => { expect(store().commandExecutor!.undo()).toBe(true); });
  });

  it('[FILE-52] takes no input on anything the page showed as the map was taken, and takes it again with the map back', async () => {
    const id = tab().id!;
    cleanup();
    render(<><button type="button">A control of the frame</button><MapHold /></>, { wrapper: I18nProvider });
    const control = screen.getByText('A control of the frame');
    // A window that stood open, on the body as the app's windows are.
    const open = document.body.appendChild(document.createElement('div'));
    try {
      await taken(id);
      expect(control.closest('[inert]')).not.toBeNull();
      expect(open.closest('[inert]')).not.toBeNull();
      expect(screen.getByRole('button', { name: en['maps.paused_resume'] }).closest('[inert]'), 'the notice answers').toBeNull();
      // What the frozen tab opens afterwards, as the Maps window, takes input.
      const later = document.body.appendChild(document.createElement('div'));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(later.closest('[inert]')).toBeNull();
      later.remove();
      await editHere();
      expect(control.closest('[inert]')).toBeNull();
      expect(open.closest('[inert]')).toBeNull();
    } finally {
      open.remove();
    }
  });

  it('[FILE-52] opens the map as another tab saved it meanwhile', async () => {
    const id = tab().id!;
    await taken(id);
    await savedElsewhere(id, 'Changed elsewhere');
    await editHere();
    expect(tab()).toEqual({ id, status: 'own' });
    expect(store().gridState?.notes?.title).toBe('Changed elsewhere');
    await settle();
    expect(await storedTitle(id)).toBe('Changed elsewhere');
  });

  it('[FILE-52] takes the map back from a third tab that took it meanwhile', async () => {
    const id = tab().id!;
    await taken(id);
    const third = createTabMap(createMapLibrary(backend), world.open().ports);
    try {
      await act(async () => {
        expect(await takeMap(third, id)).toBe('bound');
        await vi.advanceTimersByTimeAsync(0);
      });
      await editHere();
      expect(tab()).toEqual({ id, status: 'own' });
      expect(third.state().status).toBe('paused');
    } finally {
      third.dispose();
    }
  });

  it('[FILE-52] keeps what it shows as a map of its own once the stored map was deleted elsewhere', async () => {
    const id = tab().id!;
    const map = store().gridState;
    await taken(id);
    other.release();
    await act(async () => { await others.remove(id); });
    await editHere();
    expect(store().gridState).toBe(map);
    await settle();
    expect(tab().status).toBe('own');
    expect(tab().id).not.toBe(id);
    expect(await storedTitle(tab().id!)).toBe('Harbour');
    expect(await backend.save(id)).toBeNull();
  });

  it('[FILE-51] opens a copy of the save the other tab left as its page hid as a map of its own while the browser refuses to store it, stores it as a new map once it can, and the stored map takes it in as well then', async () => {
    const id = tab().id!;
    await taken(id);
    // The other tab edits and hides, the browser has no room for its save, and its page is gone: the save is in the journal alone.
    full = true;
    const edited = workingMap('Edited elsewhere');
    await act(async () => {
      await others.read(id);
      void other.write(storedSave(edited), mapFacts(edited), { immediate: true, worthy: true });
      await vi.advanceTimersByTimeAsync(0);
    });
    other.dispose();
    const said: string[] = [];
    const unsay = setToastPresenter((text) => { said.push(text); });
    try {
      await editHere();
      // The autosave's own notice follows, as its save of the new map finds no room either.
      expect(said[0]).toBe(translateFor('en', 'maps.opened_apart_full'));
      expect(store().gridState?.notes?.title, 'the newest content on screen').toBe('Edited elsewhere');
      expect(tab().status).toBe('own');
      expect(tab().id).not.toBe(id);
      expect(await storedTitle(id), 'the stored map keeps what it held').toBe('Harbour');
      full = false;
      // Its next save, at the next edit as for any map, makes its record.
      paint(32);
      await settle();
      expect(await storedTitle(tab().id!), 'the separate map is stored once the browser can').toBe('Edited elsewhere');
      expect(await storedTitle(id)).toBe('Harbour');
      // The journal still holds that save for the stored map, which the next start takes in.
      expect(world.journal().filter(([key]) => !key.endsWith('~copy')).map(([key]) => key.split('@')[0])).toEqual([id]);
      await act(async () => { await createTabMap(createMapLibrary(backend), world.open().ports).start(); });
      expect(await storedTitle(id)).toBe('Edited elsewhere');
      expect(world.journal()).toEqual([]);
    } finally {
      unsay();
    }
  });

  it('[FILE-52] leaves the map with the living tab that has it where the browser refuses to store what that tab saved as it let go, opening nothing apart', async () => {
    const id = tab().id!;
    await taken(id);
    // The other tab, open and living, saves as its page hides; the browser has no room for the save, which waits in the journal.
    full = true;
    const edited = workingMap('Edited elsewhere');
    await act(async () => {
      await others.read(id);
      void other.write(storedSave(edited), mapFacts(edited), { immediate: true, worthy: true });
      await vi.advanceTimersByTimeAsync(0);
    });
    // A browser delivers a word between tabs as a task of its own, after the asking tab's own steps.
    world.deliverAsTasks(true);
    // As the editor of a frozen tab does, it takes its map back once told it was not taken.
    let tookBack: boolean | null = null;
    const unhear = other.onReturned(() => { void other.takeBack(id).then((ok) => { tookBack = ok; }); });
    const said: string[] = [];
    const unsay = setToastPresenter((text) => { said.push(text); });
    try {
      await editHere();
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(said).toEqual([translateFor('en', 'maps.resume_unstored')]);
      expect(tab(), 'this tab stays frozen').toEqual({ id, status: 'paused' });
      expect(tookBack, 'the other tab has its map back').toBe(true);
      expect(other.state()).toEqual({ id, status: 'own' });
    } finally {
      unsay();
      unhear();
    }
  });

  it('[FILE-51] names Export first, not Edit here, where Export first cannot take the map back while the tab holds work the browser refused to store', async () => {
    const id = tab().id!;
    full = true;
    paint(31);
    await settle();
    await taken(id);
    const edited = workingMap('Edited elsewhere');
    await act(async () => {
      await others.read(id);
      void other.write(storedSave(edited), mapFacts(edited), { immediate: true, worthy: true });
      await vi.advanceTimersByTimeAsync(0);
    });
    other.dispose();
    const said: string[] = [];
    const unsay = setToastPresenter((text) => { said.push(text); });
    try {
      await act(async () => {
        const pressed = runCommand('maps.resume', { from: 'export_first' });
        await vi.advanceTimersByTimeAsync(2000);
        expect((await pressed).ok).toBe(false);
      });
      expect(said).toEqual([translateFor('en', 'maps.export_first_unstored')]);
      expect(tab()).toEqual({ id, status: 'paused' });
    } finally {
      unsay();
    }
  });

  it('[FILE-52] goes on with its map where the tab that asked for it could not take it, the browser having no room for the save this tab made as it let go', async () => {
    const id = tab().id!;
    paint(31);
    full = true;
    const map = store().gridState;
    // The other tab asks for the map: this tab saves what it owes, which the browser refuses, and lets go.
    await act(async () => {
      await other.takeToOpen(id);
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(other.opening()).toBeNull();
    expect(tab()).toEqual({ id, status: 'own' });
    expect(store().gridState).toBe(map);
    expect(screen.queryByRole('button', { name: en['maps.paused_resume'] })).toBeNull();
    full = false;
    paint(32);
    await settle();
    const stored = readStoredSave((await backend.save(id))!)!.state.cells[30]!;
    expect([stored[31]!.terrain?.type, stored[32]!.terrain?.type]).toEqual([TerrainType.Mountain, TerrainType.Mountain]);
  });

  it('[FILE-52] keeps work the browser refused to store as a map of its own, where another tab saved the map meanwhile', async () => {
    const id = tab().id!;
    full = true;
    paint(31);
    await settle();
    expect(autosave.fault()).toBe('full');
    const map = store().gridState;
    await taken(id);
    full = false;
    await savedElsewhere(id, 'Changed elsewhere');
    await editHere();
    expect(store().gridState, 'the map with the work no record holds stays on screen').toBe(map);
    expect(store().gridState!.cells[30]![31]!.terrain?.type).toBe(TerrainType.Mountain);
    await settle();
    expect(tab().status).toBe('own');
    expect(tab().id).not.toBe(id);
    expect(readStoredSave((await backend.save(tab().id!))!)!.state.cells[30]![31]!.terrain?.type).toBe(TerrainType.Mountain);
    expect(await storedTitle(id), 'what the other tab stored is not written over').toBe('Changed elsewhere');
  });

  it('[FILE-52] ends what the page\'s input holds as losing the focus ends it, before the save it owes', async () => {
    const id = tab().id!;
    const heard: string[] = [];
    const onBlur = (): void => { heard.push(tab().status); };
    window.addEventListener('blur', onBlur);
    try {
      await taken(id);
    } finally {
      window.removeEventListener('blur', onBlur);
    }
    expect(heard[0], 'while the tab still has its map').toBe('own');
  });

  it('[FILE-52] lets a build that is landing finish before the save it owes, and stops one that outlasts the wait', async () => {
    const id = tab().id!;
    let cancelled = 0;
    const done = holdEditInFlight(() => { cancelled++; }, 'build');
    const taking = takeMap(other, id);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(tab().status, 'the tab waits for the landing').toBe('own');
    paint(33);
    done();
    await act(async () => { await vi.advanceTimersByTimeAsync(100); await taking; });
    expect(tab().status).toBe('paused');
    expect(cancelled).toBe(0);
    expect(readStoredSave((await backend.save(id))!)!.state.cells[30]![33]!.terrain?.type, 'what landed is saved').toBe(TerrainType.Mountain);

    await editHere();
    const endless = holdEditInFlight(() => { cancelled++; endless(); }, 'build');
    const again = takeMap(other, id);
    await act(async () => { await vi.advanceTimersByTimeAsync(LANDING_WAIT_MS + 100); await again; });
    expect(cancelled).toBe(1);
    expect(tab().status).toBe('paused');
  });

  it('[FILE-52] answers the repair a map opened from the frozen tab asks, and cancels it', async () => {
    const id = tab().id!;
    const { w, grow } = houseInGems();
    w.state.notes = { title: 'Gem house' };
    const gems = await keep(w.state);
    const restore = grow();
    try {
      await taken(id);
      await act(async () => { expect((await runCommand('maps.open', { map: gems })).ok).toBe(true); });
      expect(store().repairSession?.phase).toBe('choose');
      await act(async () => { expect((await runCommand('repair.cancel')).ok).toBe(true); });
      expect(store().repairSession).toBeNull();
      expect(tab()).toEqual({ id, status: 'paused' });
      await act(async () => { expect((await runCommand('maps.open', { map: gems })).ok).toBe(true); });
      await act(async () => {
        expect((await runCommand('repair.apply', { how: 'automatic' })).ok).toBe(true);
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(tab()).toEqual({ id: gems, status: 'own' });
      expect(store().gridState?.notes?.title).toBe('Gem house');
    } finally {
      restore();
    }
  });
});

describe('a frozen tab and the offer of a saved map', () => {
  it('[FILE-52] asks nothing of a tab that only shows the offer, which is withdrawn and leaves the tab unfrozen', async () => {
    const id = await keep(workingMap('Harbour'));
    await load(world.open(), false);
    other = otherTab();
    render(<MapHold />, { wrapper: I18nProvider });
    expect(restoreOffer()).not.toBeNull();
    expect(tab()).toEqual({ id: null, status: 'none' });
    await act(async () => {
      expect(await takeMap(other, id)).toBe('bound');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(restoreOffer(), 'the offer is withdrawn').toBeNull();
    expect(tab()).toEqual({ id: null, status: 'none' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('[FILE-52] gives a map still being resumed from the offer to the tab that asks for it, and freezes the tab that resumed it with a way back', async () => {
    const id = await keep(workingMap('Harbour'));
    await load(world.open(), false);
    other = otherTab();
    render(<MapHold />, { wrapper: I18nProvider });
    // The resume holds the map only to open it as the other tab asks for it.
    const resuming = acceptRestoreOffer();
    const taking = takeMap(other, id);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
      expect(await resuming).toBe(true);
      expect(await taking).toBe('bound');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(store().gridState?.notes?.title, 'the resumed map is on screen').toBe('Harbour');
    expect(tab(), 'and its tab stands frozen').toEqual({ id, status: 'paused' });
    expect(other.state()).toEqual({ id, status: 'own' });
    expect(restoreOffer()).toBeNull();
    await savedElsewhere(id, 'Changed elsewhere');
    await editHere();
    expect(tab()).toEqual({ id, status: 'own' });
    expect(other.state().status).toBe('paused');
    expect(store().gridState?.notes?.title).toBe('Changed elsewhere');
    await settle();
    expect(await storedTitle(id), 'nothing the resuming tab showed is stored over the other tab\'s save').toBe('Changed elsewhere');
  });

  describe('where the offered map asks for a repair', () => {
    let gems = '';
    let restore = (): void => {};

    beforeEach(async () => {
      const { w, grow } = houseInGems();
      w.state.notes = { title: 'Gem house' };
      gems = await keep(w.state);
      restore = grow();
      await load(world.open());
      expect(store().repairSession?.phase, 'the resume stops at the repair\'s question').toBe('choose');
      other = otherTab();
      render(<MapHold />, { wrapper: I18nProvider });
    });
    afterEach(() => restore());

    it('[FILE-52] opens the map a tab took while the question stood once it is answered, frozen, and stores the repair with Edit here', async () => {
      // The other tab finds the map held only for the question, is given no answer and takes it.
      const taking = takeMap(other, gems);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
        expect(await taking).toBe('bound');
      });
      const record = await backend.save(gems);
      await act(async () => {
        expect((await runCommand('repair.apply', { how: 'automatic' })).ok).toBe(true);
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(tab()).toEqual({ id: gems, status: 'paused' });
      const repaired = store().gridState!.objects.size;
      await settle();
      expect(await backend.save(gems), 'a frozen tab stores nothing').toBe(record);
      await editHere();
      expect(tab()).toEqual({ id: gems, status: 'own' });
      await settle();
      expect(readStoredSave((await backend.save(gems))!)!.state.objects.size, 'the repair is stored once the tab has the map').toBe(repaired);
      expect(restoreOffer()).toBeNull();
    });

    it('[FILE-52] stands no offer of the map again once a frozen tab took it back as another tab saved it', async () => {
      act(() => { expect(repairByHand()).toBe(true); });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(tab()).toEqual({ id: gems, status: 'own' });
      await taken(gems);
      await savedElsewhere(gems, 'Repaired elsewhere');
      await editHere();
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(tab()).toEqual({ id: gems, status: 'own' });
      expect(store().repairSession).toBeNull();
      expect(store().gridState?.notes?.title).toBe('Repaired elsewhere');
      expect(restoreOffer(), 'the map is the tab\'s own, not one on offer').toBeNull();
    });

    it('[FILE-17] offers the map again where the hand repair is cancelled after the tab took the map back unchanged', async () => {
      act(() => { expect(repairByHand()).toBe(true); });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      const record = await backend.save(gems);
      await taken(gems);
      await editHere();
      expect(tab()).toEqual({ id: gems, status: 'own' });
      expect(store().repairSession?.phase).toBe('hand');
      await act(async () => {
        expect((await runCommand('repair.cancel')).ok).toBe(true);
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(store().repairSession).toBeNull();
      expect(restoreOffer(), 'the saved map waits for an answer again').not.toBeNull();
      expect(tab().status).toBe('none');
      expect(await backend.save(gems)).toBe(record);
    });
  });
});
