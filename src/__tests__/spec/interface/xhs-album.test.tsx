// @vitest-environment jsdom
/**
 * The Xiaohongshu package's Save to album, through the share window, against a `window.xhs` double:
 * the first press readies the picture and the album takes it only from the next press.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';

vi.hoisted(() => { Object.assign(globalThis, { __PETIT_LITE__: true, __PETIT_LITE_HOST__: 'xhs' }); });
// The Xiaohongshu build's alias, as `scripts/edition-build.mts` applies it.
vi.mock('../../../platform/host/host-bridge', () => import('../../../platform/host/host-bridge-xhs'));
vi.mock('../../../pipelines/moderation/text/run/reviewer', () => import('../../../pipelines/moderation/text/run/reviewer-lite'));
// The acknowledgement's few seconds and the composition's canvas work are another requirement's.
vi.mock('../../../ui/chrome/modals/review/ExportNotice', () => ({
  useExportNotice: () => ({ request: async () => true, notice: null }),
}));
vi.mock('../../../io/export/run/run-image-export', () => ({ runImageExport: vi.fn() }));
vi.mock('../../../view/map2d/PixiCanvas', () => ({ PixiCanvas: () => null }));

import { spec } from '../../_support/spec';
import { I18nProvider } from '../../../i18n/context';
import { translateFor } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { setStoreState } from '../../_support/store';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor } from '../../../state/executor';
import { openSave } from '../../../io/save/open-save';
import { getMapTemplate } from '../../../config/maps';
import { runImageExport } from '../../../io/export/run/run-image-export';
import { LiteShareWindow } from '../../../ui/lite/LiteShareWindow';
// The package's classic script that holds the album write, as the entry page loads it ahead of the app.
import '../../../lite/album-tap.js';

const SAVE = translateFor('en', 'lite.save_album');
const TAP = translateFor('en', 'export.tap_to_save');

function installXhs() {
  const miniTool = {
    writeTempFile: vi.fn(async (_options: { data: string }) => ({ filePath: '/tmp/map.png', errMsg: 'writeTempFile:ok' })),
    saveImageToPhotosAlbum: vi.fn(async (_options: { filePath: string }) => ({ errMsg: 'saveImageToPhotosAlbum:ok' })),
  };
  window.xhs = { miniTool };
  return miniTool;
}

function seedMap() {
  const raw = readFileSync('src/__tests__/fixtures/saves/petit-planet-hexia-1782022830197.json', 'utf8');
  const state = openSave(raw, getMapTemplate('hexia'));
  setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en' });
}

const Wrapper = ({ children }: { children: React.ReactNode }) => <I18nProvider>{children}</I18nProvider>;

const pressWhenReady = async (name: string) => {
  const button = await screen.findByRole('button', { name }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
};

beforeEach(() => {
  localStorage.clear();
  vi.mocked(runImageExport).mockReset();
  vi.mocked(runImageExport).mockResolvedValue({ status: 'done', blob: new Blob([new Uint8Array(1000)], { type: 'image/png' }), carriesCode: false, codeTooSmall: false, codeNotice: null });
});
afterEach(() => {
  cleanup();
  delete window.xhs;
  useEditorStore.getState().setModal('share', false);
});

describe('saving the picture to the Xiaohongshu album', () => {
  spec('UI-25', 'readies the picture on the first press and saves it on the next', async () => {
    const xhs = installXhs();
    seedMap();
    render(<LiteShareWindow />, { wrapper: Wrapper });
    act(() => { useEditorStore.getState().setModal('share', true); });
    await pressWhenReady(SAVE);
    await screen.findByRole('button', { name: TAP });
    expect(xhs.writeTempFile).toHaveBeenCalledTimes(1);
    expect(xhs.saveImageToPhotosAlbum).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: TAP }));
    await waitFor(() => expect(xhs.saveImageToPhotosAlbum).toHaveBeenCalledWith({ filePath: '/tmp/map.png' }));
    await waitFor(() => expect(useEditorStore.getState().modals.share).toBe(false));
  });

  spec('UI-25', 'saves nothing when the window closes before the second press', async () => {
    const xhs = installXhs();
    seedMap();
    render(<LiteShareWindow />, { wrapper: Wrapper });
    act(() => { useEditorStore.getState().setModal('share', true); });
    await pressWhenReady(SAVE);
    const tap = await screen.findByRole('button', { name: TAP });
    act(() => { useEditorStore.getState().setModal('share', false); });
    await waitFor(() => expect(screen.queryByRole('button', { name: TAP })).toBeNull());
    fireEvent.click(tap);
    expect(xhs.saveImageToPhotosAlbum).not.toHaveBeenCalled();
  });

  spec('UI-25', 'lets a readied picture go when a choice changes, and offers the save again', async () => {
    const xhs = installXhs();
    seedMap();
    render(<LiteShareWindow />, { wrapper: Wrapper });
    act(() => { useEditorStore.getState().setModal('share', true); });
    await pressWhenReady(SAVE);
    const tap = await screen.findByRole('button', { name: TAP });
    fireEvent.click(screen.getByRole('button', { name: translateFor('en', 'export.preset_plain') }));
    await screen.findByRole('button', { name: SAVE });
    expect(screen.queryByRole('button', { name: TAP })).toBeNull();
    fireEvent.click(tap);
    expect(xhs.saveImageToPhotosAlbum).not.toHaveBeenCalled();
    expect(useEditorStore.getState().modals.share).toBe(true);
  });
});
