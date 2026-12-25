// @vitest-environment jsdom
/**
 * Export first in the choice of planet where the browser keeps each map: its press opens Save and
 * share in a tab that has its map, and in a tab whose map another tab took over, where Save and
 * share does not open, it first takes the map back, which freezes the other tab; it opens nothing
 * over the repair question a taken-back map asks, and takes nothing back, saying why, while another
 * saved map is still being opened in the tab. Where the browser refuses to store what the other tab
 * left of the map, the press opens that as a map of its own, with Save and share on its file and the
 * notice saying so standing over it.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { takeMap, tabWorld, type TabWorld, type WorldTab } from '../../_support/tab-world';
import { storedSave, workingMap } from '../../_support/stored-maps';
import { installPictureRenderer } from '../../_support/picture-renderer';
import { I18nProvider, translateFor } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { setToastPresenter } from '../../../platform/channels/toast-bus';
import { installEditorSession } from '../../../editor/session/install';
import * as restore from '../../../editor/opening/restore';
import { __setRestoreOffer, acceptRestoreOffer } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { templateAnchor } from '../../../core/model/planet/landmarks';
import { __resetMapsShown, keepsOpenMap } from '../../../editor/opening/map-library';
import { autosave } from '../../../editor/live/autosave';
import { runCommand } from '../../../editor/commands/run';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps, liveTabMap } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { createMapLibrary, type MapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { createTabMap, type TabMap } from '../../../io/storage/maps/tab-map';
import { ChangePlanetModal } from '../../../ui/chrome/modals/planet/ChangePlanetModal';
import { ToastContainer } from '../../../ui/chrome/notices/Toast';
import { z } from '../../../ui/design/styles';
import { MotionConfig } from 'framer-motion';

const store = () => useEditorStore.getState();
let backend: MapBackend;
let world: TabWorld;
let page: WorldTab;
let other: TabMap;
let otherMaps: MapLibrary;
let stop = (): void => {};
let pictures: ReturnType<typeof installPictureRenderer>;
let full = false;

beforeEach(async () => {
  localStorage.clear();
  vi.useFakeTimers();
  pictures = installPictureRenderer();
  full = false;
  backend = memoryMapBackend(() => (full ? 'full' : null));
  world = tabWorld();
  const state = workingMap('Harbour');
  await createMapLibrary(backend).create(storedSave(state), mapFacts(state));
  page = world.open();
  __setLiveMaps(createMapLibrary(backend), page.ports);
  __resetMapsShown();
  newMap(editorPort, 'hexia');
  stop = installEditorSession({ frameFlashMs: 0 });
  await act(async () => { await openTabMap(); await acceptRestoreOffer(); });
  otherMaps = createMapLibrary(backend);
  other = createTabMap(otherMaps, world.open().ports);
  useEditorStore.setState({ locale: 'en' });
});
afterEach(() => {
  cleanup();
  pictures.uninstall();
  other.dispose();
  stop();
  autosave.clear();
  __setRestoreOffer(null);
  __setLiveMaps();
  __resetMapsShown();
  store().setRepairSession(null);
  for (const id of ['newProject', 'share', 'landmarkRepair'] as const) store().setModal(id, false);
  vi.useRealTimers();
});

/** Opens the choice of planet on the step whose press makes the map, and presses Export first where it stands. */
async function pressExportFirst(): Promise<boolean> {
  expect((await runCommand('window.open', { window: 'newProject' })).ok).toBe(true);
  render(<I18nProvider><ChangePlanetModal /></I18nProvider>);
  const verb = () => screen.getByTestId('planet-switch');
  if (verb().textContent === translateFor('en', 'planet.next')) act(() => { fireEvent.click(verb()); });
  const button = screen.queryByTestId('planet-export-first');
  if (!button) return false;
  await act(async () => { fireEvent.click(button); await vi.advanceTimersByTimeAsync(200); });
  return true;
}

