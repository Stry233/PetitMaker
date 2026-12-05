// @vitest-environment jsdom
/**
 * The picture export's remembered choices: Save and share opens the picture at the size last chosen there.
 */
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { ShareWindow } from '../../../ui/chrome/modals/export/ShareWindow';
import { I18nProvider } from '../../../i18n/context';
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

const size = (name: string) => screen.getByRole('button', { name });
const chosenSize = () => ['Compact', 'Standard', 'High', 'Native'].filter((name) => size(name).getAttribute('aria-pressed') === 'true');

describe('the picture export remembers its size', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { cleanup(); });

  spec('FILE-37', 'opens at the size last chosen', () => {
    openPicture();
    expect(chosenSize()).toEqual(['Standard']);
    fireEvent.click(size('High'));
    openPicture();
    expect(chosenSize()).toEqual(['High']);
  });

  spec('FILE-37', 'opens at the size last chosen when it is the size the window opened at', () => {
    openPicture();
    fireEvent.click(size('High'));
    openPicture();
    fireEvent.click(size('Compact'));
    fireEvent.click(size('High'));
    openPicture();
    expect(chosenSize()).toEqual(['High']);

    fireEvent.click(size('Native'));
    fireEvent.click(size('Standard'));
    openPicture();
    expect(chosenSize()).toEqual(['Standard']);
  });
});
