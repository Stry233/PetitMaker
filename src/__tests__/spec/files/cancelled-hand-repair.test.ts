// @vitest-environment jsdom
/** A stored map opened into the hand repair and cancelled there, where maps are records of their own. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { tabWorld, type TabWorld, type WorldTab } from '../../_support/tab-world';
import { storedSave, workingMap } from '../../_support/stored-maps';
import { useEditorStore } from '../../../state/store';
import { installEditorSession } from '../../../editor/session/install';
import { acceptRestoreOffer, openStoredMap } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { autosave } from '../../../editor/live/autosave';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps, liveTabMap } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { createTabMap } from '../../../io/storage/maps/tab-map';
import { readStoredSave } from '../../../io/storage/stored-save';
import { cancelRepair, repairByHand } from '../../../editor/opening/landmark-repair';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { houseInGems } from './_files';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { PREFS } from '../../../platform/storage/prefs';
import { useAgentSession, watchRestoredSession } from '../../../agent/boot';
import { eventsOf } from '../../../agent/core/log';
import { logOrder, storedOrders } from '../../_support/agent/session-log';
import { paintMountain, settleAutosaveThenDebounce } from '../../_support/autosave-steps';

const store = () => useEditorStore.getState();
const session = () => useAgentSession.getState();
let backend: MapBackend;
let world: TabWorld;
let stops: (() => void)[] = [];

/** A finished job of the assistant ordered with `text`, on the session on screen. */
const orders = (): string[] => eventsOf(session().log).flatMap((event) => (event.kind === 'order' ? [event.text] : []));
/** The orders of the session stored with map `id`. */
const storedTitle = async (id: string): Promise<string | undefined> => readStoredSave((await backend.save(id))!)?.state.notes?.title;

/** The tab on a stored map of its own, drawn on, with one finished order; then a second stored map,
 *  whose house grew since, opened from Maps into the hand repair. Answers the first map's id and the undo of the growth. */
async function intoHandRepair(): Promise<{ first: string; restore: () => void }> {
  await load(world.open());
  paintMountain(30);
  logOrder('a farm by the river');
  await settleAutosaveThenDebounce();
  const first = liveTabMap().state().id!;
  expect(await storedOrders(backend, first)).toEqual(['a farm by the river']);
  const { w, grow } = houseInGems();
  const { id: second } = await createMapLibrary(backend).create(storedSave(w.state), mapFacts(w.state));
  const restore = grow();
  await act(async () => { expect(await openStoredMap(second)).toBe('asked'); });
  act(() => { expect(repairByHand()).toBe(true); });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  return { first, restore };
}

/** Lets the map's save and then the session's, which follows a map's first save, come due and end. */
/** Loads the editor in `tab`, as a page load does: an empty session, the start's empty map, the tab's stored map. */
async function load(tab: WorldTab): Promise<void> {
  for (const stop of stops.splice(0)) stop();
  autosave.clear();
  __setLiveMaps(createMapLibrary(backend), tab.ports);
  session().clearSession();
  useEditorStore.getState().setModal('maps', false);
  newMap(editorPort, 'hexia');
  stops = [installEditorSession({ frameFlashMs: 0 }), watchRestoredSession()];
  // The page stands the tab's saved map on offer, and the visitor resumes it.
  await act(async () => { await openTabMap(); await acceptRestoreOffer(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(PREFS.newMapStart.key, 'original');
  vi.useFakeTimers();
  publishChosenSurfaces(false);
  backend = memoryMapBackend();
  world = tabWorld();
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  autosave.clear();
  __setLiveMaps();
  session().clearSession();
  vi.useRealTimers();
  localStorage.clear();
});

describe('a stored map whose hand repair is cancelled', () => {
  spec('FILE-17', 'stays saved as it is when the map left open is then edited', async () => {
    // A stored map holding a house that grew since, so opening it asks for a repair.
    const { w, grow } = houseInGems();
    const { id } = await createMapLibrary(backend).create(storedSave(w.state), mapFacts(w.state));
    const record = await backend.save(id);
    const restore = grow();
    try {
      await load(world.open());
      expect(store().repairSession?.phase).toBe('choose');
      const start = store().gridState;
      act(() => { expect(repairByHand()).toBe(true); });
      act(() => { cancelRepair(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(store().gridState).toBe(start);
      expect(store().repairSession).toBeNull();

      // The visitor draws on the empty map the start left open.
      paintMountain(30);
      await settleAutosaveThenDebounce();
      expect(await backend.save(id), 'the stored map whose repair was cancelled').toBe(record);
      expect((await backend.entries()).length, 'the drawn map is a record of its own').toBe(2);
    } finally {
      act(() => { cancelRepair(); });
      restore();
    }
  });

  spec('ASST-26', 'brings back the assistant\'s record of the map the tab returns to, and stores what follows with that map', async () => {
    const { first, restore } = await intoHandRepair();
    try {
      act(() => { cancelRepair(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(liveTabMap().state()).toEqual({ id: first, status: 'own' });
      expect(orders(), 'the record on screen once the first map is back').toEqual(['a farm by the river']);

      logOrder('a pier');
      await settleAutosaveThenDebounce();
      expect(await storedOrders(backend, first), 'the record stored with the first map').toEqual(['a farm by the river', 'a pier']);
    } finally {
      act(() => { cancelRepair(); });
      restore();
    }
  });

  spec('FILE-17', 'leaves what another tab saved of the map left open as it is: what is drawn here afterwards is a map of its own', async () => {
    const { first, restore } = await intoHandRepair();
    try {
      // While the repair stands the first map is free: another tab opens it, saves it and closes.
      const other = world.open();
      const maps = createMapLibrary(backend);
      const tab = createTabMap(maps, other.ports);
      expect(await tab.reserve(first)).toBe('reserved');
      expect(typeof (await maps.read(first))).toBe('object');
      expect(await tab.bind(first)).toBe('bound');
      const theirs = workingMap('Saved in the other tab');
      expect(await tab.write(storedSave(theirs), mapFacts(theirs))).toBe('stored');
      other.close();
      const records = (await backend.entries()).length;

      act(() => { cancelRepair(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      paintMountain(31);
      await settleAutosaveThenDebounce();
      expect(await storedTitle(first), 'the map as the other tab saved it').toBe('Saved in the other tab');
      expect(liveTabMap().state().id, 'the tab saves to a record of its own').not.toBe(first);
      expect((await backend.entries()).length).toBe(records + 1);
    } finally {
      act(() => { cancelRepair(); });
      restore();
    }
  });
});
