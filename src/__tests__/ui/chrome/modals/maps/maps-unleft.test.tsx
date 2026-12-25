// @vitest-environment jsdom
/** The Maps window a start stands after two visits that ended on screen without a leave: what it
 *  says of that and the download each readable map's menu then offers. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { spec } from '../../../../_support/spec';
import { tabWorld, type TabWorld } from '../../../../_support/tab-world';
import { storedSave, workingMap } from '../../../../_support/stored-maps';
import { MapsWindow } from '../../../../../ui/chrome/modals/maps/MapsWindow';
import { I18nProvider, translateFor } from '../../../../../i18n/context';
import type { TextKey } from '../../../../../i18n/keys';
import { useEditorStore } from '../../../../../state/store';
import { installEditorSession } from '../../../../../editor/session/install';
import { __setRestoreOffer } from '../../../../../editor/opening/restore';
import { openTabMap } from '../../../../../editor/opening/tab-start';
import { __resetMapsShown, mapsShown } from '../../../../../editor/opening/map-library';
import { autosave } from '../../../../../editor/live/autosave';
import { editorPort } from '../../../../../editor/live/context';
import { __setLiveMaps } from '../../../../../editor/live/tab-map';
import { newMap } from '../../../../../editor/operations';
import { createMapLibrary } from '../../../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../../../io/storage/maps/map-facts';
import { __resetVisitMark } from '../../../../../platform/device/tab/visit-mark';
import { __setPlaceTraits } from '../../../../../platform/host/web-host-place';
import { __resetTextVerdicts, textVerdictKnown } from '../../../../../state/text-check/text-verdicts';
import { __resetTriedMapTitles } from '../../../../../editor/review/background';

const store = () => useEditorStore.getState();
const say = (key: TextKey) => translateFor('en', key);
let backend: MapBackend;
let world: TabWorld;
let stop = (): void => {};

/** The editor started in a new tab whose last `ends` visits ended on screen without a leave, with
 *  the Maps window drawn where the start opened it. */
async function startAfter(ends: number): Promise<void> {
  if (ends > 0) sessionStorage.setItem('petit-planet-visit', String(ends - 1));
  __resetVisitMark();
  __setLiveMaps(createMapLibrary(backend), world.open().ports);
  __resetMapsShown();
  newMap(editorPort, 'hexia');
  stop = installEditorSession({ frameFlashMs: 0 });
  await act(async () => { await openTabMap(); });
  render(<I18nProvider><MapsWindow /></I18nProvider>);
}

async function listed(): Promise<void> {
  await screen.findByRole('list');
  await waitFor(() => expect(mapsShown().maps.every((map) => map.rawTitle === '' || map.unreadable || textVerdictKnown(map.rawTitle.trim()))).toBe(true));
}

/** The words of the menu of the card titled `title`. */
async function menuOf(title: string): Promise<string[]> {
  const card = within(screen.getByRole('list')).getAllByRole('listitem').find((item) => item.textContent?.includes(title))!;
  fireEvent.click(within(card).getByRole('button', { name: say('blueprint.more') }));
  return within(await screen.findByRole('menu')).getAllByRole('menuitem').map((row) => row.textContent ?? '');
}

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  backend = memoryMapBackend();
  world = tabWorld();
  __resetTextVerdicts();
  __resetTriedMapTitles();
  act(() => { useEditorStore.setState({ locale: 'en' }); });
  const state = workingMap('Left yesterday');
  expect((await createMapLibrary(backend).create(storedSave(state), mapFacts(state))).how).toBe('stored');
});
afterEach(() => {
  cleanup();
  stop();
  stop = () => {};
  autosave.clear();
  __setRestoreOffer(null);
  __setLiveMaps();
  __resetMapsShown();
  __resetVisitMark();
  act(() => { store().setModal('maps', false); });
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('the Maps window a start opens after two visits that ended without a leave', () => {
  spec('FILE-61', 'says what the start found and what can be done', async () => {
    await startAfter(2);
    expect(store().modals.maps).toBe(true);
    await listed();
    expect(screen.getByTestId('maps-unleft-note').textContent).toBe(say('maps.unleft_note'));
  });

  spec('FILE-61', 'offers the download in the menu of a map it can read', async () => {
    await startAfter(2);
    await listed();
    expect(await menuOf('Left yesterday')).toContain(say('maps.download'));
  });

  spec('FILE-61', 'names no download where no file reaches the player, and the menu has none', async () => {
    __setPlaceTraits({ downloads: 'never', pictureCopy: true, textCopy: true });
    try {
      await startAfter(2);
      await listed();
      const note = screen.getByTestId('maps-unleft-note').textContent ?? '';
      expect(note).toBe(say('maps.unleft_note'));
      expect(note).not.toContain(say('maps.download'));
      expect(await menuOf('Left yesterday')).not.toContain(say('maps.download'));
    } finally {
      __setPlaceTraits(null);
    }
  });

  spec('FILE-61', 'says nothing of it and offers no such download on any other start', async () => {
    await startAfter(0);
    act(() => { store().setModal('maps', true); });
    await listed();
    expect(screen.queryByTestId('maps-unleft-note')).toBeNull();
    expect(await menuOf('Left yesterday')).not.toContain(say('maps.download'));
  });
});
