// @vitest-environment jsdom
/**
 * The planet entry and the presets: the menu's one row under the planet window's released name opens
 * the window of stored maps, in a browser that keeps one map too; a preset opens as a copy, which
 * leaves the preset and the map that was open as they were.
 */
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { takeMap, tabWorld, type TabWorld } from '../../_support/tab-world';
import { presetMapCode } from '../../../assets/map-preset-files';
import { storedSave, workingMap } from '../../_support/stored-maps';
import { MAP_PRESETS } from '../../../config/maps/presets';
import { runCommand } from '../../../editor/commands/run';
import { autosave } from '../../../editor/live/autosave';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps, liveTabMap } from '../../../editor/live/tab-map';
import { __resetMapsShown } from '../../../editor/opening/map-library';
import { openTabMap } from '../../../editor/opening/tab-start';
import { newMap } from '../../../editor/operations';
import { installEditorSession } from '../../../editor/session/install';
import { I18nProvider, translateFor } from '../../../i18n/context';
import type { TextKey } from '../../../i18n/keys';
import { inspectMapLink } from '../../../io/import/file';
import { createMapLibrary, type MapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { createTabMap } from '../../../io/storage/maps/tab-map';
import { setToastPresenter } from '../../../platform/channels/toast-bus';
import { useEditorStore } from '../../../state/store';
import { MapsWindow } from '../../../ui/chrome/modals/maps/MapsWindow';
import { MenuSheet } from '../../../ui/shell/controls/corner/MenuSheet';
import type { GridState } from '../../../core/model/types';

const store = () => useEditorStore.getState();
const say = (key: TextKey) => translateFor('en', key);
const FIRST = MAP_PRESETS[0]!;

let backend: MapBackend;
let world: TabWorld;
let maps: MapLibrary;
let stop = (): void => {};
let unpresent = (): void => {};
let clock = 0;
const now = (): number => (clock += 1000);

/** Stores `state` as a map no tab has open; answers its id. */
async function kept(state: GridState): Promise<string> {
  return (await createMapLibrary(backend, { now }).create(storedSave(state), mapFacts(state))).id;
}

/** The editor started in a new tab, which offers the newest stored map; `one` where the browser keeps one map. */
async function start(one = false): Promise<void> {
  maps = createMapLibrary(backend, { now });
  __setLiveMaps(maps, one ? undefined : world.open().ports);
  __resetMapsShown();
  newMap(editorPort, 'hexia');
  stop = installEditorSession({ frameFlashMs: 0 });
  await act(async () => { await openTabMap(); });
}

/** The objects on the open map as the library counts them, the planet's own landmarks left out. */
const placed = (): number | undefined => (store().gridState ? mapFacts(store().gridState!).objects : undefined);

const saved = async (): Promise<void> => { await act(async () => { autosave.flush(); await autosave.settled(); }); };

beforeEach(() => {
  localStorage.clear();
  backend = memoryMapBackend();
  world = tabWorld();
  clock = Date.now() - 3_600_000;
  unpresent = setToastPresenter(() => {});
  act(() => { useEditorStore.setState({ locale: 'en' }); });
});
afterEach(() => {
  cleanup();
  unpresent();
  stop();
  stop = () => {};
  autosave.clear();
  __setLiveMaps();
  __resetMapsShown();
  act(() => { store().setModal('maps', false); store().setModal('newProject', false); });
});

describe('the planet entry', () => {
  it('[FILE-54] is the menu\'s one row for the planets and the maps, and opens the window of stored maps under its own name', async () => {
    await kept(workingMap('Harbour'));
    await start();
    render(<I18nProvider><MenuSheet open onDismiss={() => {}} trigger={createRef<HTMLElement>()} /><MapsWindow /></I18nProvider>);
    const rows = within(await screen.findByRole('menu')).getAllByRole('menuitem');
    expect(rows.filter((row) => row.textContent === say('modal.new_title'))).toHaveLength(1);
    expect(rows.some((row) => row.textContent === say('maps.new'))).toBe(false);
    fireEvent.click(rows.find((row) => row.textContent === say('modal.new_title'))!);
    await waitFor(() => expect(store().modals.maps).toBe(true));
    expect(store().modals.newProject).toBe(false);
    const window = await screen.findByRole('dialog', { name: say('modal.new_title') });
    expect(await within(window).findByTestId('maps-list')).toBeTruthy();
  });

  it('[FILE-54] opens the same window from its key', async () => {
    await start();
    expect((await runCommand('app.new')).ok).toBe(true);
    expect(store().modals).toMatchObject({ maps: true, newProject: false });
  });

  it('[FILE-54] opens the window where the browser keeps one map too, whose first card leads to the planet window and which offers no preset', async () => {
    backend = { ...memoryMapBackend(), kind: 'one' };
    await kept(workingMap('Harbour'));
    await start(true);
    await act(async () => { await runCommand('app.new'); });
    render(<I18nProvider><MapsWindow /></I18nProvider>);
    await screen.findByTestId('maps-list');
    expect(screen.queryByTestId('maps-presets')).toBeNull();
    expect((await runCommand('maps.open_preset', { preset: FIRST.id })).ok).toBe(false);
    // The refused preset opened nothing over the map on screen and replaced nothing stored.
    expect(placed()).toBe(0);
    expect((await maps.list()).map((map) => map.title)).toEqual(['Harbour']);
    fireEvent.click(screen.getByTestId('maps-new'));
    await waitFor(() => expect(store().modals).toMatchObject({ maps: false, newProject: true }));
  });
});

describe('the presets', () => {
  it('[FILE-60] stand after the stored maps, each with its name', async () => {
    await kept(workingMap('Harbour'));
    await start();
    await act(async () => { await runCommand('maps.library'); });
    render(<I18nProvider><MapsWindow /></I18nProvider>);
    const cards = within(await screen.findByTestId('maps-presets')).getAllByTestId('maps-preset');
    expect(cards.map((card) => card.getAttribute('data-preset'))).toEqual(MAP_PRESETS.map((preset) => preset.id));
    for (const [i, preset] of MAP_PRESETS.entries()) expect(cards[i]!.textContent).toContain(say(preset.nameKey));
    // A preset has its press and nothing else: no menu renames or deletes it.
    for (const card of cards) expect(within(card).getAllByRole('button')).toHaveLength(1);
  });

  it('[FILE-60] opens a preset as a copy: the map that was open stays stored as it was, the copy is stored as another map, and the preset opens the same again', async () => {
    const earlier = await kept(workingMap('Harbour'));
    await start();
    // The start offers the saved map and opens none by itself, so the tab opens it as a press on its card does.
    await act(async () => { await runCommand('maps.open', { map: earlier }); });
    expect(liveTabMap().state()).toEqual({ id: earlier, status: 'own' });
    const before = await backend.save(earlier);
    await act(async () => { await runCommand('maps.library'); });
    render(<I18nProvider><MapsWindow /></I18nProvider>);
    const card = within(await screen.findByTestId('maps-presets')).getAllByTestId('maps-preset')[0]!;
    await act(async () => { fireEvent.click(within(card).getByRole('button')); });
    await waitFor(() => expect(placed()).toBe(FIRST.objects));
    await waitFor(() => expect(store().modals.maps).toBe(false));
    await saved();
    expect(await backend.save(earlier)).toBe(before);
    const copy = liveTabMap().state();
    expect(copy.status).toBe('own');
    expect(copy.id).not.toBe(earlier);
    expect((await maps.list()).map((map) => map.id).sort()).toEqual([earlier, copy.id!].sort());

    // The copy is the player's to change; the preset is not, and no stored map goes by its id.
    act(() => { store().setMapNotes({ title: 'Mine now' }); });
    await saved();
    expect((await runCommand('maps.rename', { map: FIRST.id, title: 'Renamed' })).ok).toBe(false);
    expect((await runCommand('maps.delete', { map: FIRST.id })).ok).toBe(false);
    expect((await runCommand('maps.open_preset', { preset: FIRST.id })).ok).toBe(true);
    expect(placed()).toBe(FIRST.objects);
    expect(store().gridState?.notes?.title).toBeUndefined();
    await saved();
    expect(await maps.list()).toHaveLength(3);
  });

  it('[FILE-60] opens a preset in a tab whose map another tab took: the copy is the tab\'s own map and the taken map stays as it was saved', async () => {
    const taken = await kept(workingMap('Harbour'));
    await start();
    await act(async () => { await runCommand('maps.open', { map: taken }); });
    const before = await backend.save(taken);
    const other = createTabMap(createMapLibrary(backend, { now }), world.open().ports);
    try {
      await act(async () => { await takeMap(other, taken); });
      expect(liveTabMap().state()).toEqual({ id: taken, status: 'paused' });
      expect((await runCommand('maps.open_preset', { preset: FIRST.id })).ok).toBe(true);
      expect(placed()).toBe(FIRST.objects);
      await saved();
      const now = liveTabMap().state();
      expect(now.status).toBe('own');
      expect(now.id).not.toBe(taken);
      expect(other.state()).toEqual({ id: taken, status: 'own' });
      expect(await backend.save(taken)).toBe(before);
    } finally {
      other.dispose();
    }
  });

  it('[FILE-60] each preset reads whole, on its planet, with nothing for the repair to ask', async () => {
    for (const preset of MAP_PRESETS) {
      const read = await inspectMapLink(presetMapCode(preset.id) ?? '');
      if (read.status !== 'ready') throw new Error(`${preset.id} did not read: ${JSON.stringify(read)}`);
      expect(read.preview.report, preset.id).toBeUndefined();
      expect(mapFacts(read.preview.state).objects, preset.id).toBe(preset.objects);
      expect(read.preview.state.template.id, preset.id).toBe(preset.templateId);
    }
  });
});
