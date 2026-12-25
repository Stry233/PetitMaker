// @vitest-environment jsdom
/** A save the browser refuses for want of room, tried again in a lighter form after the tab has opened another map. */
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
import { paintMountain, settleAutosaveThenDebounce } from '../../_support/autosave-steps';

const session = () => useAgentSession.getState();
let backend: MapBackend;
/** How the next writes fail, one each. */
let refusals: Exclude<MapWrite, 'stored'>[] = [];
let world: TabWorld;
let stops: (() => void)[] = [];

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

describe('the browser has no room for a save as the tab opens another map', () => {
  spec('FILE-51', 'the lighter form of the refused save is not stored as the map the tab opened', async () => {
    await load(world.open());
    paintMountain(30);
    await settleAutosaveThenDebounce();
    const first = liveTabMap().state().id!;
    act(() => { switchPlanet('tafa', 'flat'); });
    paintMountain(40);
    await settleAutosaveThenDebounce();
    const second = liveTabMap().state().id!;
    expect(second).not.toBe(first);
    const secondAsSaved = await backend.save(second);
    const planetOf = async (id: string): Promise<string> => ((await backend.entries()).find(([key]) => key === id)![1] as { templateId: string }).templateId;
    expect(await planetOf(second)).toBe('tafa');

    await act(async () => { await openStoredMap(first); });
    await settleAutosaveThenDebounce();
    // An edit is owed to the first map as the user opens the second, and the browser says it has no
    // room for that save; the autosave then tries the same map again without its undo steps.
    paintMountain(31);
    refusals = ['full'];
    await act(async () => { await openStoredMap(second); });
    await settleAutosaveThenDebounce();
    expect(liveTabMap().state()).toEqual({ id: second, status: 'own' });

    expect(await planetOf(second), 'the planet of the map stored as the second').toBe('tafa');
    expect(await backend.save(second), 'the second map as stored').toBe(secondAsSaved);
  });
});
