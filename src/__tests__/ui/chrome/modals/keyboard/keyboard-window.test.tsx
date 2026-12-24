// @vitest-environment jsdom
/**
 * The keyboard window's round trip: record a chord, export the keymap, reset, import the file back.
 * The codec itself is covered in `state/keymap/presets.test.ts`.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';

const downloaded: Blob[] = [];
vi.mock('../../../../../io/export/download', async (original) => ({
  ...await original<typeof import('../../../../../io/export/download')>(),
  downloadBlob: (blob: Blob) => { downloaded.push(blob); },
  downloadJSON: (json: string) => { downloaded.push(new Blob([json], { type: 'application/json' })); },
}));

// jsdom's Blob has no `text()`, which both Export and Import use; FileReader backs it here.
if (typeof Blob.prototype.text !== 'function') {
  Object.defineProperty(Blob.prototype, 'text', {
    configurable: true,
    value(this: Blob) {
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(this);
      });
    },
  });
}

import { KeyboardModal } from '../../../../../ui/chrome/modals/keyboard/KeyboardModal';
import { readPref } from '../../../../../platform/storage/prefs';
import { rowsForLayout, comboFor, prettyLayoutCombo } from '../../../../../ui/chrome/modals/keyboard/layout';
import { comboFromEvent } from '../../../../../platform/input/combo';
import { ShortcutManager } from '../../../../../platform/input/shortcut-manager';
import { boardZoomFor } from '../../../../../ui/chrome/modals/keyboard/BoardHBar';
import { I18nProvider } from '../../../../../i18n/context';
import { useKeybinds } from '../../../../../state/keymap/store';
import { effectiveCombo, matchesUiZoomCombo } from '../../../../../state/keymap/resolve';
import { useEditorStore } from '../../../../../state/store';
import { TOOLBAR_CONTEXTS } from '../../../../../state/keymap/toolbar';
import { setStoreState } from '../../../../_support/store';

/** A command with a default chord, so "back to default" and "the imported override" differ. */
const COMMAND = 'tool.brush';
const CHORD = 'j';

function renderWindow() {
  return render(
    <I18nProvider>
      <KeyboardModal open onClose={() => {}} />
    </I18nProvider>,
  );
}

beforeEach(() => {
  downloaded.length = 0;
  useEditorStore.getState().setKeyboardLayout('qwerty');
  setStoreState({ locale: 'en', annotationTool: 'zone', annotationDraft: null, annotationDiscardAction: null });
  useEditorStore.getState().setEditMode({ mode: 'mountain', arm: { kind: 'brush' } });
  act(() => { useKeybinds.getState().resetAll(); });
});

afterEach(() => {
  cleanup();
  act(() => { useKeybinds.getState().resetAll(); });
});

