// @vitest-environment jsdom
/** FILE-61: the welcome-back card of a start after a visit that ended on screen
 *  without a leave, as the shell mounts it: what it says, the picture it shows, and that no picture
 *  of the map is built while it stands or as it is answered. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { useSyncExternalStore } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { AnimatePresence } from 'framer-motion';
import { spec } from '../../_support/spec';
import { jpegOfSize } from '../../_support/jpeg';
import { installPictureRenderer, type PictureCall } from '../../_support/picture-renderer';
import { tabWorld, type TabWorld, type WorldTab } from '../../_support/tab-world';
import { storedSave, workingMap } from '../../_support/stored-maps';
import { useEditorStore } from '../../../state/store';
import { I18nProvider, translateFor } from '../../../i18n/context';
import type { TextKey } from '../../../i18n/keys';
import { installEditorSession } from '../../../editor/session/install';
import { __setRestoreOffer, acceptRestoreOffer, declineRestoreOffer, restoreOffer, startAfterUnleftVisit, subscribeRestoreOffer } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { autosave } from '../../../editor/live/autosave';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { createTabMap } from '../../../io/storage/maps/tab-map';
import { PREFS } from '../../../platform/storage/prefs';
import { __resetVisitMark } from '../../../platform/device/tab/visit-mark';
import { RestoreShelf } from '../../../ui/shell/bars/restore/RestoreShelf';

const KEPT = jpegOfSize(1024, 848);
const say = (key: TextKey) => translateFor('en', key);
let backend: MapBackend;
let world: TabWorld;
let stop = (): void => {};
/** Every picture of a map the renderer was asked to build. */
let renderer: { calls: PictureCall[]; uninstall: () => void };

/** Starts the editor in `tab` as a page load does. */
async function start(tab: WorldTab): Promise<void> {
  stop();
  autosave.clear();
  __setRestoreOffer(null);
  __resetVisitMark();
  __setLiveMaps(createMapLibrary(backend), tab.ports);
  useEditorStore.getState().setModal('maps', false);
  newMap(editorPort, 'hexia');
  stop = installEditorSession({ frameFlashMs: 0 });
  await act(async () => { await openTabMap(); });
}

/** The card as the shell mounts it: present while an offer stands, leaving once it does not. */
function Offer() {
  const offer = useSyncExternalStore(subscribeRestoreOffer, restoreOffer);
  return <AnimatePresence>{offer && <RestoreShelf key="restore" state={offer.state} />}</AnimatePresence>;
}

/** A map saved by a tab that has closed since, `picture` kept of it; then a tab whose first visit
 *  ended on screen without a leave starts again, and its card is shown. */
async function cardAfterUnleftVisit(picture: string | null): Promise<void> {
  const state = workingMap('Left yesterday');
  const page = world.open();
  const library = createMapLibrary(backend);
  const tab = createTabMap(library, page.ports);
  expect(await tab.write(storedSave(state), mapFacts(state))).toBe('stored');
  const id = tab.state().id!;
  if (picture) expect(await library.setThumb(id, picture, library.entry(id)!.changedAt)).toBe('stored');
  page.close();
  const mine = world.open();
  await start(mine);
  stop();
  stop = () => {};
  await start(mine);
  expect(startAfterUnleftVisit()).toBe('offer');
  await act(async () => { render(<I18nProvider><Offer /></I18nProvider>); });
  await act(async () => {});
}

const card = (): HTMLElement => screen.getByTestId('restore-card');
/** The pictures of a map on the card, its plates left out. */
const pictures = (): string[] => [...card().querySelectorAll('img')].map((img) => img.getAttribute('src') ?? '').filter((src) => /^data:image\/(jpeg|png)/.test(src));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(PREFS.newMapStart.key, 'original');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  publishChosenSurfaces(false);
  backend = memoryMapBackend();
  world = tabWorld();
  renderer = installPictureRenderer();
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
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

describe('the welcome-back card after a visit that ended without a leave', () => {
  spec('FILE-61', 'says what the start found in place of its own line, shows the kept picture and builds none of the map', async () => {
    await cardAfterUnleftVisit(KEPT);
    expect(screen.getByText(say('restore.unleft_note'))).toBeTruthy();
    expect(screen.queryByText(say('restore.body'))).toBeNull();
    expect(screen.getByRole('button', { name: new RegExp(say('restore.resume')) })).toBeTruthy();
    expect(pictures()).toEqual([KEPT]);
    expect(renderer.calls).toEqual([]);
  });

  spec('FILE-61', 'shows no picture where none is kept, and still builds none', async () => {
    await cardAfterUnleftVisit(null);
    expect(pictures()).toEqual([]);
    expect(renderer.calls).toEqual([]);
  });

  spec('FILE-61', 'builds no picture of the map as Resume is pressed, and keeps its note while it leaves', async () => {
    await cardAfterUnleftVisit(KEPT);
    await act(async () => { await acceptRestoreOffer(); });
    await act(async () => {});
    expect(renderer.calls, 'the map is built once, by the editor that opens it, and not for the card').toEqual([]);
    // The card is still on its way out, and says what it said.
    expect(screen.getByTestId('restore-card')).toBeTruthy();
    expect(screen.getByText(say('restore.unleft_note'))).toBeTruthy();
    expect(screen.queryByText(say('restore.body'))).toBeNull();
  });

  spec('FILE-61', 'builds no picture of the map as Start fresh is pressed', async () => {
    await cardAfterUnleftVisit(null);
    await act(async () => { declineRestoreOffer(); });
    await act(async () => {});
    expect(renderer.calls).toEqual([]);
    expect(screen.queryByText(say('restore.body'))).toBeNull();
  });
});
