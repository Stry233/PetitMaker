// @vitest-environment jsdom
/** The assistant's record against a stored map opened while a job is still leaving its loop. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { tabWorld, type TabWorld, type WorldTab } from '../../_support/tab-world';
import { useEditorStore } from '../../../state/store';
import { installEditorSession } from '../../../editor/session/install';
import { acceptRestoreOffer, openStoredMap } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { switchPlanet } from '../../../editor/opening/planet-switch';
import { autosave } from '../../../editor/live/autosave';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps, liveTabMap } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend, type MapWrite } from '../../../io/storage/maps/map-backend';
import { PREFS } from '../../../platform/storage/prefs';
import { useAgentSession, watchRestoredSession } from '../../../agent/boot';
import { append, eventsOf } from '../../../agent/core/log';
import { logOrder, storedOrders } from '../../_support/agent/session-log';
import { paintMountain, settleAutosaveThenDebounce } from '../../_support/autosave-steps';

const session = () => useAgentSession.getState();
let backend: MapBackend;
/** How the next writes fail, one each. */
let refusals: Exclude<MapWrite, 'stored'>[] = [];
let world: TabWorld;
let stops: (() => void)[] = [];

/** A finished job ordered with `text`, as the session records it. */
/** The orders the session on screen holds. */
const orders = (): string[] => eventsOf(session().log).flatMap((event) => (event.kind === 'order' ? [event.text] : []));
/** The orders stored with map `id`. */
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
  refusals = [];
  backend = memoryMapBackend(() => refusals.shift() ?? null);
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

describe('a stored map opened while a job runs on the map on screen', () => {
  spec('ASST-26', 'the opened map keeps its own record, and shows it, once the job that ran on the other map has ended', async () => {
    await load(world.open());
    paintMountain(30);
    logOrder('a farm by the river');
    await settleAutosaveThenDebounce();
    const first = liveTabMap().state().id!;
    act(() => { switchPlanet('tafa', 'flat'); });
    paintMountain(40);
    logOrder('a pier');
    await settleAutosaveThenDebounce();
    const second = liveTabMap().state().id!;
    expect(await storedOrders(backend, second)).toEqual(['a farm by the river', 'a pier']);

    // Back on the first map, a job is ordered and is still running as the user opens the second map.
    await act(async () => { await openStoredMap(first); });
    await settleAutosaveThenDebounce();
    expect(orders()).toEqual(['a farm by the river']);
    act(() => { append(session().log, { kind: 'order', text: 'a long job on the first map', mapContext: '' }); });
    await act(async () => { await openStoredMap(second); });
    expect(liveTabMap().state()).toEqual({ id: second, status: 'own' });
    // The job's loop leaves at its next await and records that another map was opened.
    act(() => { append(session().log, { kind: 'jobEnd', outcome: 'aborted', stoppedBy: 'map-left' }); });
    await settleAutosaveThenDebounce();

    expect(await storedOrders(backend, second), 'the record stored with the opened map').toEqual(['a farm by the river', 'a pier']);
    expect(orders(), 'the record on screen with the opened map').toEqual(['a farm by the river', 'a pier']);
  });
});

describe('a record cleared while the job that ran on the map left has not ended yet', () => {
  spec('ASST-26', 'clears nothing of the record the opened map keeps', async () => {
    await load(world.open());
    paintMountain(30);
    logOrder('a farm by the river');
    await settleAutosaveThenDebounce();
    const first = liveTabMap().state().id!;
    act(() => { switchPlanet('tafa', 'flat'); });
    paintMountain(40);
    logOrder('a pier');
    await settleAutosaveThenDebounce();
    const second = liveTabMap().state().id!;
    await act(async () => { await openStoredMap(first); });
    await settleAutosaveThenDebounce();

    // On the first map: a finished job, then one still running as the user opens the second map.
    logOrder('a mill');
    const mill = eventsOf(session().log).find((event) => event.kind === 'order' && event.text === 'a mill')!;
    act(() => { append(session().log, { kind: 'order', text: 'a long job on the first map', mapContext: '' }); });
    await act(async () => { await openStoredMap(second); });
    // The panel still shows the first map's record, and the user clears the finished job there.
    act(() => { session().clearRecord(mill.seq); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(await backend.attachment(second, 'assistant-marks'), 'the marks kept with the opened map').toBeNull();
    act(() => { append(session().log, { kind: 'jobEnd', outcome: 'aborted', stoppedBy: 'map-left' }); });
    await settleAutosaveThenDebounce();

    expect(orders(), 'the record on screen with the opened map').toEqual(['a farm by the river', 'a pier']);
    expect(await storedOrders(backend, second), 'the record stored with the opened map').toEqual(['a farm by the river', 'a pier']);
  });
});

describe('the browser has no room for a session as the tab opens another map', () => {
  spec('ASST-26', 'the shorter form of the refused session is not stored with the map the tab opened', async () => {
    await load(world.open());
    paintMountain(30);
    logOrder('a farm by the river');
    await settleAutosaveThenDebounce();
    const first = liveTabMap().state().id!;
    act(() => { switchPlanet('tafa', 'flat'); });
    paintMountain(40);
    logOrder('a pier');
    await settleAutosaveThenDebounce();
    const second = liveTabMap().state().id!;
    await act(async () => { await openStoredMap(first); });
    await settleAutosaveThenDebounce();
    expect(orders()).toEqual(['a farm by the river']);

    // The first map's session has a new order to store as the user opens the second map, and the
    // browser says it has no room; the session is then tried again in its shorter form.
    logOrder('a mill, ordered on the first map');
    refusals = ['full'];
    await act(async () => { await openStoredMap(second); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(liveTabMap().state()).toEqual({ id: second, status: 'own' });
    expect(await storedOrders(backend, second), 'the record stored with the opened map').toEqual(['a farm by the river', 'a pier']);
  });
});
