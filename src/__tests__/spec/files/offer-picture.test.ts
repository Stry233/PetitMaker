// @vitest-environment jsdom
/** FILE-54: the picture the welcome-back offer shows without drawing one: the picture the browser
 *  keeps of the offered save, where that picture shows what the offer would draw. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { jpegOfSize } from '../../_support/jpeg';
import { tabWorld, type TabWorld } from '../../_support/tab-world';
import { storedSave, workingMap } from '../../_support/stored-maps';
import { useEditorStore } from '../../../state/store';
import { installEditorSession } from '../../../editor/session/install';
import { __setRestoreOffer, acceptRestoreOffer, restoreOffer, restoreOfferKeptPicture } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { autosave } from '../../../editor/live/autosave';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { createTabMap, type TabMap } from '../../../io/storage/maps/tab-map';
import { __resetVisitMark } from '../../../platform/device/tab/visit-mark';
import { PREFS } from '../../../platform/storage/prefs';
import type { GridState } from '../../../core/model/types';

/** A picture as a save's tab keeps it now, and one as an earlier build kept it. */
const KEPT = jpegOfSize(1024, 848);
const EARLIER_SMALL = jpegOfSize(338, 280);

const store = () => useEditorStore.getState();
let backend: MapBackend;
let world: TabWorld;
let stop = (): void => {};

/** A map saved by a tab that has closed since, `picture` kept as the picture of its save; where
 *  `savedAgain`, the tab saved the map once more before it closed, and no picture of that save was drawn. */
async function savedMap(state: GridState, picture: string | null, savedAgain = false): Promise<void> {
  const page = world.open();
  const library = createMapLibrary(backend);
  const tab: TabMap = createTabMap(library, page.ports);
  expect(await tab.write(storedSave(state), mapFacts(state))).toBe('stored');
  const id = tab.state().id!;
  if (picture !== null) expect(await library.setThumb(id, picture, library.entry(id)!.changedAt)).toBe('stored');
  if (savedAgain) {
    vi.setSystemTime(Date.now() + 60_000);
    const later = workingMap('Saved again');
    expect(await tab.write(storedSave(later), mapFacts(later))).toBe('stored');
  }
  page.close();
}

/** Starts the editor in a new tab, as a page load does, which stands the saved map on offer. */
async function start(): Promise<void> {
  __setLiveMaps(createMapLibrary(backend), world.open().ports);
  newMap(editorPort, 'hexia');
  stop = installEditorSession({ frameFlashMs: 0 });
  await act(async () => { await openTabMap(); });
  expect(restoreOffer(), 'the saved map is on offer').not.toBeNull();
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(PREFS.newMapStart.key, 'original');
  vi.useFakeTimers();
  publishChosenSurfaces(false);
  __resetVisitMark();
  backend = memoryMapBackend();
  world = tabWorld();
});
afterEach(() => {
  stop();
  stop = () => {};
  autosave.clear();
  __setRestoreOffer(null);
  __setLiveMaps();
  __resetVisitMark();
  store().setModal('maps', false);
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

describe('the picture the welcome-back offer shows without drawing one', () => {
  spec('FILE-54', 'is the picture the browser keeps of the offered save', async () => {
    await savedMap(workingMap('Left yesterday'), KEPT);
    await start();
    expect(restoreOfferKeptPicture()).toBe(KEPT);
  });

  spec('FILE-54', 'is none where no picture is kept', async () => {
    await savedMap(workingMap('Never pictured'), null);
    await start();
    expect(restoreOfferKeptPicture(), 'no picture kept').toBeNull();
  });

  spec('FILE-54', 'is none where the kept picture shows an earlier save than the one on offer', async () => {
    await savedMap(workingMap('Edited last'), KEPT, true);
    await start();
    expect(restoreOffer()?.state.notes?.title).toBe('Saved again');
    expect(restoreOfferKeptPicture()).toBeNull();
  });

  spec('FILE-54', 'is none where the kept picture is of the earlier small size', async () => {
    await savedMap(workingMap('Kept by an earlier build'), EARLIER_SMALL);
    await start();
    expect(restoreOfferKeptPicture()).toBeNull();
  });

  spec('FILE-54', 'is the kept picture for a map with notes too, which the offer draws over it', async () => {
    const noted = workingMap('With notes');
    noted.annotations = { items: [{ kind: 'chip', id: 'garden', tag: 'garden', x: 20, y: 20, size: 'm', color: '#B4D8A2' }], visible: true, locked: false };
    await savedMap(noted, KEPT);
    await start();
    expect(restoreOffer()?.state.annotations?.items).toHaveLength(1);
    expect(restoreOfferKeptPicture()).toBe(KEPT);
  });
});

describe('resuming the map on offer', () => {
  // The start read the stored map to offer it; reading its text into a second map on Resume doubled
  // what a large map allocates on the way back, where a phone's browser ended the page.
  spec('FILE-17', 'opens the map the offer read from the text that still stands', async () => {
    await savedMap(workingMap('Left yesterday'), KEPT);
    await start();
    const offered = restoreOffer()!.state;
    await act(async () => { expect(await acceptRestoreOffer()).toBe(true); });
    expect(restoreOffer()).toBeNull();
    expect(store().gridState?.notes?.title).toBe('Left yesterday');
    expect(store().gridState, 'the offer\'s own map, not a second one read from the same text').toBe(offered);
  });
});
