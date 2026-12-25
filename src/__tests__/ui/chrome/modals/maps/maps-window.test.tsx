// @vitest-environment jsdom
/**
 * The Maps window over a browser that keeps several maps: what it lists, what a card's press opens,
 * and what each map's menu offers and asks before it acts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withStandingClock } from '../../../../_support/standing-clock';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { tabWorld, type TabWorld } from '../../../../_support/tab-world';
import { stackedSave, storedSave, workingMap } from '../../../../_support/stored-maps';
import { DEFAULT_MAP } from '../../../../../config/maps';
import { shownPlanetName } from '../../../../../editor/planet/planet-names';
import { MapsWindow } from '../../../../../ui/chrome/modals/maps/MapsWindow';
import { I18nProvider, translateFor } from '../../../../../i18n/context';
import type { TextKey } from '../../../../../i18n/keys';
import { useEditorStore } from '../../../../../state/store';
import { installEditorSession } from '../../../../../editor/session/install';
import { acceptRestoreOffer } from '../../../../../editor/opening/restore';
import { openTabMap } from '../../../../../editor/opening/tab-start';
import { __resetMapsShown, mapsShown } from '../../../../../editor/opening/map-library';
import { runCommand } from '../../../../../editor/commands/run';
import { autosave } from '../../../../../editor/live/autosave';
import { inspectImportFile } from '../../../../../io/import/file';
import { commitImport } from '../../../../../editor/opening/import-flow';
import { MAP_PRESETS } from '../../../../../config/maps/presets';
import { editorPort } from '../../../../../editor/live/context';
import { __setLiveMaps, liveTabMap } from '../../../../../editor/live/tab-map';
import { newMap } from '../../../../../editor/operations';
import { captureImageAttribution } from '../../../../../io/save/sections/image-attribution';
import { createMapLibrary, type MapLibrary } from '../../../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../../../io/storage/maps/map-facts';
import { readStoredSave } from '../../../../../io/storage/stored-save';
import { createTabMap } from '../../../../../io/storage/maps/tab-map';
import { setToastPresenter } from '../../../../../platform/channels/toast-bus';
import { __resetTextVerdicts, recordTextVerdict, textVerdictKnown } from '../../../../../state/text-check/text-verdicts';
import { __resetTriedMapTitles } from '../../../../../editor/review/background';
import type { GridState } from '../../../../../core/model/types';

const store = () => useEditorStore.getState();
const say = (key: TextKey, params?: Record<string, string>) => translateFor('en', key, params as never);
let backend: MapBackend;
let world: TabWorld;
let maps: MapLibrary;
let stop = (): void => {};
let unpresent = (): void => {};
let toasts: [text: string, type: string | undefined][] = [];
/** The library's clock, a second on at every reading, so the order the maps were saved in never ties. */
let clock = 0;
const now = (): number => (clock += 1000);

/** Stores `state` as a map no tab has open; answers its id. Its title carries no verdict, as a stored title carries none over a reload. */
async function kept(state: GridState): Promise<string> {
  const made = await createMapLibrary(backend, { now }).create(storedSave(state), mapFacts(state));
  expect(made.how).toBe('stored');
  return made.id;
}

/** Gives stored map `id` a small picture of the save it holds, as its tab draws one. */
async function pictured(id: string): Promise<void> {
  const entry = (await backend.entries()).find(([stored]) => stored === id)![1] as { changedAt: number };
  await backend.putEntry(id, { ...entry, thumb: 'data:image/jpeg;base64,AAAA', thumbAt: entry.changedAt });
}

/** Another tab with a map titled `title` open in it; answers the map's id. */
async function openElsewhere(title: string): Promise<string> {
  const tab = createTabMap(createMapLibrary(backend, { now }), world.open().ports);
  const state = workingMap(title);
  expect(await tab.write(storedSave(state), mapFacts(state))).toBe('stored');
  return tab.state().id!;
}

