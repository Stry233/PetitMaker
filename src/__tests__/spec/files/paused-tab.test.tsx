// @vitest-environment jsdom
/** FILE-52: a tab whose map another tab took over stands paused and offers to take the map back.
 *  FILE-17: a start that is reading the saved map keeps the page's own cover over the editor, so the
 *  editor is shown with the offer in place, or with the map the tab was opened for. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { takeMap, tabWorld, type TabWorld, type WorldTab } from '../../_support/tab-world';
import { storedSave, workingMap } from '../../_support/stored-maps';
import { translations } from '../../_support/locale-tables';
import { I18nProvider } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { installEditorSession } from '../../../editor/session/install';
import { __setRestoreOffer, acceptRestoreOffer, restoreOffer } from '../../../editor/opening/restore';
import { openTabMap, START_HANG_MS } from '../../../editor/opening/tab-start';
import { __resetMapsShown } from '../../../editor/opening/map-library';
import { autosave } from '../../../editor/live/autosave';
import { RUN } from '../../../editor/commands/commands';
import { runCommand } from '../../../editor/commands/run';
import { whenMapTaken } from '../../../editor/live/leave-map';
import { paintTerrainCommand } from '../../../core/model/command-build';
import { TerrainType } from '../../../core/model/types';
import { readStoredSave } from '../../../io/storage/stored-save';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps, liveTabMap } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { createTabMap, type TabMap } from '../../../io/storage/maps/tab-map';
import { MapHold } from '../../../ui/chrome/guards/MapHold';

const en = translations.en;
const store = () => useEditorStore.getState();
let backend: MapBackend;
let world: TabWorld;
let page: WorldTab;
let other: TabMap;
let stop = (): void => {};

beforeEach(async () => {
  localStorage.clear();
  vi.useFakeTimers();
  backend = memoryMapBackend();
  world = tabWorld();
  const state = workingMap('Harbour');
  await createMapLibrary(backend).create(storedSave(state), mapFacts(state));
  page = world.open();
  __setLiveMaps(createMapLibrary(backend), page.ports);
  __resetMapsShown();
  newMap(editorPort, 'hexia');
  stop = installEditorSession({ frameFlashMs: 0 });
  // The page stands the tab's saved map on offer, and the visitor resumes it.
  await act(async () => { await openTabMap(); await acceptRestoreOffer(); });
  other = createTabMap(createMapLibrary(backend), world.open().ports);
});
afterEach(() => {
  cleanup();
  other.dispose();
  stop();
  autosave.clear();
  __setRestoreOffer(null);
  history.replaceState(null, '', location.pathname);
  __setLiveMaps();
  __resetMapsShown();
  store().setModal('maps', false);
  vi.useRealTimers();
});

describe('a tab whose map another tab took over', () => {
  it('[FILE-52] says nothing while the map is its own', () => {
    render(<MapHold />, { wrapper: I18nProvider });
    expect(liveTabMap().state().status).toBe('own');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('[FILE-52] says the map is open in another tab, and edits it here again when asked', async () => {
    render(<MapHold />, { wrapper: I18nProvider });
    const id = liveTabMap().state().id!;
    await act(async () => { await takeMap(other, id); });
    expect(liveTabMap().state()).toEqual({ id, status: 'paused' });
    expect(screen.getByRole('alert').textContent).toContain(en['maps.paused']);
    // The keyboard starts at the notice's own answer, not among the editor's controls under the cover.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: en['maps.paused_resume'] }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: en['maps.paused_resume'] }));
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(liveTabMap().state()).toEqual({ id, status: 'own' });
    expect(other.state().status).toBe('paused');
    expect(store().gridState?.notes?.title).toBe('Harbour');
  });

  it('[FILE-52] has what works on the map stop, and waits for it, before the map is saved and let go', async () => {
    const id = liveTabMap().state().id!;
    const stopped: string[] = [];
    // What a job changes as it stops is on the map before the tab's last save.
    const off = whenMapTaken(async () => {
      await Promise.resolve();
      stopped.push(liveTabMap().state().status);
      expect(store().commandExecutor!.execute(paintTerrainCommand([{ x: 30, y: 30 }], TerrainType.Mountain, 1)).success).toBe(true);
    });
    try {
      await act(async () => { await takeMap(other, id); });
    } finally {
      off();
    }
    expect(stopped, 'while the tab still saves').toEqual(['own']);
    expect(liveTabMap().state().status).toBe('paused');
    expect(readStoredSave((await backend.save(id))!)!.state.cells[30]![30]!.terrain?.type).toBe(TerrainType.Mountain);
  });

  it('[FILE-52] runs no command over the map on screen, by a key or by any other caller', async () => {
    const id = liveTabMap().state().id!;
    act(() => { expect(store().commandExecutor!.execute(paintTerrainCommand([{ x: 30, y: 30 }], TerrainType.Mountain, 1)).success).toBe(true); });
    await act(async () => { await takeMap(other, id); });
    expect(liveTabMap().state().status).toBe('paused');
    const depth = store().commandExecutor!.historyDepth();
    expect(depth).toBeGreaterThan(0);
    // The key's body, and the same command run by id as a control's press runs it.
    act(() => { RUN['history.undo']({ toggleMenu: () => {} }); });
    expect((await runCommand('history.undo')).ok).toBe(false);
    expect(store().commandExecutor!.historyDepth()).toBe(depth);
    expect((await runCommand('map.notes', { title: 'Written while paused' })).ok).toBe(false);
    expect(store().gridState?.notes?.title).toBe('Harbour');
    expect((await runCommand('selection.all')).ok).toBe(false);
    expect(store().selection).toEqual([]);
  });

  it('[FILE-52] opens no window that would write the map on screen out, puts an open one away, and still opens Maps and New map', async () => {
    const id = liveTabMap().state().id!;
    await act(async () => { await runCommand('window.open', { window: 'share' }); });
    expect(store().modals.share).toBe(true);
    await act(async () => { await takeMap(other, id); });
    expect(store().modals.share).toBe(false);
    for (const window of ['share', 'preview3d', 'stylize']) {
      expect((await runCommand('window.open', { window })).ok, window).toBe(false);
    }
    act(() => { RUN['app.export_json']({ toggleMenu: () => {} }); RUN['app.export_image']({ toggleMenu: () => {} }); });
    expect(store().modals).toMatchObject({ share: false, preview3d: false, stylize: false });
    expect((await runCommand('maps.library')).ok).toBe(true);
    expect((await runCommand('window.open', { window: 'newProject' })).ok).toBe(true);
    act(() => { store().setModal('newProject', false); });
  });

  it('[FILE-52] opens the Maps window from the notice', async () => {
    render(<MapHold />, { wrapper: I18nProvider });
    await act(async () => { await takeMap(other, liveTabMap().state().id!); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['modal.new_title'] })); });
    expect(store().modals.maps).toBe(true);
  });

});

describe('a tab whose map is still being read', () => {
  /** Loads the page again, as a reload of the tab does, over a store whose reading of the map waits for `answer`. */
  function reloadOverSlowStore(): { started: Promise<void>; answer: () => void } {
    let answer = (): void => {};
    const stalled = new Promise<void>((resolve) => { answer = resolve; });
    const slow: MapBackend = { ...backend, record: async (id) => { await stalled; return backend.record(id); } };
    stop();
    autosave.clear();
    page.close();
    page = world.open(page.ports.session.get());
    __setLiveMaps(createMapLibrary(slow), page.ports);
    newMap(editorPort, 'hexia');
    stop = installEditorSession({ frameFlashMs: 0 });
    let started!: Promise<void>;
    act(() => { started = openTabMap(); });
    return { started, answer };
  }
  const cover = (): HTMLElement | null => screen.queryByTestId('map-arriving');
  const title = (): string | undefined => store().gridState?.notes?.title;

  spec('FILE-17', 'keeps the page\'s own cover over the editor until the saved map has been read, says nothing, and shows the editor with the offer in place', async () => {
    render(<MapHold />, { wrapper: I18nProvider });
    expect(cover(), 'no cover over a map that is the tab\'s').toBeNull();
    /** Whether the offer stood at the moment the cover came down. */
    let offeredAsShown: boolean | null = null;
    const watched = useEditorStore.subscribe((next, was) => { if (was.mapArriving && !next.mapArriving) offeredAsShown = restoreOffer() !== null; });
    const { started, answer } = reloadOverSlowStore();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(restoreOffer(), 'nothing is offered under the cover').toBeNull();
    // The cover is the page's: its masthead and its mark, no words and nothing to answer.
    expect(cover()!.querySelector('img')).not.toBeNull();
    expect(cover()!.textContent).toBe('');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(title(), 'the empty map of the start is under it').not.toBe('Harbour');
    answer();
    await act(async () => { await started; });
    watched();
    expect(cover()).toBeNull();
    expect(offeredAsShown, 'the editor is shown with the offer already standing').toBe(true);
    expect(restoreOffer()?.state.notes?.title).toBe('Harbour');
    expect(title(), 'the start\'s fresh map is under the offer').not.toBe('Harbour');
    await act(async () => { expect(await acceptRestoreOffer()).toBe(true); });
    expect(cover(), 'resuming brings no cover back').toBeNull();
    expect(title()).toBe('Harbour');
  });

  spec('FILE-17', 'keeps the cover over the editor until the map a tab was opened for is on screen, with no offer', async () => {
    render(<MapHold />, { wrapper: I18nProvider });
    const id = liveTabMap().state().id!;
    history.replaceState(null, '', `${location.pathname}#open=${id}`);
    /** What was on screen at the moment the cover came down. */
    let shown: string | undefined;
    const watched = useEditorStore.subscribe((next, was) => { if (was.mapArriving && !next.mapArriving) shown = next.gridState?.notes?.title; });
    const { started, answer } = reloadOverSlowStore();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(cover()).not.toBeNull();
    expect(title()).not.toBe('Harbour');
    answer();
    await act(async () => { await started; });
    watched();
    expect(cover()).toBeNull();
    expect(shown, 'the editor is shown with the map already open').toBe('Harbour');
    expect(restoreOffer()).toBeNull();
  });

  spec('FILE-17', 'takes the cover down over the empty map once the start gives up waiting', async () => {
    render(<MapHold />, { wrapper: I18nProvider });
    const { started, answer } = reloadOverSlowStore();
    await act(async () => { await vi.advanceTimersByTimeAsync(START_HANG_MS - 1); });
    expect(cover()).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(cover()).toBeNull();
    expect(title()).not.toBe('Harbour');
    // The reading answers after all: nothing opens over the map the visitor was given, and no cover returns.
    answer();
    await act(async () => { await started; });
    expect(cover()).toBeNull();
    expect(title()).not.toBe('Harbour');
    expect(restoreOffer(), 'and nothing is offered over it either').toBeNull();
  });

  spec('FILE-17', 'takes the cover down over the empty map where the saved maps cannot be read', async () => {
    render(<MapHold />, { wrapper: I18nProvider });
    const { started, answer } = reloadOverSlowStore();
    expect(cover()).not.toBeNull();
    backend = { ...backend, record: async () => { throw new Error('the database failed'); } };
    answer();
    await act(async () => { await started; });
    expect(cover()).toBeNull();
    expect(title()).not.toBe('Harbour');
    expect(restoreOffer()).toBeNull();
  });
});
