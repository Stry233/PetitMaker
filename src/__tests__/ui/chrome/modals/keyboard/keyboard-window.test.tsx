// @vitest-environment jsdom
/**
 * The keyboard window's round trip: record a chord, export the keymap, reset, import the file back.
 * The codec itself is covered in `state/keymap/presets.test.ts`.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';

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
import { boardZoomFor } from '../../../../../ui/chrome/modals/keyboard/BoardHBar';
import { I18nProvider, translateFor } from '../../../../../i18n/context';
import type { TextKey } from '../../../../../i18n/keys';
import { useKeybinds } from '../../../../../state/keymap/store';
import { effectiveCombo } from '../../../../../state/keymap/resolve';
import { useEditorStore } from '../../../../../state/store';
import { TOOLBAR_CONTEXTS } from '../../../../../state/keymap/toolbar';
import { setStoreState } from '../../../../_support/store';

const say = (key: TextKey, params?: Record<string, string>): string => translateFor('en', key, params as never);
const PAN_LEFT = 'camera.pan_left';
const AUTO_TRIM = 'tool.option_cycle';
/** A drawn key, by the letter engraved on it. */
const keycap = (glyph: string): HTMLElement => within(document.getElementById('kbd-region')!).getByText(glyph, { exact: true }).parentElement!;
/** The command a drawn key carries, as its tooltip names it; none for a blank key. */
const onKey = (glyph: string): string => keycap(glyph).title;
const keyOf = (id: string): string | null => effectiveCombo(useKeybinds.getState().overrides, id, 'terrain');
const record = (key: string, modifiers: Partial<Pick<KeyboardEventInit, 'ctrlKey' | 'altKey' | 'shiftKey'>> = {}): void => {
  fireEvent.click(screen.getByRole('button', { name: say('kbd.record') }));
  fireEvent.keyDown(window, { key, ...modifiers });
};
/** The search a blank key's press puts in the row, and the commands its list offers, in order. */
const chooser = (key: string): HTMLElement => screen.getByRole('searchbox', { name: say('kbd.choose_for', { key }) });
const offered = (): string[] => [...screen.queryAllByRole('menuitem'), ...screen.queryAllByRole('menuitemradio')].map((row) => row.textContent ?? '');
const choose = async (name: string): Promise<void> => {
  fireEvent.click((await screen.findAllByRole('menuitemradio')).find((row) => row.textContent?.startsWith(name))!);
};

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
  setStoreState({ locale: 'en', annotationTool: 'zone', annotationDraft: null, annotationDiscardAction: null });
  useEditorStore.getState().setEditMode({ mode: 'mountain', arm: { kind: 'brush' } });
  act(() => { useKeybinds.getState().resetAll(); });
});

afterEach(() => {
  cleanup();
  act(() => { useKeybinds.getState().resetAll(); });
});