/** The editor loaded in a new tab with the Maps window open over it; `one` where the browser keeps one map. */
async function showWindow(one = false): Promise<void> {
  maps = createMapLibrary(backend, { now });
  __setLiveMaps(maps, one ? undefined : world.open().ports);
  __resetMapsShown();
  newMap(editorPort, 'hexia');
  stop = installEditorSession({ frameFlashMs: 0 });
  // The page stands the tab's saved map on offer, and the visitor resumes it.
  await act(async () => { await openTabMap(); await acceptRestoreOffer(); });
  await act(async () => { await runCommand('maps.library'); });
  render(<I18nProvider><MapsWindow /></I18nProvider>);
  await screen.findByRole('list');
  // The window checks each stored title itself and shows it once approved.
  await waitFor(() => expect(mapsShown().maps.every((map) => map.rawTitle === '' || map.unreadable || textVerdictKnown(map.rawTitle.trim()))).toBe(true));
}

const cards = () => within(screen.getByRole('list')).getAllByRole('listitem');
const card = (title: string): HTMLElement => {
  const found = cards().find((item) => item.textContent?.includes(title));
  if (!found) throw new Error(`no card shows ${title}`);
  return found;
};
/** The card's own press: its first button, ahead of its menu button. */
const press = (title: string) => fireEvent.click(within(card(title)).getAllByRole('button')[0]!);
/** Opens the menu of the card titled `title` and answers its rows' words. */
async function menuOf(title: string): Promise<string[]> {
  fireEvent.click(within(card(title)).getByRole('button', { name: say('blueprint.more') }));
  const menu = await screen.findByRole('menu');
  return within(menu).getAllByRole('menuitem').map((row) => row.textContent ?? '');
}
const pick = (key: TextKey) => fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: say(key) }));
const titles = async (): Promise<(string | undefined)[]> => (await maps.list()).map((map) => map.title).sort();
const titleOf = async (id: string): Promise<string | undefined> => readStoredSave((await backend.save(id))!)?.state.notes?.title;

beforeEach(() => {
  localStorage.clear();
  backend = memoryMapBackend();
  world = tabWorld();
  clock = Date.now() - 3_600_000;
  __resetTextVerdicts();
  __resetTriedMapTitles();
  toasts = [];
  unpresent = setToastPresenter((text, type) => { toasts.push([text, type]); });
  act(() => { useEditorStore.setState({ locale: 'en' }); });
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  unpresent();
  stop();
  stop = () => {};
  autosave.clear();
  __setLiveMaps();
  __resetMapsShown();
  act(() => { store().setModal('maps', false); store().setModal('newProject', false); });
});

