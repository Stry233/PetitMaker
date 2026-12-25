// @vitest-environment jsdom
/** A session begun on a fresh map, in a page whose first owed write is the session's, so that the page's
 *  hiding stores the session before the map: the order a first visit that talks to the assistant before drawing has. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { tabWorld, type TabWorld, type WorldTab } from '../../_support/tab-world';
import { useEditorStore } from '../../../state/store';
import { installEditorSession } from '../../../editor/session/install';
import { acceptRestoreOffer } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { autosave } from '../../../editor/live/autosave';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps, liveTabMap } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend, type MapWrite } from '../../../io/storage/maps/map-backend';
import { PREFS } from '../../../platform/storage/prefs';
import { useAgentSession, watchRestoredSession } from '../../../agent/boot';
import { logOrder, storedOrders } from '../../_support/agent/session-log';
import { paintMountain } from '../../_support/autosave-steps';

const session = () => useAgentSession.getState();
let backend: MapBackend;
/** How the next writes fail, one each. */
let refusals: Exclude<MapWrite, 'stored'>[] = [];
let world: TabWorld;
let stops: (() => void)[] = [];

/** A finished job ordered with `text`, as the session records it. */
/** The orders stored with map `id`. */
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

describe('a new map first saved as the page is hidden, with a session begun before it', () => {
  spec('ASST-26', 'the session is stored with the map by that same hiding, and no notice says a save was lost', async () => {
    await load(world.open());
    logOrder('a mill on the hill');
    paintMountain(30);
    // The page is hidden before the map's first save came due.
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    try {
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      await autosave.settled();
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    } finally {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    }
    const id = liveTabMap().state().id!;
    expect(id).toBeTruthy();
    expect({ stored: await storedOrders(backend, id), notice: session().storageNotice }).toEqual({ stored: ['a mill on the hill'], notice: null });
  });
});
