// @vitest-environment jsdom
/** The upright mode row brings the open mode's tile into view when the mode opens, and otherwise
 *  stays where a finger scrolled it while the frame re-plans around it. */
import { afterEach, beforeEach, expect } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { resetStore, setStoreState } from '../../_support/store';
import { I18nProvider } from '../../../i18n/context';
import { InputModeProvider } from '../../../ui/design/input-mode';
import { FrameLayoutProvider } from '../../../ui/shell/frame-layout';
import { ModeRow, type ChromeSwap } from '../../../ui/shell/controls/ModeRow';
import { MODES } from '../../../ui/shell/frame';
import { spec } from '../../_support/spec';

function resizeTo(width: number, height: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
  window.dispatchEvent(new Event('resize'));
}

const upright = ({ children }: { children: ReactNode }) => (
  <InputModeProvider inputMode="touch" shape="portrait"><I18nProvider><FrameLayoutProvider>{children}</FrameLayoutProvider></I18nProvider></InputModeProvider>
);

beforeEach(() => { resetStore(); setStoreState({ locale: 'en', inputMode: 'touch', layoutShape: 'portrait', uiZoom: 1.45 }); });
afterEach(() => { cleanup(); resizeTo(1024, 768); });

spec('UI-86', 'keeps a hand-scrolled upright mode row where the finger left it when the frame re-plans', () => {
  resizeTo(390, 844);
  render(<ModeRow modes={MODES} mode="blueprint" swap={{} as ChromeSwap} onPick={() => {}} />, { wrapper: upright });
  const row = screen.getByRole('group', { name: 'Modes' });
  expect(row.style.overflowX, 'the row scrolls sideways').toBe('auto');
  row.scrollLeft = 40;
  // The window's height alone changes, as the open panel's does when its handle is dragged: the row's
  // own box is the same width.
  act(() => resizeTo(390, 800));
  expect(row.scrollLeft, 'the row stays where it was scrolled').toBe(40);
});

spec('UI-86', 'keeps a hand-scrolled upright mode row where the finger left it when the frame draws its modes afresh', () => {
  resizeTo(390, 844);
  const swap = {} as ChromeSwap;
  const pick = () => {};
  // The frame builds its mode list on every render, as opening the menu or latching multi-select redraws it.
  const { rerender } = render(<ModeRow modes={[...MODES]} mode="blueprint" swap={swap} onPick={pick} />, { wrapper: upright });
  const row = screen.getByRole('group', { name: 'Modes' });
  row.scrollLeft = 40;
  rerender(<ModeRow modes={[...MODES]} mode="blueprint" swap={swap} onPick={pick} />);
  expect(row.scrollLeft, 'the row stays where it was scrolled').toBe(40);
});
