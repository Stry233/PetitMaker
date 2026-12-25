import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAutosave, type Autosave, type AutosaveFault } from '../../../io/storage/autosave';
import { AUTOSAVE_DEBOUNCE_MS, AUTOSAVE_STARVED_QUIET_MS } from '../../../io/storage/facts';
import { createMapLibrary, type MapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend, type MapWrite } from '../../../io/storage/maps/map-backend';
import { createTabMap, type TabMap } from '../../../io/storage/maps/tab-map';
import { readStoredSave } from '../../../io/storage/stored-save';
import { DEFAULT_MAP } from '../../../config/maps';
import { createGridState } from '../../../core/model/planet/template';
import type { CommandExecutor } from '../../../core/commands/command-executor';
import type { GridState } from '../../../core/model/types';
import { withUndoSteps, workingMap } from '../../_support/stored-maps';
import { takeMap, tabWorld, type TabWorld } from '../../_support/tab-world';

interface Page { autosave: Autosave; tab: TabMap; maps: MapLibrary; executor: { current: CommandExecutor | null } }

let backend: MapBackend;
let world: TabWorld;
let fault: Exclude<MapWrite, 'stored'> | null = null;

/** A tab of the app with an autosave that stores through the tab's binding. */
function openPage(): Page {
  const maps = createMapLibrary(backend);
  const tab = createTabMap(maps, world.open().ports);
  const executor: Page['executor'] = { current: null };
  const autosave = createAutosave({
    camera: () => undefined,
    history: () => executor.current?.getUndoEntries(),
    sink: { write: (save, facts, how) => tab.write(save, facts, how), starved: () => tab.starved() },
  });
  return { autosave, tab, maps, executor };
}

/** Lets the debounce pass and every save it handed over end. */
async function saved(page: Page): Promise<void> {
  await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS);
  await page.autosave.settled();
}

const titles = async (maps: MapLibrary): Promise<string[]> => (await maps.list()).map((entry) => entry.title);
const storedTitle = async (id: string): Promise<string | undefined> => readStoredSave((await backend.save(id))!)?.state.notes?.title;

