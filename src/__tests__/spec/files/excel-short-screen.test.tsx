// @vitest-environment jsdom
/**
 * Excel Terrain on a screen too short to keep the window's buttons apart from its settings: Save and
 * share keeps the sections it has shown, and each section's buttons stand by its own settings.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { ShareWindow } from '../../../ui/chrome/modals/export/ShareWindow';
import { I18nProvider, translateFor } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor } from '../../../state/executor';
import { setStoreState } from '../../_support/store';
import { makeState } from '../../_support/map-state';

const Wrapper = ({ children }: { children: React.ReactNode }) => <I18nProvider>{children}</I18nProvider>;
const en = (key: Parameters<typeof translateFor>[1]) => translateFor('en', key);
const store = () => useEditorStore.getState();

/** Whether `el` stands in a section the window has put away. */
const putAway = (el: Element) => { for (let at: Element | null = el; at; at = at.parentElement) if ((at as HTMLElement).style?.display === 'none') return true; return false; };
/** A phone held upright in a browser with its bars showing: the settings show 228 px of 1026, a row of
 *  one or two buttons is 43 px tall and Excel Terrain's three, one under another, 164. */
const SHOWN = 228, CONTENT = 1026, ROW = 43, STACK = 164;

describe('Excel Terrain on a short screen', () => {
  const stubs: { mockRestore: () => void }[] = [];
  beforeEach(() => {
    localStorage.clear();
    const size = (name: 'offsetHeight' | 'clientHeight' | 'scrollHeight', of: (el: HTMLElement) => number) =>
      stubs.push(vi.spyOn(HTMLElement.prototype, name, 'get').mockImplementation(function (this: HTMLElement) { return putAway(this) ? 0 : of(this); }));
    size('offsetHeight', (el) => (el.hasAttribute('data-window-footer') ? (el.querySelectorAll('button').length > 2 ? STACK : ROW) : 0));
    size('clientHeight', (el) => (el.hasAttribute('data-scroll-viewport') ? SHOWN : 0));
    size('scrollHeight', (el) => (el.hasAttribute('data-scroll-viewport') ? CONTENT : 0));
  });
  afterEach(() => { cleanup(); act(() => { store().setModal('share', false); }); for (const stub of stubs.splice(0)) stub.mockRestore(); });

  spec('FILE-43', 'Excel Terrain opens after Keep working was shown, its buttons at the end of its own settings', () => {
    const state = makeState(128, 128);
    setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en' });
    store().openShare('keep');
    render(<ShareWindow />, { wrapper: Wrapper });
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: en('share.tab_friend') }));
    fireEvent.click(dialog.getByRole('button', { name: en('export.excel_title') }));

    const workbook = dialog.getByRole('button', { name: en('export.excel_button') });
    const settings = dialog.getByRole('button', { name: en('export.excel_title') }).closest('[data-scroll-viewport]')!;
    // Too little of the settings shows beside three buttons, so they join the settings' end.
    expect(settings.contains(workbook)).toBe(true);
    // The map file's buttons stay with the section that was put away.
    for (const footer of screen.getByRole('dialog').querySelectorAll('[data-window-footer]')) {
      if (!footer.contains(workbook)) expect(putAway(footer)).toBe(true);
    }
  });
});
