// @vitest-environment jsdom
/** A map's title as the app names the map by it: on its card in Maps and on the page's title, each
 *  only once the text check passed it, over a reload too. No verdict is recorded by hand here. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { tabWorld, type TabWorld, type WorldTab } from '../../_support/tab-world';
import { useEditorStore } from '../../../state/store';
import { installEditorSession } from '../../../editor/session/install';
import { acceptRestoreOffer } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { __resetMapsShown, mapsShown, subscribeMapsShown } from '../../../editor/opening/map-library';
import { __resetTriedMapTitles } from '../../../editor/review/background';
import { runCommand } from '../../../editor/commands/run';
import { autosave } from '../../../editor/live/autosave';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { translateFor } from '../../../i18n/context';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { PREFS } from '../../../platform/storage/prefs';
import { __resetTextVerdicts } from '../../../state/text-check/text-verdicts';
import { paintTerrainCommand } from '../../../core/model/command-build';
import { TerrainType } from '../../../core/model/types';
import { settleAutosave } from '../../_support/autosave-steps';

const store = () => useEditorStore.getState();
const PAGE = 'The page as it loaded';
let backend: MapBackend;
let world: TabWorld;
let stops: (() => void)[] = [];

/** Loads the editor in `tab`, as a page load does: no verdict stands, the start's empty map, the session, the tab's stored map. */
async function load(tab: WorldTab): Promise<void> {
  for (const stop of stops.splice(0)) stop();
  autosave.clear();
  __resetTextVerdicts();
  __resetTriedMapTitles();
  __resetMapsShown();
  document.title = PAGE;
  __setLiveMaps(createMapLibrary(backend), tab.ports);
  newMap(editorPort, 'hexia');
  stops = [installEditorSession({ frameFlashMs: 0 })];
  // The page stands the tab's saved map on offer, and the visitor resumes it.
  await act(async () => { await openTabMap(); await acceptRestoreOffer(); });
}

/** A map that holds something, titled as Save and share's Title field writes it. */
async function titledMap(title: string): Promise<void> {
  act(() => { expect(store().commandExecutor!.execute(paintTerrainCommand([{ x: 30, y: 30 }], TerrainType.Mountain, 1)).success).toBe(true); });
  await act(async () => { await runCommand('map.notes', { title }); });
  await settleAutosave();
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(PREFS.newMapStart.key, 'flat');
  vi.useFakeTimers();
  publishChosenSurfaces(false);
  backend = memoryMapBackend();
  world = tabWorld();
  act(() => { useEditorStore.setState({ locale: 'en' }); });
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  autosave.clear();
  __setLiveMaps();
  vi.useRealTimers();
  localStorage.clear();
});

describe('a map\'s title', () => {
  spec('FILE-54', 'stands on the map\'s card once the check passed it, after a reload too', async () => {
    const tab = world.open();
    await load(tab);
    await titledMap('Harbour town');
    const stopShowing = subscribeMapsShown(() => {});
    await vi.waitFor(() => expect(mapsShown().maps.map((map) => map.title)).toEqual(['Harbour town']));
    stopShowing();

    tab.close();
    await load(world.open(tab.ports.session.get()));
    const stopAgain = subscribeMapsShown(() => {});
    await vi.waitFor(() => expect(mapsShown().maps.map((map) => map.title)).toEqual(['Harbour town']));
    stopAgain();
  });

  spec('UI-121', 'names the page after the open map once the check passed its title, and after the page itself for a map without one', async () => {
    const tab = world.open();
    await load(tab);
    expect(document.title).toBe(PAGE);
    await titledMap('Harbour town');
    await vi.waitFor(() => expect(document.title).toBe(translateFor('en', 'app.page_title_map', { title: 'Harbour town' })));
    expect(document.title).toContain('Harbour town');

    // A reloaded tab reads the title of its stored map under a check of its own.
    tab.close();
    await load(world.open(tab.ports.session.get()));
    await vi.waitFor(() => expect(document.title).toContain('Harbour town'));

    await act(async () => { await runCommand('map.notes', { title: '' }); });
    expect(document.title).toBe(PAGE);
  });
});