beforeEach(() => {
  fault = null;
  backend = memoryMapBackend(() => fault);
  world = tabWorld();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('the autosave of a tab whose maps are records', () => {
  it('stores an edit in a record of the tab\'s own once the debounce has passed', async () => {
    const page = openPage();
    page.autosave.schedule(workingMap('First edit'));
    expect(await page.maps.list()).toEqual([]);
    await saved(page);
    expect(await titles(page.maps)).toEqual(['First edit']);
    expect(page.tab.state()).toEqual({ id: (await page.maps.list())[0]!.id, status: 'own' });
  });

  it('waits no two seconds where the journal has no room: the save is stored once the changes pause, with no journal entry', async () => {
    const page = openPage();
    page.autosave.schedule(workingMap('First'));
    await saved(page);
    world.fill(true);
    page.autosave.schedule(workingMap('Second'));
    // A burst of changes is one save: each change puts the pause off.
    await vi.advanceTimersByTimeAsync(AUTOSAVE_STARVED_QUIET_MS - 10);
    page.autosave.schedule(workingMap('Third'));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_STARVED_QUIET_MS - 10);
    expect(await titles(page.maps)).toEqual(['First']);
    await vi.advanceTimersByTimeAsync(10);
    await page.autosave.settled();
    expect(await titles(page.maps)).toEqual(['Third']);
    expect(world.journal()).toEqual([]);
    expect((await page.maps.list())[0]!.seq).toBe(2);
  });

  it('waits the two seconds again once the journal has room', async () => {
    const page = openPage();
    page.autosave.schedule(workingMap('First'));
    await saved(page);
    world.fill(true);
    page.autosave.schedule(workingMap('Second'));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_STARVED_QUIET_MS);
    await page.autosave.settled();
    world.fill(false);
    page.autosave.schedule(workingMap('Third'));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_STARVED_QUIET_MS * 4);
    await page.autosave.settled();
    expect(await titles(page.maps)).toEqual(['Second']);
    await saved(page);
    expect(await titles(page.maps)).toEqual(['Third']);
  });

  it('stores what is owed at once at a flush, as when the page is hidden', async () => {
    const page = openPage();
    page.autosave.schedule(workingMap('Hidden before the debounce'));
    page.autosave.flush();
    await page.autosave.settled();
    expect(await titles(page.maps)).toEqual(['Hidden before the debounce']);
  });

  it('keeps writing the same record as the map changes, with its undo steps', async () => {
    const page = openPage();
    const state = workingMap('Version one');
    page.autosave.schedule(state);
    await saved(page);
    const { id } = page.tab.state();
    page.executor.current = withUndoSteps(state, 3);
    state.notes = { title: 'Version two' };
    page.autosave.schedule(state);
    await saved(page);
    expect(await titles(page.maps)).toEqual(['Version two']);
    expect(page.tab.state().id).toBe(id);
    expect(readStoredSave((await backend.save(id!))!)?.history).toHaveLength(3);
  });

  it('never makes a record of the empty map a start opens', async () => {
    const page = openPage();
    const empty = createGridState(DEFAULT_MAP);
    page.autosave.schedule(empty, 'initialize');
    await saved(page);
    page.autosave.schedule(empty);
    await saved(page);
    page.autosave.flush();
    await page.autosave.settled();
    expect(await page.maps.list()).toEqual([]);
    expect(page.tab.state()).toEqual({ id: null, status: 'none' });
    expect(page.autosave.fault()).toBeNull();
  });

  it('keeps a map the player emptied in its record, with the steps that undo it', async () => {
    const page = openPage();
    const state = workingMap('Emptied later');
    page.autosave.schedule(state);
    await saved(page);
    const emptied: GridState = { ...createGridState(DEFAULT_MAP), notes: { title: 'Emptied later' } };
    page.executor.current = withUndoSteps(workingMap(), 2);
    page.autosave.schedule(emptied);
    await saved(page);
    const read = readStoredSave((await backend.save(page.tab.state().id!))!);
    expect(read?.history).toHaveLength(2);
    expect(await page.maps.list()).toHaveLength(1);
  });

  it.each<[Exclude<MapWrite, 'stored'>, AutosaveFault]>([['full', 'full'], ['refused', 'refused'], ['unavailable', 'unavailable']])(
    'says %s when storage refuses a save that way, keeps the earlier save whole and stores the next one', async (how, said) => {
      const page = openPage();
      const state = workingMap('Stored before the fault');
      page.autosave.schedule(state);
      await saved(page);
      const { id } = page.tab.state();
      const faults: (AutosaveFault | null)[] = [];
      page.autosave.onFault((next) => faults.push(next));

      fault = how;
      state.notes = { title: 'Edited while storage refused' };
      page.autosave.schedule(state);
      await saved(page);
      expect(page.autosave.fault()).toBe(said);
      expect(await storedTitle(id!)).toBe('Stored before the fault');
      expect(await page.maps.list()).toHaveLength(1);

      fault = null;
      state.notes = { title: 'Edited once storage took writes again' };
      page.autosave.schedule(state);
      await saved(page);
      expect(page.autosave.fault()).toBeNull();
      expect(await storedTitle(id!)).toBe('Edited once storage took writes again');
      expect(faults).toEqual([said, null]);
    });

  it('says so when the first save of a new map is refused, and stores the map once storage takes it', async () => {
    const page = openPage();
    fault = 'full';
    const state = workingMap('Never stored yet');
    page.autosave.schedule(state);
    await saved(page);
    expect(page.autosave.fault()).toBe('full');
    expect(await page.maps.list()).toEqual([]);
    fault = null;
    page.autosave.schedule(state);
    await saved(page);
    expect(page.autosave.fault()).toBeNull();
    expect(await titles(page.maps)).toEqual(['Never stored yet']);
  });

  it('writes nothing, and raises no fault, in a tab whose map another tab took over', async () => {
    const first = openPage();
    const state = workingMap('Taken over');
    first.autosave.schedule(state);
    await saved(first);
    const { id } = first.tab.state();
    const second = openPage();
    await takeMap(second.tab, id!);
    expect(first.tab.state().status).toBe('paused');

    state.notes = { title: 'Edited in the paused tab' };
    first.autosave.schedule(state);
    await saved(first);
    first.autosave.flush();
    await first.autosave.settled();
    expect(await storedTitle(id!)).toBe('Taken over');
    expect(first.autosave.fault()).toBeNull();
    expect(await second.maps.list()).toHaveLength(1);
  });

  it('saves what a tab owes before its map goes to another tab', async () => {
    const first = openPage();
    const state = workingMap('Before the take-over');
    first.autosave.schedule(state);
    await saved(first);
    const { id } = first.tab.state();
    first.tab.onLetGo(async () => { first.autosave.flush(); await first.autosave.settled(); });
    state.notes = { title: 'Owed as the map was taken' };
    first.autosave.schedule(state);
    const second = openPage();
    await takeMap(second.tab, id!);
    const read = await second.maps.read(id!);
    if (typeof read === 'string') throw new Error(read);
    expect(read.opened.state.notes?.title).toBe('Owed as the map was taken');
  });

  it('gives each of two tabs a record of its own', async () => {
    const first = openPage();
    const second = openPage();
    first.autosave.schedule(workingMap('In the first tab'));
    second.autosave.schedule(workingMap('In the second tab'));
    await saved(first);
    await saved(second);
    expect((await titles(first.maps)).sort()).toEqual(['In the first tab', 'In the second tab']);
    expect(first.tab.state().id).not.toBe(second.tab.state().id);
  });
});
