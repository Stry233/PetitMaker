// @vitest-environment jsdom
/** The edition that writes no files and downloads nothing offers no Share in Blueprint: not in the
 *  explorer's head, not in a folder's or a card's menu, and `blueprints.share` opens no window. */
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';

vi.mock('../../../platform/build/edition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/build/edition')>()),
  SUPPORTS_JSON_FILES: false,
  SUPPORTS_DOWNLOADS: false,
}));

import { spec } from '../../_support/spec';
import type { BlueprintRecord } from '../../../io/blueprint';
import { I18nProvider } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { runCommand } from '../../../editor/commands/run';
import { setReducedMotion, __resetMotionState } from '../../../platform/channels/motion-state';
import { InputModeProvider } from '../../../ui/design/input-mode';
import { FrameLayoutProvider } from '../../../ui/shell/frame-layout';
import { BlueprintShelf } from '../../../ui/shell/bars/blueprint/BlueprintShelf';
import { blueprintEditor, open, scene } from './_blueprints';

const { lib } = blueprintEditor();

const BODY = { w: 3, h: 2, cells: Array(12).fill(null), objects: [] } as unknown as BlueprintRecord['body'];
const record = (id: string, name: string, folder: string | null, savedAt: number): BlueprintRecord => ({
  id, name, folder, author: null, origin: null, savedAt, appVersion: '0', body: BODY, thumbs: { flat: '', lifted: '' },
});

beforeEach(async () => {
  open(scene().w);
  await lib().save(record('a', 'Harbour', 'Docks', 2));
  await lib().save(record('b', 'Pier', 'Docks', 1));
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
  document.elementFromPoint = (() => null) as typeof document.elementFromPoint;
  setReducedMotion(true);
});

afterEach(() => {
  cleanup();
  delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  __resetMotionState();
});

spec('BLUE-11', 'the edition that writes no files offers no Share anywhere in Blueprint', async () => {
  useEditorStore.setState({ locale: 'en' });
  render(
    <MotionConfig reducedMotion="always">
      <InputModeProvider inputMode="pc" shape="landscape">
        <I18nProvider><FrameLayoutProvider><BlueprintShelf /></FrameLayoutProvider></I18nProvider>
      </InputModeProvider>
    </MotionConfig>,
  );
  act(() => { useEditorStore.getState().setBlueprintUi({ folder: 'Docks', selected: [] }); });
  act(() => { fireEvent.click(screen.getByTestId('shell-blueprint-unfold')); });
  expect(screen.queryByTestId('shell-blueprint-share')).toBeNull();
  expect(screen.queryByRole('button', { name: /^Share/ })).toBeNull();

  fireEvent.contextMenu(within(screen.getByTestId('blueprint-explorer-cards')).getByRole('button', { name: 'Harbour' }));
  const menu = await screen.findByRole('menu');
  expect(within(menu).queryByRole('menuitem', { name: 'Share' })).toBeNull();
  expect(within(menu).getByRole('menuitem', { name: 'Delete' })).toBeTruthy();

  expect(await runCommand('blueprints.share', { folder: 'Docks' })).toMatchObject({ ok: false });
  expect(useEditorStore.getState().modals.blueprintShare).toBe(false);
});
