// @vitest-environment jsdom
/**
 * A map link the page arrived with is offered through the import confirmation only once the
 * tab's own map has arrived.
 */
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';

const link = { arriving: vi.fn<() => string | null>() };

import { getMapTemplate } from '../../../../../config/maps';
import { createGridState } from '../../../../../core/model/planet/template';
import { newMap } from '../../../../../editor/operations';
import { editorPort } from '../../../../../editor/live/context';
import { planetNaming } from '../../../../../editor/planet/planet-names';
import { __setRestoreOffer, declineRestoreOffer } from '../../../../../editor/opening/restore';
import { I18nProvider } from '../../../../../i18n/context';
import { exportableState } from '../../../../../io/export/exportable';
import { CURRENT_VERSION } from '../../../../../io/save/format';
import { mapLinkCode, mapLinkFor } from '../../../../../io/share';
import type { RestoredAutosave } from '../../../../../io/storage/stored-save';
import { useEditorStore } from '../../../../../state/store';
import { LinkImport } from '../../../../../ui/chrome/modals/import/LinkImport';
import { setStoreState } from '../../../../_support/store';

const SAVED = { state: {} } as RestoredAutosave;

/** Stands the offer as the start of a browser that keeps one map does, in a layout effect of the mount the confirmation shares. */
function OfferPage() {
  useLayoutEffect(() => { __setRestoreOffer(SAVED); }, []);
  return <MotionConfig reducedMotion="always"><I18nProvider><LinkImport arriving={link.arriving} /></I18nProvider></MotionConfig>;
}

/** Starts the reading of the tab's stored map as the live shell does, in a layout effect of the mount the confirmation shares. */
function Page() {
  useLayoutEffect(() => { useEditorStore.getState().setMapArriving(true); }, []);
  return <MotionConfig reducedMotion="always"><I18nProvider><LinkImport arriving={link.arriving} /></I18nProvider></MotionConfig>;
}

beforeEach(async () => {
  newMap(editorPort, 'hexia');
  setStoreState({ locale: 'en' });
  const state = exportableState(createGridState(getMapTemplate('hexia')), planetNaming('en'));
  const path = await mapLinkFor('/toy', state, null, { appVersion: 'test', saveVersion: CURRENT_VERSION, createdAt: '2026-01-01T00:00:00.000Z' });
  link.arriving.mockReset();
  link.arriving.mockReturnValue(mapLinkCode(new URL(path!, 'https://example.test').search));
});
afterEach(() => { cleanup(); __setRestoreOffer(null); useEditorStore.getState().setMapArriving(false); });

it('asks about the linked map after the saved-session question, and installs it on Import', async () => {
  render(<OfferPage />);
  expect(link.arriving).not.toHaveBeenCalled();
  expect(screen.queryByText('Import this map?')).toBeNull();
  act(() => { declineRestoreOffer(); });
  expect(await screen.findByText('Import this map?')).toBeTruthy();
  const before = useEditorStore.getState().gridState;
  fireEvent.click(screen.getByRole('button', { name: 'Import' }));
  expect(useEditorStore.getState().gridState).not.toBe(before);
  expect(link.arriving).toHaveBeenCalledTimes(1);
});

it('asks about the linked map once the tab\'s stored map has been read, and installs it on Import', async () => {
  render(<Page />);
  expect(link.arriving).not.toHaveBeenCalled();
  expect(screen.queryByText('Import this map?')).toBeNull();
  act(() => { useEditorStore.getState().setMapArriving(false); });
  expect(await screen.findByText('Import this map?')).toBeTruthy();
  const before = useEditorStore.getState().gridState;
  fireEvent.click(screen.getByRole('button', { name: 'Import' }));
  expect(useEditorStore.getState().gridState).not.toBe(before);
  expect(link.arriving).toHaveBeenCalledTimes(1);
});

it('[FILE-58] reads a link pasted over the open page\'s address, which only changes its fragment', async () => {
  const code = link.arriving();
  link.arriving.mockReset();
  link.arriving.mockReturnValue(null);
  render(<Page />);
  act(() => { useEditorStore.getState().setMapArriving(false); });
  expect(screen.queryByText('Import this map?')).toBeNull();
  link.arriving.mockReturnValue(code);
  act(() => { window.dispatchEvent(new Event('hashchange')); });
  expect(await screen.findByText('Import this map?')).toBeTruthy();
});
