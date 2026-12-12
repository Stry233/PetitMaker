// @vitest-environment jsdom
/**
 * The picture export's remembered choices: Save and share opens the picture at the size last chosen there.
 */
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { ShareWindow } from '../../../ui/chrome/modals/export/ShareWindow';
import { I18nProvider, translateFor } from '../../../i18n/context';
import { RESOLUTION_KEYS, type ResolutionKey } from '../../../io/export/facts';
import { useEditorStore } from '../../../state/store';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor } from '../../../state/executor';
import { setStoreState } from '../../_support/store';
import { makeState } from '../../_support/map-state';

const Wrapper = ({ children }: { children: React.ReactNode }) => <I18nProvider>{children}</I18nProvider>;

/** Opens Save and share at For a friend, as a new visit to the page would. */
function openPicture() {
  cleanup();
  const state = makeState(8, 8);
  setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en' });
  useEditorStore.getState().openShare('friend');
  render(<ShareWindow />, { wrapper: Wrapper });
}

const size = (key: ResolutionKey) => screen.getByRole('button', { name: translateFor('en', `export.res_${key}`) });
const chosenSize = () => RESOLUTION_KEYS.filter((key) => size(key).getAttribute('aria-pressed') === 'true');

describe('the picture export remembers its size', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { cleanup(); });

  spec('FILE-37', 'opens at the size last chosen', () => {
    openPicture();
    expect(chosenSize()).toEqual(['standard']);
    fireEvent.click(size('high'));
    openPicture();
    expect(chosenSize()).toEqual(['high']);
  });

  spec('FILE-37', 'opens at the size last chosen when it is the size the window opened at', () => {
    openPicture();
    fireEvent.click(size('high'));
    openPicture();
    fireEvent.click(size('compact'));
    fireEvent.click(size('high'));
    openPicture();
    expect(chosenSize()).toEqual(['high']);

    fireEvent.click(size('original'));
    fireEvent.click(size('standard'));
    openPicture();
    expect(chosenSize()).toEqual(['standard']);
  });
});