describe('the Maps window', () => {
  it('lists the stored maps after New map, the tab\'s own marked as the one being edited', async () => {
    await openElsewhere('Orchard');
    await kept(workingMap('Harbour'));
    await showWindow();
    expect(cards()).toHaveLength(3);
    expect(cards()[0]!.textContent).toContain(say('maps.new'));
    expect(card('Harbour').textContent).toContain(say('maps.editing'));
    expect(within(card('Harbour')).getAllByRole('button')[0]!.getAttribute('aria-current')).toBe('true');
    expect(card('Orchard').textContent).toContain(say('maps.held'));
  });

  it('names the planet of each pictured map on its card, the tab\'s own and one another tab has open included', async () => {
    const theirs = await openElsewhere('Orchard');
    const free = await kept(workingMap('Quay'));
    const mine = await kept(workingMap('Harbour'));
    for (const id of [theirs, free, mine]) await pictured(id);
    await showWindow();
    const planet = shownPlanetName(DEFAULT_MAP, 'en');
    for (const title of ['Harbour', 'Orchard', 'Quay']) expect(within(card(title)).getByRole('img', { name: planet })).toBeTruthy();
  });

  it('names a map without a title in its own words', async () => {
    const untitled = workingMap('');
    delete untitled.notes;
    await kept(workingMap('Harbour'));
    await kept(untitled);
    await showWindow();
    expect(cards().some((item) => item.textContent?.includes(say('maps.untitled')))).toBe(true);
  });

  it('opens the map a card shows, and the map that was open stays stored', async () => {
    const other = await kept(workingMap('Orchard'));
    await kept(workingMap('Harbour'));
    await showWindow();
    press('Orchard');
    await waitFor(() => expect(store().gridState?.notes?.title).toBe('Orchard'));
    expect(liveTabMap().state()).toEqual({ id: other, status: 'own' });
    await waitFor(() => expect(store().modals.maps).toBe(false));
    expect(await titles()).toEqual(['Harbour', 'Orchard']);
  });

  it('[PLAN-39] lands a repair still landing on a press of a preset, stores the repaired map once and opens the preset', async () => {
    await showWindow();
    const blob = new Blob([stackedSave()], { type: 'application/json' });
    const inspection = await inspectImportFile(blob, 'map.json');
    if (inspection.status !== 'ready') throw new Error(`inspection ${inspection.status}`);
    act(() => { withStandingClock(() => commitImport({ inspection, name: 'map.json', file: blob })); });
    // Every reading of the clock from here moves it 60 ms, so each of the landing's slices lands one step.
    let at = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (at += 60));
    void runCommand('repair.apply', { how: 'automatic' });
    const session = store().repairSession;
    if (session?.phase !== 'choose' || !session.landing) throw new Error('the repair is not landing');
    const repaired = session.pending;
    const preset = within(screen.getByTestId('maps-presets')).getAllByTestId('maps-preset')[0]!;
    await act(async () => { fireEvent.click(within(preset).getByRole('button')); });
    await waitFor(() => expect(store().gridState?.template.id).toBe(MAP_PRESETS[0]!.templateId));
    expect(store().repairSession).toBeNull();
    expect(store().gridState).not.toBe(repaired);
    await act(async () => { autosave.flush(); await autosave.settled(); });
    const stored: number[] = [];
    for (const [id] of await backend.entries()) {
      const read = readStoredSave((await backend.save(id))!);
      if (read?.state.template.id === repaired.template.id) stored.push(read.state.objects.size);
    }
    expect(stored).toEqual([repaired.objects.size]);
  });

  it('closes on a press of the tab\'s own map, and leaves for New map from the first card', async () => {
    await kept(workingMap('Harbour'));
    await showWindow();
    press('Harbour');
    expect(store().modals.maps).toBe(false);
    expect(store().gridState?.notes?.title).toBe('Harbour');
    await act(async () => { await runCommand('maps.library'); });
    await screen.findByRole('list');
    fireEvent.click(within(cards()[0]!).getByRole('button'));
    expect(store().modals.maps).toBe(false);
    expect(store().modals.newProject).toBe(true);
  });

  it('asks before taking over a map another tab has open', async () => {
    const theirs = await openElsewhere('Orchard');
    await kept(workingMap('Harbour'));
    await showWindow();
    press('Orchard');
    const question = await screen.findByRole('dialog', { name: say('maps.take_over_title', { name: 'Orchard' }) });
    expect(store().gridState?.notes?.title).toBe('Harbour');
    fireEvent.click(within(question).getByRole('button', { name: say('delete.cancel') }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: say('maps.take_over_title', { name: 'Orchard' }) })).toBeNull());
    expect(store().gridState?.notes?.title).toBe('Harbour');
    press('Orchard');
    const again = await screen.findByRole('dialog', { name: say('maps.take_over_title', { name: 'Orchard' }) });
    fireEvent.click(within(again).getByRole('button', { name: say('maps.take_over') }));
    await waitFor(() => expect(store().gridState?.notes?.title).toBe('Orchard'));
    expect(liveTabMap().state()).toEqual({ id: theirs, status: 'own' });
    await waitFor(() => expect(store().modals.maps).toBe(false));
  });

  it('shows a map another tab saves while the window is open, marked as open there, with no press here', async () => {
    await kept(workingMap('Harbour'));
    await showWindow();
    expect(cards()).toHaveLength(2);
    await act(async () => { await openElsewhere('Orchard'); });
    await waitFor(() => expect(card('Orchard').textContent).toContain(say('maps.held')));
    expect(cards()).toHaveLength(3);
  });

  it('offers Delete for neither the tab\'s own map nor one another tab has open', async () => {
    await openElsewhere('Orchard');
    await kept(workingMap('Harbour'));
    await showWindow();
    expect(await menuOf('Harbour')).toEqual([say('maps.open'), say('maps.rename'), say('maps.duplicate')]);
    fireEvent.click(within(card('Harbour')).getByRole('button', { name: say('blueprint.more') }));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(await menuOf('Orchard')).toEqual([say('maps.open'), say('maps.duplicate')]);
  });

  it('asks before deleting a map, and deletes it only on the answer', async () => {
    await kept(workingMap('Orchard'));
    await kept(workingMap('Harbour'));
    await showWindow();
    expect(await menuOf('Orchard')).toEqual([say('maps.open'), say('maps.open_in_tab'), say('maps.rename'), say('maps.duplicate'), say('maps.delete')]);
    pick('maps.delete');
    const question = await screen.findByRole('dialog', { name: say('maps.delete_title', { name: 'Orchard' }) });
    expect(await titles()).toEqual(['Harbour', 'Orchard']);
    fireEvent.click(within(question).getByRole('button', { name: say('maps.delete') }));
    await waitFor(async () => expect(await titles()).toEqual(['Harbour']));
    await waitFor(() => expect(cards()).toHaveLength(2));
  });

  it('offers a map this build cannot read its download and its deletion only, and opens nothing on its press', async () => {
    await kept(workingMap('Harbour'));
    const damaged = await kept(workingMap('Damaged'));
    await backend.putEntry(damaged, { format: 'something newer' });
    await showWindow();
    const unreadable = cards().find((item) => item.textContent?.includes(say('maps.unreadable')))!;
    expect(unreadable.textContent, 'it is not called untitled: its title is not known').toContain(say('maps.unreadable_name'));
    expect(unreadable.textContent).not.toContain(say('maps.untitled'));
    expect(within(unreadable).getAllByRole('button')).toHaveLength(1);
    fireEvent.click(within(unreadable).getByRole('button', { name: say('blueprint.more') }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((row) => row.textContent)).toEqual([say('maps.download'), say('maps.delete')]);
  });

  it('asks the export notice before it downloads the stored text of a map this build cannot read', async () => {
    const damaged = await kept(workingMap('Damaged'));
    await backend.putEntry(damaged, { format: 'something newer' });
    await kept(workingMap('Harbour'));
    await showWindow();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      const unreadable = cards().find((item) => item.textContent?.includes(say('maps.unreadable')))!;
      fireEvent.click(within(unreadable).getByRole('button', { name: say('blueprint.more') }));
      fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: say('maps.download') }));
      // The notice stands and nothing was downloaded; declining it downloads nothing either.
      fireEvent.click(await screen.findByRole('button', { name: say('export.notice.cancel') }));
      await waitFor(() => expect(screen.queryByRole('button', { name: say('export.notice.cancel') })).toBeNull());
      expect(click).not.toHaveBeenCalled();
    } finally {
      click.mockRestore();
    }
  });

  it('says so where the browser keeps one map, and offers no copy of it', async () => {
    backend = { ...memoryMapBackend(), kind: 'one' };
    await kept(workingMap('Harbour'));
    await showWindow(true);
    expect(screen.getByText(say('maps.one_kept'))).toBeTruthy();
    // The sentence names Save and share by that control's own label, not by its key.
    expect(screen.getByTestId('maps-kept').textContent).toContain(say('a11y.save_share'));
    expect(screen.getByTestId('maps-kept').textContent).not.toContain('{');
    expect(await menuOf('Harbour')).toEqual([say('maps.open'), say('maps.rename')]);
  });

  it('renames a map through the name card its menu opens', async () => {
    const other = await kept(workingMap('Orchard'));
    await kept(workingMap('Harbour'));
    await showWindow();
    await menuOf('Orchard');
    pick('maps.rename');
    const asked = await screen.findByRole('dialog', { name: say('maps.rename') });
    const field = within(asked).getByRole('textbox', { name: say('maps.title_field') });
    expect((field as HTMLInputElement).value).toBe('Orchard');
    fireEvent.change(field, { target: { value: 'Lakeside' } });
    await waitFor(() => expect((within(asked).getByRole('button', { name: say('maps.rename') }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(asked).getByRole('button', { name: say('maps.rename') }));
    await waitFor(async () => expect(await titleOf(other)).toBe('Lakeside'));
    expect(toasts).toEqual([]);
  });

  it('shows on a map\'s card the title Rename gave it', async () => {
    const other = await kept(workingMap('Orchard'));
    await kept(workingMap('Harbour'));
    await showWindow();
    await menuOf('Orchard');
    pick('maps.rename');
    const asked = await screen.findByRole('dialog', { name: say('maps.rename') });
    fireEvent.change(within(asked).getByRole('textbox', { name: say('maps.title_field') }), { target: { value: 'Lakeside' } });
    await waitFor(() => expect((within(asked).getByRole('button', { name: say('maps.rename') }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(asked).getByRole('button', { name: say('maps.rename') }));
    await waitFor(async () => expect(await titleOf(other)).toBe('Lakeside'));
    await waitFor(() => expect(cards().map((item) => item.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Lakeside')])));
  });

  it('opens Rename on the title the card shows, and empty for a title the check refused', async () => {
    await kept(workingMap('Orchard'));
    const refused = workingMap('Refused title');
    // No harmful text stands in the tree, so the refusal is recorded as the check would record it.
    recordTextVerdict('Refused title', false);
    await kept(refused);
    await showWindow();
    await menuOf('Orchard');
    pick('maps.rename');
    expect((within(await screen.findByRole('dialog', { name: say('maps.rename') })).getByRole('textbox', { name: say('maps.title_field') }) as HTMLInputElement).value).toBe('Orchard');
    fireEvent.click(within(screen.getByRole('dialog', { name: say('maps.rename') })).getByRole('button', { name: say('delete.cancel') }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: say('maps.rename') })).toBeNull());
    await menuOf(say('maps.untitled'));
    pick('maps.rename');
    expect((within(await screen.findByRole('dialog', { name: say('maps.rename') })).getByRole('textbox', { name: say('maps.title_field') }) as HTMLInputElement).value).toBe('');
  });

  it('says why a title an imported picture holds takes no other, and keeps the title', async () => {
    const fromPicture = workingMap('From a picture');
    fromPicture.imageAttribution = captureImageAttribution(fromPicture);
    const locked = await kept(fromPicture);
    await kept(workingMap('Harbour'));
    await showWindow();
    if (liveTabMap().state().id === locked) throw new Error('the locked map must not be the tab\'s own here');
    await menuOf('From a picture');
    pick('maps.rename');
    const asked = await screen.findByRole('dialog', { name: say('maps.rename') });
    fireEvent.change(within(asked).getByRole('textbox', { name: say('maps.title_field') }), { target: { value: 'Mine now' } });
    await waitFor(() => expect(within(asked).getByRole('alert').textContent).toBe(say('export.attribution_locked')));
    expect((within(asked).getByRole('button', { name: say('maps.rename') }) as HTMLButtonElement).disabled).toBe(true);
    expect(await titleOf(locked)).toBe('From a picture');
  });
});