describe('the keyboard window', () => {
  it('changes and remembers the layout while keeping commands in physical positions', async () => {
    const { baseElement, unmount } = renderWindow();
    const keysWithLegend = (legend: string) => [...baseElement.querySelectorAll<HTMLElement>('#kbd-region [title]')]
      .filter((key) => !key.closest('[data-testid="keyboard-transition"]') && key.querySelector(':scope > span')?.textContent === legend);
    const vBefore = keysWithLegend('V')[0];
    const rightShiftBefore = keysWithLegend('Shift')[1];
    expect(vBefore).toBeTruthy();
    expect(rightShiftBefore).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /QWERTY/ }));
    expect((await screen.findByRole('menu', { name: 'Keyboard Shortcuts' })).querySelectorAll('[role="menuitemradio"]')).toHaveLength(3);
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'AZERTY (FR)' }));
    expect(readPref('keyboardLayout')).toBe('azerty');
    // Inserting the ISO key must not recycle V or remount the right Shift as another keycap.
    expect(keysWithLegend('V')[0]).toBe(vBefore);
    expect(keysWithLegend('Shift')[1]).toBe(rightShiftBefore);
    // The transition includes changed punctuation and digits as well as moving letters.
    expect(screen.getByTestId('keyboard-transition').textContent).toContain('& 1');
    expect(screen.getByTestId('keyboard-transition').textContent).toContain('²');
    // Moving copies paint their category color immediately, before any animation frame.
    const travellingPan = screen.getByTestId('keyboard-transition').querySelector<HTMLElement>('[title="Pan up"]');
    expect(travellingPan?.style.backgroundColor).toBeTruthy();
    const up = [...baseElement.querySelectorAll<HTMLElement>('#kbd-region [title]')].find((key) => key.title === 'Pan up');
    expect(up?.textContent).toContain('Z');
    expect(prettyLayoutCombo('ctrl+z', 'azerty')).toBe('Ctrl W');
    unmount();
    renderWindow();
    expect(screen.getByRole('button', { name: /AZERTY/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /AZERTY/ }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'QWERTZ (DE)' }));
    expect(readPref('keyboardLayout')).toBe('qwertz');
    expect(screen.getByRole('button', { name: /QWERTZ/ })).toBeTruthy();
  });

  it.each(['AZERTY (FR)', 'QWERTZ (DE)'])('keeps unchanged V and Shift keycaps when switching to %s', async (layout) => {
    const { baseElement } = renderWindow();
    const keycaps = (legend: string) => [...baseElement.querySelectorAll<HTMLElement>('#kbd-region [title]')]
      .filter((key) => !key.closest('[data-testid="keyboard-transition"]') && key.querySelector(':scope > span')?.textContent === legend);
    const v = keycaps('V')[0];
    const shifts = keycaps('Shift');
    expect(v).toBeTruthy();
    expect(shifts).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /QWERTY/ }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: layout }));
    expect(keycaps('V')[0]).toBe(v);
    expect(keycaps('Shift')).toEqual(shifts);
  });

  it('maps AZERTY and QWERTZ legends and events to the same physical shortcuts', () => {
    const base = { ctrl: false, alt: false, shift: false };
    const fr = rowsForLayout('azerty');
    const de = rowsForLayout('qwertz');
    expect(fr[2]![2]!.label).toBe('Z');
    expect(comboFor(fr[2]![2]!, base)).toBe('w');
    expect(de[2]![6]!.label).toBe('Z');
    expect(comboFor(de[2]![6]!, base)).toBe('y');
    expect(comboFor(fr[4]![1]!, base)).toBe('intlbackslash');
    // The ISO Enter draws as an inverted L: an unlabeled 1.5u arm on the upper row's right edge,
    // above the labeled 1.25u stem on the home row; combos still resolve to the stem's legend.
    expect(fr[2]!.at(-1)).toMatchObject({ base: 'enter', label: '', w: 1.5 });
    expect(fr[3]!.at(-1)).toMatchObject({ base: 'enter', label: 'Enter', w: 1.25 });
    expect(prettyLayoutCombo('enter', 'azerty')).toBe('Enter');
    const handler = vi.fn();
    const manager = new ShortcutManager();
    manager.register('w', handler);
    for (const key of ['w', 'z']) {
      const event = new KeyboardEvent('keydown', { key, code: 'KeyW' });
      expect(comboFromEvent(event)).toBe('w');
      manager.handleKeyDown(event);
    }
    expect(handler).toHaveBeenCalledTimes(2);
    expect(comboFromEvent(new KeyboardEvent('keydown', { key: 'Dead', code: 'BracketLeft' }))).toBe('[');
    expect(comboFromEvent(new KeyboardEvent('keydown', { key: '1', code: 'Digit1', shiftKey: true }))).toBe('shift+!');
    expect(matchesUiZoomCombo('ctrl+=', new KeyboardEvent('keydown', { key: 'Dead', code: 'Equal', ctrlKey: true }))).toBe(true);
  });

  it('follows the active toolbar automatically', () => {
    const { baseElement: container } = renderWindow();
    expect(screen.queryByRole('combobox')).toBeNull();
    const key = (title: string) => [...container.querySelectorAll<HTMLElement>('#kbd-region [title]')].find(keycap => keycap.title === title);
    expect(key('Brush shape')?.textContent).toContain('5');
    act(() => useEditorStore.getState().setEditMode({ mode: 'annotate' }));
    expect(key('Brush shape')?.textContent).toContain('6');
    expect(key('Measure')?.textContent).toContain('5');
    expect(key('Font size')?.textContent).toContain('Q');
    act(() => useEditorStore.getState().setAnnotationTool('route'));
    expect(key('Line style')?.textContent).toContain('Q');
  });

  it.each(['mountain', 'annotate'] as const)('records one Brush binding for every toolbar from %s', async mode => {
    useEditorStore.getState().setEditMode({ mode });
    renderWindow();
    fireEvent.change(screen.getByPlaceholderText('Search commands'), { target: { value: 'brush' } });
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /^Brush 1/ }));
    fireEvent.click(screen.getByText('Record'));
    expect(useKeybinds.getState().recording).toBe(true);
    fireEvent.keyDown(window, { key: CHORD });

    await waitFor(() => expect(useKeybinds.getState().overrides[COMMAND]).toBe(CHORD));
    expect(useKeybinds.getState().recording).toBe(false);
    for (const toolbar of TOOLBAR_CONTEXTS) expect(effectiveCombo(useKeybinds.getState().overrides, COMMAND, toolbar)).toBe(CHORD);
  });

  it('moves both bindings through the layout transition when recording an occupied key', async () => {
    const { baseElement } = renderWindow();
    const realKey = (title: string) => [...baseElement.querySelectorAll<HTMLElement>(`#kbd-region [title="${title}"]`)]
      .find((key) => !key.closest('[data-testid="keyboard-transition"]'));
    fireEvent.click(realKey('Pan left')!);
    fireEvent.click(screen.getByText('Record'));
    fireEvent.keyDown(window, { key: 'q', code: 'KeyQ' });

    const transition = screen.getByTestId('keyboard-transition');
    const legends = (title: string) => [...transition.querySelectorAll(`[title="${title}"] > span`)].map((span) => span.textContent);
    expect(legends('Pan left')).toEqual(['A', 'Q']);
    expect(legends('Auto Trim')).toEqual(['Q', 'A']);
    expect(realKey('Pan left')?.style.opacity).toBe('0');
    await waitFor(() => expect(transition.children).toHaveLength(0));
    expect(realKey('Pan left')?.querySelector(':scope > span')?.textContent).toBe('Q');
    expect(realKey('Auto Trim')?.querySelector(':scope > span')?.textContent).toBe('A');
  });

  it('moves a recorded chord to the numpad on its modifier layer', () => {
    const { baseElement } = renderWindow();
    fireEvent.click(baseElement.querySelector('#kbd-region [title="Brush"]')!);
    fireEvent.click(screen.getByText('Record'));
    fireEvent.keyDown(window, { key: '1', code: 'Numpad1', ctrlKey: true });

    const transition = screen.getByTestId('keyboard-transition');
    const legends = [...transition.querySelectorAll('[title="Brush"] > span')].map((span) => span.textContent);
    expect(legends).toEqual(['1', '1']);
    expect(transition.children).toHaveLength(1);
    expect(screen.getByText('Ctrl Num 1')).toBeTruthy();
  });

  it('carries that rebind out through Export and back in through Import', async () => {
    const { baseElement: container } = renderWindow();
    act(() => { useKeybinds.getState().rebind(COMMAND, CHORD); });
    expect(effectiveCombo(useKeybinds.getState().overrides, COMMAND)).toBe(CHORD);

    fireEvent.click(screen.getByText('Export'));
    const [blob] = downloaded;
    expect(downloaded).toHaveLength(1);
    const json = await blob!.text();
    expect(JSON.parse(json).binds[COMMAND]).toBe(CHORD);

    act(() => { useKeybinds.getState().resetAll(); });
    expect(useKeybinds.getState().overrides[COMMAND]).toBeUndefined();

    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File([json], 'petitmaker-keybinds.json', { type: 'application/json' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(effectiveCombo(useKeybinds.getState().overrides, COMMAND)).toBe(CHORD));
  });

  it('refuses a malformed file and leaves the keymap alone', async () => {
    const { baseElement: container } = renderWindow();
    act(() => { useKeybinds.getState().rebind(COMMAND, CHORD); });

    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File(['{nope'], 'x.json', { type: 'application/json' })] } });

    await waitFor(() => expect(useKeybinds.getState().overrides[COMMAND]).toBe(CHORD));
  });
});

