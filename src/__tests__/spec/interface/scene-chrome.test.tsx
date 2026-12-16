// @vitest-environment jsdom
/** What the frame shows while a walking view of the 3D map is on: the modes, the assistant and an
 *  open shelf stand away, and come back as they stood. */
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { setStoreState } from '../../_support/store';
import { newMap } from '../../../editor/operations/map';
import { editorPort } from '../../../editor/live/context';
import { I18nProvider, translate } from '../../../i18n/context';
import { useKeybinds } from '../../../state/keymap/store';
import { useEditorStore } from '../../../state/store';
import { Shell } from '../../../ui/shell/Shell';
import { handWebSurfaces } from '../../_support/frame-surfaces';

handWebSurfaces();

const store = () => useEditorStore.getState();
const modes = (): HTMLElement | null => screen.queryByRole('group', { name: translate('mode.deck') });
const viewButton = (view: 'free' | 'photo' | 'play' | 'build'): HTMLElement | null =>
  screen.queryByRole('button', { name: translate('scene.view_shown', { view: translate(`scene.view.${view}`) }) });
const go = (view: 'free' | 'photo' | 'play' | 'build'): void => act(() => { store().setSceneView(view); });

beforeEach(() => {
  localStorage.clear();
  setStoreState({ locale: 'en' });
  newMap(editorPort, 'hexia');
  store().setTourRunning(false);
  store().setAssistantOpen(false);
  store().setViewMode('3d');
  store().setEditMode({ mode: 'road' });
});

afterEach(() => {
  useKeybinds.getState().resetAll();
  cleanup();
});

describe('the frame in a walking view', () => {
  spec('UI-120', 'the photo and the play view put the mode row away and keep the view button, and the free and the build view show the row with the same mode open', () => {
    render(<Shell><div data-testid="map-views" /></Shell>, { wrapper: ({ children }) => <I18nProvider>{children}</I18nProvider> });
    expect(modes()).not.toBeNull();
    for (const view of ['photo', 'play'] as const) {
      go(view);
      expect(modes(), view).toBeNull();
      expect(viewButton(view), view).not.toBeNull();
      expect(store().editMode.mode, view).toBe('road');
    }
    for (const view of ['build', 'free'] as const) {
      go(view);
      expect(modes(), view).not.toBeNull();
      expect(store().editMode.mode, view).toBe('road');
    }
  });
});