describe('the keyboard window', () => {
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

describe('a press on a drawn key', () => {
  it('selects the command a coloured key carries, and says in the hint what each kind of key does', () => {
    renderWindow();
    expect(screen.getByText(say('kbd.hint'))).toBeTruthy();
    fireEvent.click(keycap('A'));
    expect(screen.queryByText(say('kbd.hint'))).toBeNull();
    expect(screen.getByRole('button', { name: say('kbd.record') })).toBeTruthy();
    expect(screen.queryByRole('searchbox', { name: say('kbd.choose_for', { key: 'A' }) })).toBeNull();
  });

  it('on a blank key offers the commands without a key, the ones that lost a shipped key first, and gives the chosen one that key', async () => {
    renderWindow();
    act(() => { useKeybinds.getState().rebind('surface.mountain', 'q', 'terrain'); });
    expect(onKey('Q')).toBe(say('menu.build_mountain'));
    expect(keyOf(AUTO_TRIM)).toBeNull();

    fireEvent.click(keycap('K'));
    expect(chooser('K')).toBeTruthy();
    await screen.findAllByRole('menuitemradio');
    const rows = offered();
    expect(rows[0]).toContain(say('edgecut.auto'));
    for (const row of rows) expect(row).toContain(say('kbd.unbound'));
    expect(rows.some((row) => row.startsWith(say('shortcut.pan_left')))).toBe(false);

    await choose(say('edgecut.auto'));
    expect(keyOf(AUTO_TRIM)).toBe('k');
    expect(onKey('K')).toBe(say('edgecut.auto'));
    expect(screen.getByRole('button', { name: say('kbd.record') })).toBeTruthy();
    expect(screen.queryByRole('searchbox', { name: say('kbd.choose_for', { key: 'K' }) })).toBeNull();
  });

  it('on a blank key finds any command once something is typed, and moves it from the key it had', async () => {
    renderWindow();
    fireEvent.click(keycap('K'));
    fireEvent.change(chooser('K'), { target: { value: say('shortcut.pan_left') } });
    await choose(say('shortcut.pan_left'));
    expect(keyOf(PAN_LEFT)).toBe('k');
    expect(onKey('K')).toBe(say('shortcut.pan_left'));
    expect(onKey('A')).toBe('');
  });

  it.each([
    ['Shift', 'shift+k', 'Shift K'], ['Ctrl', 'ctrl+k', 'Ctrl K'], ['Alt', 'alt+k', 'Alt K'],
  ])('on a blank key of the %s layer gives the chosen command that combination', async (layer, combo, shown) => {
    renderWindow();
    fireEvent.click(screen.getByRole('button', { name: layer }));
    fireEvent.click(keycap('K'));
    fireEvent.change(chooser(shown), { target: { value: say('shortcut.pan_left') } });
    await choose(say('shortcut.pan_left'));
    expect(keyOf(PAN_LEFT)).toBe(combo);
  });

  it('leaves the search for a key when a coloured key is pressed', () => {
    renderWindow();
    fireEvent.click(keycap('K'));
    // Nothing matches, so no list stands between the pointer and the board.
    fireEvent.change(chooser('K'), { target: { value: 'zzzz' } });
    expect(offered()).toEqual([]);
    fireEvent.click(keycap('A'));
    expect(screen.queryByRole('searchbox', { name: say('kbd.choose_for', { key: 'K' }) })).toBeNull();
    expect(screen.getByRole('button', { name: say('kbd.record') })).toBeTruthy();
  });
});

describe('a key recorded that another command holds', () => {
  it('exchanges the two commands\' keys in three actions and says so in the row', () => {
    renderWindow();
    fireEvent.click(keycap('A'));
    record('q');
    expect(keyOf(PAN_LEFT)).toBe('q');
    expect(keyOf(AUTO_TRIM)).toBe('a');
    expect(onKey('Q')).toBe(say('shortcut.pan_left'));
    expect(onKey('A')).toBe(say('edgecut.auto'));
    expect(screen.getByText(say('kbd.exchanged_with', { action: say('edgecut.auto') }))).toBeTruthy();
  });

  it('leaves the holder without a key and names it when the command being set has none', async () => {
    renderWindow();
    fireEvent.change(screen.getByRole('searchbox', { name: say('kbd.search') }), { target: { value: say('menu.build_mountain') } });
    await choose(say('menu.build_mountain'));
    record('q');
    expect(keyOf('surface.mountain')).toBe('q');
    expect(keyOf(AUTO_TRIM)).toBeNull();
    expect(screen.getByText(say('kbd.reassigned_from', { action: say('edgecut.auto') }))).toBeTruthy();
    expect(screen.queryByText(say('kbd.exchanged_with', { action: say('edgecut.auto') }))).toBeNull();
  });

  it('exchanges back on Reset and says so', () => {
    renderWindow();
    fireEvent.click(keycap('A'));
    record('q');
    fireEvent.click(screen.getByRole('button', { name: say('kbd.reset') }));
    expect(useKeybinds.getState().overrides).toEqual({});
    expect(onKey('A')).toBe(say('shortcut.pan_left'));
    expect(onKey('Q')).toBe(say('edgecut.auto'));
    expect(screen.getByText(say('kbd.exchanged_with', { action: say('edgecut.auto') }))).toBeTruthy();
  });

  it('on Reset leaves the holder of the shipped key without one when the command had none, and names it', async () => {
    renderWindow();
    act(() => { useKeybinds.getState().rebind('surface.mountain', 'q', 'terrain'); });
    fireEvent.change(screen.getByRole('searchbox', { name: say('kbd.search') }), { target: { value: say('edgecut.auto') } });
    await choose(say('edgecut.auto'));
    fireEvent.click(screen.getByRole('button', { name: say('kbd.reset') }));
    expect(keyOf(AUTO_TRIM)).toBe('q');
    expect(keyOf('surface.mountain')).toBeNull();
    expect(screen.getByText(say('kbd.reassigned_from', { action: say('menu.build_mountain') }))).toBeTruthy();
  });

  it('keeps the refusal of a key the browser or the system takes', () => {
    renderWindow();
    fireEvent.click(keycap('A'));
    record('F5');
    expect(keyOf(PAN_LEFT)).toBe('a');
    expect(screen.getByText(say('kbd.key_taken'))).toBeTruthy();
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

describe('the drawn keys under the system keyboard layout', () => {
  const AZERTY: [string, string][] = [['KeyQ', 'a'], ['KeyA', 'q'], ['KeyW', 'z'], ['KeyZ', 'w'], ['KeyM', ','], ['Semicolon', 'm'], ['Comma', ';']];
  const QWERTZ: [string, string][] = [['KeyY', 'z'], ['KeyZ', 'y'], ['Minus', 'ß']];
  /** The engravings of the drawn row a key sits in, left to right. */
  const rowOf = (glyph: string): string[] => [...keycap(glyph).parentElement!.children].map((key) => key.firstElementChild?.textContent ?? '');
  const offerLayout = (getLayoutMap: () => Promise<Map<string, string>>): void => {
    Object.defineProperty(navigator, 'keyboard', { configurable: true, value: { getLayoutMap } });
  };
  const titles = (): Record<string, string> => {
    renderWindow();
    const out = Object.fromEntries(['A', 'Q', 'Z', 'W', 'Y', 'M'].map((glyph) => [glyph, onKey(glyph)]));
    cleanup();
    return out;
  };

  afterEach(() => { Reflect.deleteProperty(navigator, 'keyboard'); });

  it('engraves each key with the character the layout types there, and puts each command on the key that types its character', async () => {
    const us = titles();
    offerLayout(() => Promise.resolve(new Map(AZERTY)));
    renderWindow();
    await waitFor(() => expect(rowOf('A')).toEqual(['Tab', 'A', 'Z', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', '[', ']', '\\']));
    expect(rowOf('Q')).toEqual(['Caps', 'Q', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'M', "'", 'Enter']);
    expect(rowOf('W').slice(1, 8)).toEqual(['W', 'X', 'C', 'V', 'B', 'N', ',']);
    for (const glyph of ['A', 'Q', 'Z', 'W', 'M']) expect(onKey(glyph)).toBe(us[glyph]);
    expect(onKey('A')).toBe(say('shortcut.pan_left'));
  });

  it('swaps Y and Z on a German layout and draws a character no shortcut uses as it is', async () => {
    const us = titles();
    offerLayout(() => Promise.resolve(new Map(QWERTZ)));
    renderWindow();
    await waitFor(() => expect(rowOf('Z').slice(1, 7)).toEqual(['Q', 'W', 'E', 'R', 'T', 'Z']));
    expect(rowOf('Y').slice(1, 4)).toEqual(['Y', 'X', 'C']);
    expect(onKey('Z')).toBe(us.Z);
    expect(onKey('Y')).toBe(us.Y);
    expect(rowOf('ß')[11]).toBe('ß');
  });

  it('keeps the US engravings where the browser refuses the layout', async () => {
    const asked = vi.fn(() => Promise.reject(new DOMException('blocked', 'SecurityError')));
    offerLayout(asked);
    renderWindow();
    await waitFor(() => expect(asked).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(rowOf('Q').slice(0, 4)).toEqual(['Tab', 'Q', 'W', 'E']);
    expect(rowOf('A').slice(0, 4)).toEqual(['Caps', 'A', 'S', 'D']);
  });

  it('reads the layout again when the window regains focus', async () => {
    let layout = new Map<string, string>();
    offerLayout(() => Promise.resolve(layout));
    renderWindow();
    await waitFor(() => expect(rowOf('Q').slice(0, 2)).toEqual(['Tab', 'Q']));
    layout = new Map(AZERTY);
    act(() => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(rowOf('A').slice(0, 2)).toEqual(['Tab', 'A']));
  });
});