describe('the keyboard window on a small screen', () => {
  it('[UI-70] finds a command by its name whatever the case, accents and character width', () => {
    renderWindow();
    const field = screen.getByPlaceholderText('Search commands');
    const found = (query: string) => {
      fireEvent.change(field, { target: { value: query } });
      return [...screen.queryAllByRole('menuitem'), ...screen.queryAllByRole('menuitemradio')].map((item) => item.textContent);
    };
    const plain = found('undo');
    expect(plain.length).toBeGreaterThan(0);
    expect(found('ＵＮＤÓ')).toEqual(plain);
  });

  it('offers a close button of its own, since a phone has no Escape and little backdrop', () => {
    const onClose = vi.fn();
    render(<I18nProvider><KeyboardModal open onClose={onClose} /></I18nProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('scales the board down to the region before letting it scroll', () => {
    expect(boardZoomFor(2000, 1494)).toBe(1);
    expect(boardZoomFor(1414, 1494)).toBeCloseTo(1414 / 1494, 6);
    expect(boardZoomFor(600, 1494)).toBe(0.75);
    expect(boardZoomFor(0, 1494)).toBe(1);
    expect(boardZoomFor(2000, 1494, 285, 334)).toBeCloseTo(285 / 334, 6);
    expect(boardZoomFor(1414, 1494, 400, 334)).toBeCloseTo(1414 / 1494, 6);
  });
});