describe('Export first in the choice of planet where the browser keeps each map', () => {
  spec('PLAN-23', 'in a tab that has its map, the press puts the choice away and opens Save and share on the map\'s file', async () => {
    expect(liveTabMap().state().status).toBe('own');
    expect(keepsOpenMap()).toBe(true);
    expect(await pressExportFirst()).toBe(true);
    expect(store().modals.newProject).toBe(false);
    expect(store().modals.share).toBe(true);
    expect(store().shareTarget).toBe('keep');
  });

  spec('PLAN-23', 'stands in a tab whose map another tab took over, where its press takes the map back, which freezes the other tab, and opens Save and share on its file', async () => {
    const id = liveTabMap().state().id!;
    await act(async () => { await takeMap(other, id); });
    expect(liveTabMap().state().status).toBe('paused');
    expect((await runCommand('window.open', { window: 'share', section: 'keep' })).ok, 'a frozen tab opens no Save and share').toBe(false);
    expect(await pressExportFirst()).toBe(true);
    expect(liveTabMap().state()).toMatchObject({ id, status: 'own' });
    expect(other.state(), 'the tab that had the map').toMatchObject({ id, status: 'paused' });
    expect(store().modals.newProject).toBe(false);
    expect(store().modals.share).toBe(true);
    expect(store().shareTarget).toBe('keep');
  });

  spec('PLAN-23', 'opens no Save and share over the repair question the taken-back map asks', async () => {
    const id = liveTabMap().state().id!;
    await act(async () => { await takeMap(other, id); });
    // The other tab saved the map with an object under the plaza, which a load must clear first.
    await otherMaps.read(id);
    const changed = workingMap('Harbour');
    const plaza = templateAnchor(changed.template)!;
    changed.objects.set('under-plaza', {
      id: 'under-plaza', catalogId: 'tree-apple', position: { x: Math.floor(plaza.x) + 2, y: Math.floor(plaza.y) + 2 }, rotation: 0, elevation: 0,
    });
    expect(await other.write(storedSave(changed), mapFacts(changed))).toBe('stored');
    expect(await pressExportFirst()).toBe(true);
    expect(store().repairSession?.phase, 'the repair question stands').toBe('choose');
    expect(store().modals.landmarkRepair).toBe(true);
    expect(store().modals.share).toBe(false);
    expect(store().modals.newProject).toBe(false);
  });

  spec('PLAN-23', 'opens what the other tab left as a map of its own where the browser has no room for it, with Save and share on its file and the notice standing over it', async () => {
    render(<MotionConfig reducedMotion="always"><I18nProvider><ToastContainer /></I18nProvider></MotionConfig>);
    act(() => { store().finishTour(); store().setModal('startChoice', false); });
    const id = liveTabMap().state().id!;
    await act(async () => { await takeMap(other, id); });
    // The other tab edits and its page is gone while the browser has no room: its save is in the journal alone.
    full = true;
    const edited = workingMap('Edited elsewhere');
    await act(async () => {
      await otherMaps.read(id);
      void other.write(storedSave(edited), mapFacts(edited), { immediate: true, worthy: true });
      await vi.advanceTimersByTimeAsync(0);
    });
    other.dispose();
    expect(await pressExportFirst()).toBe(true);
    expect(store().gridState?.notes?.title, 'the newest content on screen').toBe('Edited elsewhere');
    expect(liveTabMap().state().id).not.toBe(id);
    expect(store().modals.share).toBe(true);
    expect(store().shareTarget).toBe('keep');
    const notice = screen.getAllByRole('status').find((each) => each.textContent?.includes(translateFor('en', 'maps.opened_apart_full')));
    expect(notice, 'the notice stands while Save and share is open').toBeDefined();
    const band = notice!.closest<HTMLElement>('[data-testid="toast-band"]')!;
    expect(Number(band.style.zIndex), 'the notice stands over Save and share').toBeGreaterThan(z.overlay);
  });

  spec('PLAN-23', 'takes nothing back, says why and leaves the choice open while another saved map is still being opened in the tab', async () => {
    const id = liveTabMap().state().id!;
    await act(async () => { await takeMap(other, id); });
    const opening = vi.spyOn(restore, 'storedMapOpening').mockReturnValue(true);
    const said: [string, string][] = [];
    const unhear = setToastPresenter((text, type) => { said.push([text, type]); });
    try {
      expect(await pressExportFirst()).toBe(true);
    } finally {
      opening.mockRestore();
      unhear();
    }
    expect(said).toEqual([[translateFor('en', 'maps.resume_busy'), 'error']]);
    expect(liveTabMap().state().status).toBe('paused');
    expect(other.state()).toMatchObject({ id, status: 'own' });
    expect(store().modals.newProject, 'the choice of planet stays open').toBe(true);
    expect(store().modals.share).toBe(false);
  });
});
