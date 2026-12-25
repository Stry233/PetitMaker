// @vitest-environment jsdom
/** FILE-54: the welcome-back offer of a map with planning notes shows the picture the browser keeps
 *  of the map with the notes drawn over it, and draws the map itself only where no such picture is kept. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { jpegOfSize } from '../../_support/jpeg';
import { installPictureRenderer, sampleNotes, type PictureCall } from '../../_support/picture-renderer';
import { tabWorld, type TabWorld } from '../../_support/tab-world';
import { storedSave, workingMap } from '../../_support/stored-maps';
import { useEditorStore } from '../../../state/store';
import { installEditorSession } from '../../../editor/session/install';
import { __setRestoreOffer, restoreOffer } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { autosave } from '../../../editor/live/autosave';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { I18nProvider } from '../../../i18n/context';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { createTabMap, type TabMap } from '../../../io/storage/maps/tab-map';
import { __resetVisitMark } from '../../../platform/device/tab/visit-mark';
import { PREFS } from '../../../platform/storage/prefs';
import { RestoreShelf } from '../../../ui/shell/bars/restore/RestoreShelf';
import { setMapRenderer } from '../../../view/map2d/scene/renderer-registry';
import type { MapRenderer } from '../../../view/map2d/scene/map-renderer';
import type { GridState } from '../../../core/model/types';

/** The picture a save's tab keeps of the map, which carries no notes. */
const KEPT = jpegOfSize(1024, 848);
/** What the test's renderer answers every picture it is asked for; jsdom encodes none. */
const DRAWN = 'data:image/png;base64,DRAWN';

const store = () => useEditorStore.getState();
let backend: MapBackend;
let world: TabWorld;
let stop = (): void => {};
let renderer: { calls: PictureCall[]; uninstall: () => void };

/** A map saved by a tab that has closed since, with `picture` kept as the picture of its save. */
async function savedMap(state: GridState, picture: string | null): Promise<void> {
  const page = world.open();
  const library = createMapLibrary(backend);
  const tab: TabMap = createTabMap(library, page.ports);
  expect(await tab.write(storedSave(state), mapFacts(state))).toBe('stored');
  const id = tab.state().id!;
  if (picture !== null) expect(await library.setThumb(id, picture, library.entry(id)!.changedAt)).toBe('stored');
  page.close();
}

/** Starts the editor in a new tab, as a page load does, and shows the offer the start stands. */
async function startAndShowOffer(): Promise<void> {
  __setLiveMaps(createMapLibrary(backend), world.open().ports);
  newMap(editorPort, 'hexia');
  stop = installEditorSession({ frameFlashMs: 0 });
  await act(async () => { await openTabMap(); });
  const offer = restoreOffer();
  expect(offer, 'the saved map is on offer').not.toBeNull();
  render(<I18nProvider><RestoreShelf state={offer!.state} /></I18nProvider>);
}

/** The pictures of the map on the offer's card, in the order they lie, the card's plates left out. */
const cardPictures = (): string[] => [...screen.getByTestId('restore-card').querySelectorAll('img')]
  .map((img) => img.getAttribute('src') ?? '').filter((src) => /^data:image\/(jpeg|png)/.test(src));
/** The pictures the renderer was asked for that build the map, and those of its notes alone. */
const mapBuilds = (): PictureCall[] => renderer.calls.filter((call) => call.options.only !== 'notes');
const notesAlone = (): PictureCall[] => renderer.calls.filter((call) => call.options.only === 'notes');

function notedMap(title: string, visible = true): GridState {
  const map = workingMap(title);
  map.annotations = sampleNotes(visible);
  return map;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(PREFS.newMapStart.key, 'original');
  publishChosenSurfaces(false);
  __resetVisitMark();
  backend = memoryMapBackend();
  world = tabWorld();
  renderer = installPictureRenderer();
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(DRAWN);
  act(() => { useEditorStore.setState({ locale: 'en' }); });
});
afterEach(() => {
  cleanup();
  stop();
  stop = () => {};
  autosave.clear();
  __setRestoreOffer(null);
  __setLiveMaps();
  __resetVisitMark();
  renderer.uninstall();
  store().setModal('maps', false);
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe('the welcome-back offer of a map with planning notes', () => {
  spec('FILE-54', 'shows the kept picture with the notes drawn over it, and builds no map', async () => {
    await savedMap(notedMap('Planned yesterday'), KEPT);
    await startAndShowOffer();
    await waitFor(() => expect(cardPictures()).toEqual([KEPT, DRAWN]));
    expect(mapBuilds(), 'the map itself is not drawn').toEqual([]);
    expect(notesAlone()).toHaveLength(1);
    expect(notesAlone()[0]!.state.annotations?.items).toHaveLength(4);
  });

  spec('FILE-54', 'shows the kept picture alone where the notes are hidden, and asks the renderer for nothing', async () => {
    await savedMap(notedMap('Notes hidden', false), KEPT);
    await startAndShowOffer();
    await waitFor(() => expect(cardPictures()).toEqual([KEPT]));
    expect(renderer.calls).toEqual([]);
  });

  spec('FILE-54', 'shows the kept picture alone where the notes cannot be drawn', async () => {
    await savedMap(notedMap('Planned yesterday'), KEPT);
    renderer.uninstall();
    setMapRenderer({ captureState: async () => { throw new Error('context lost'); } } as unknown as MapRenderer);
    const unhandled: unknown[] = [];
    const hear = (reason: unknown): void => { unhandled.push(reason); };
    process.on('unhandledRejection', hear);
    try {
      await startAndShowOffer();
      await waitFor(() => expect(cardPictures()).toEqual([KEPT]));
      await act(async () => { await new Promise((next) => setTimeout(next, 0)); });
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', hear);
    }
  });

  spec('FILE-54', 'draws the map with its notes where no picture of the save is kept', async () => {
    await savedMap(notedMap('Never pictured'), null);
    await startAndShowOffer();
    await waitFor(() => expect(cardPictures()).toEqual([DRAWN]));
    expect(mapBuilds()).toHaveLength(1);
    expect(notesAlone()).toEqual([]);
  });
});
