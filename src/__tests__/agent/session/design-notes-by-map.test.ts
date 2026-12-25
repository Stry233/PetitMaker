// @vitest-environment jsdom
/**
 * Whose jobs a map's design notes hold where the browser keeps each map as a record: a session goes on
 * when a new map takes the tab's map's place and each stored map brings its own, so the notes of the
 * map on screen are made of the jobs given on that very map, through every way a tab comes to hold another.
 */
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
import { openPreset } from '../../../editor/opening/presets';
import { getImportFileDeps } from '../../../editor/opening/import-deps';
import { autosave } from '../../../editor/live/autosave';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps, liveTabMap } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { AUTOSAVE_DEBOUNCE_MS } from '../../../io/storage/facts';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { PREFS } from '../../../platform/storage/prefs';
import { paintTerrainCommand } from '../../../core/model/command-build';
import { createGrid } from '../../../core/model/grid-model';
import { TerrainType } from '../../../core/model/types';
import { sessionDesignNotes, useAgentSession, watchRestoredSession } from '../../../agent/boot';
import { append } from '../../../agent/core/log';

const store = () => useEditorStore.getState();
const session = () => useAgentSession.getState();
let backend: MapBackend;
let world: TabWorld;
let stops: (() => void)[] = [];

function paint(x: number): void {
  act(() => { expect(store().commandExecutor!.execute(paintTerrainCommand([{ x, y: 30 }], TerrainType.Mountain, 1)).success).toBe(true); });
}

/** A finished job that built something on the map on screen, as the session records it. */
function built(text: string): void {
  act(() => {
    const log = session().log;
    const callId = `call-${log.nextSeq}`;
    append(log, { kind: 'order', text, mapContext: '', mapId: store().gridState!.template.id });
    append(log, { kind: 'checkpoint', undoIndex: 0, label: 'job' });
    append(log, { kind: 'assistant', stop: 'tool-calls', parts: [{ kind: 'tool', callId, name: 'place_object', input: {}, argsDone: true }] });
    append(log, { kind: 'toolResult', callId, name: 'place_object', content: 'Placed.', isError: false, write: true });
    append(log, { kind: 'jobEnd', outcome: 'done', summary: `Done: ${text}.` });
  });
}

/** The orders the notes of the map on screen hold, newest first. */
const noted = (): string[] => (sessionDesignNotes(session(), store().gridState?.template.id)?.jobs ?? []).map((job) => job.order);

/** Lets the map's save and then the session's, which follows a map's first save, come due and end. */
async function settle(): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS); });
  await autosave.settled();
  await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS); });
}

/** Loads the editor in `tab`, as a page load does: an empty session, the start's empty map, the tab's stored map. */
async function load(tab: WorldTab): Promise<void> {
  for (const stop of stops.splice(0)) stop();
  autosave.clear();
  __setLiveMaps(createMapLibrary(backend), tab.ports);
  session().clearSession();
  useEditorStore.getState().setModal('maps', false);
  newMap(editorPort, 'hexia');
  stops = [installEditorSession({ frameFlashMs: 0 }), watchRestoredSession()];
  await act(async () => { await openTabMap(); await acceptRestoreOffer(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(PREFS.newMapStart.key, 'original');
  vi.useFakeTimers();
  publishChosenSurfaces(false);
  backend = memoryMapBackend(() => null);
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

describe('design notes where each map is a record', () => {
  spec('ASST-134', 'a new map on the same planet holds none of the earlier map\'s jobs, a stored map opened again holds its own, and a reload keeps both', async () => {
    const tab = world.open();
    await load(tab);
    paint(30);
    built('a farm by the river');
    await settle();
    const first = liveTabMap().state().id!;
    expect(noted()).toEqual(['a farm by the river']);

    // A new map on the same planet: the session goes on, and the notes begin again.
    act(() => { newMap(editorPort, 'hexia'); });
    expect(noted()).toEqual([]);
    paint(40);
    built('a pier');
    await settle();
    const second = liveTabMap().state().id!;
    expect(second).not.toBe(first);
    expect(noted()).toEqual(['a pier']);

    // The first map opened again brings its own session; the second, opened again, the jobs given on it alone.
    await act(async () => { await openStoredMap(first); });
    await settle();
    expect(noted()).toEqual(['a farm by the river']);
    await act(async () => { await openStoredMap(second); });
    await settle();
    expect(noted()).toEqual(['a pier']);

    // A page load on the second map reads the same.
    await load(tab);
    await settle();
    expect(liveTabMap().state().id).toBe(second);
    expect(noted()).toEqual(['a pier']);
  });

  spec('ASST-134', 'a planet changed and changed back leaves the earlier map\'s jobs out', async () => {
    await load(world.open());
    paint(30);
    built('a farm by the river');
    await settle();
    act(() => { switchPlanet('tafa', 'flat'); });
    expect(noted()).toEqual([]);
    paint(40);
    built('a pier');
    await settle();
    expect(noted()).toEqual(['a pier']);
    act(() => { switchPlanet('hexia', 'flat'); });
    expect(noted()).toEqual([]);
    // Carried along to another planet and back, the build is another map each time.
    paint(50);
    built('a mill');
    await settle();
    expect(noted()).toEqual(['a mill']);
    act(() => { switchPlanet('tafa', 'carry'); });
    expect(noted()).toEqual([]);
    act(() => { switchPlanet('hexia', 'carry'); });
    expect(noted()).toEqual([]);
  });

  spec('ASST-134', 'a preset opened as a copy and a file opened over it hold none of the jobs given before them', async () => {
    await load(world.open());
    paint(30);
    built('a farm by the river');
    await settle();
    expect(noted()).toEqual(['a farm by the river']);

    let opened: string | undefined;
    await act(async () => { opened = await openPreset('peach-island'); });
    expect(opened).toBe('opened');
    expect(store().gridState!.template.id).toBe('hexia');
    expect(noted()).toEqual([]);
    built('a pier');
    await settle();
    expect(noted()).toEqual(['a pier']);

    // A file of the same planet opened in the tab, as an import's commit does.
    const { template } = store().gridState!;
    act(() => {
      getImportFileDeps().loadMap({ template, cells: createGrid(template), objects: new Map(), objectsVersion: 0, cellsVersion: 0, lockedLayers: new Set() });
    });
    expect(noted()).toEqual([]);
  });
});
