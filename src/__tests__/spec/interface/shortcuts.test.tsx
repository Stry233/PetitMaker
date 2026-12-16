// @vitest-environment jsdom
/** Keyboard shortcuts: every one rebinds, a taken key moves, none reaches the map behind a window, and a
 *  keymap saved before a command existed gives it its style's key where that key is free. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { useKeybinds } from '../../../state/keymap/store';
import { COMMAND_META } from '../../../state/keymap/registry';
import { effectiveCombo } from '../../../state/keymap/resolve';
import { normalizeCombo } from '../../../platform/input/combo';
import { ShortcutManager } from '../../../platform/input/shortcut-manager';
import { ModalShell } from '../../../ui/primitives/window/ModalShell';
import { removePref, writePref } from '../../../platform/storage/prefs';

const bound = (id: string): string | null => effectiveCombo(useKeybinds.getState().overrides, id);

beforeEach(() => { useKeybinds.getState().resetAll(); });
afterEach(() => { useKeybinds.getState().resetAll(); cleanup(); });

describe('rebinding', () => {
  spec('UI-15', 'takes a new key for every shortcut, moving it from the command that held it, which is left unbound', () => {
    const combo = normalizeCombo('ctrl+alt+shift+k')!;
    let holder: string | null = null;
    for (const { id } of COMMAND_META) {
      const result = useKeybinds.getState().rebind(id, combo);
      expect(result.ok, id).toBe(true);
      expect(bound(id), id).toBe(combo);
      if (holder) {
        expect(result.displaced, id).toBe(holder);
        expect(bound(holder), holder).toBeNull();
      }
      holder = id;
    }
  });

  spec('UI-15', 'refuses a key the browser or the system takes, alone or under a modifier, and leaves the command on its key', () => {
    const id = COMMAND_META.find((c) => c.defaultCombo !== null)!.id;
    const before = bound(id);
    for (const combo of ['enter', 'tab', 'f5', 'f12', 'capslock', 'ctrl+enter', 'shift+f5']) {
      const result = useKeybinds.getState().rebind(id, combo);
      expect(result, combo).toEqual({ ok: false, reason: 'unbindable-key' });
      expect(bound(id), combo).toBe(before);
    }
    // The keypad's Enter is its own key, which the page hears.
    expect(useKeybinds.getState().rebind(id, 'numenter').ok).toBe(true);
  });
});

describe('a window in front of the map', () => {
  spec('UI-16', 'keeps the map shortcuts from acting while it is open', () => {
    let pressed = 0;
    const keys = new ShortcutManager();
    keys.register('b', () => { pressed++; });
    const onKey = (e: KeyboardEvent): void => keys.handleKeyDown(e);
    window.addEventListener('keydown', onKey);
    try {
      const view = render(<ModalShell open onClose={() => {}} width={300}><button type="button">Inside</button></ModalShell>);
      fireEvent.keyDown(window, { key: 'b' });
      expect(pressed, 'with the window open').toBe(0);
      view.rerender(<ModalShell open={false} onClose={() => {}} width={300}><button type="button">Inside</button></ModalShell>);
      fireEvent.keyDown(window, { key: 'b' });
      expect(pressed, 'once it has closed').toBe(1);
    } finally {
      window.removeEventListener('keydown', onKey);
    }
  });
});

/** The store and resolution as a page that opens with `saved` stored as its keymap reads them. */
async function openWith(saved: Record<string, string | null>) {
  writePref('keybinds', JSON.stringify(saved));
  vi.resetModules();
  const { useKeybinds } = await import('../../../state/keymap/store');
  const { detectPreset, effectiveCombo, overridesFor } = await import('../../../state/keymap/resolve');
  return { overrides: useKeybinds.getState().overrides, detectPreset, effectiveCombo, overridesFor };
}

/** The Pro style as a release before Flip stored it: every Pro binding but Flip's. */
async function olderPro(): Promise<Record<string, string | null>> {
  vi.resetModules();
  const { PRESETS } = await import('../../../state/keymap/registry');
  const { overridesFor } = await import('../../../state/keymap/resolve');
  const { 'selection.flip': _flip, ...older } = overridesFor(PRESETS.find((p) => p.id === 'pro')!.binds);
  return older;
}

describe('a keymap saved before a command existed', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { removePref('keybinds'); vi.resetModules(); });

  spec('UI-15', 'a Pro keymap saved before Flip gives Flip Pro\'s slash and still reads as Pro', async () => {
    const saved = await olderPro();
    expect(saved).not.toHaveProperty('selection.flip');
    const { overrides, detectPreset, effectiveCombo } = await openWith(saved);
    expect(effectiveCombo(overrides, 'selection.flip')).toBe('/');
    expect(effectiveCombo(overrides, 'tool.line')).toBe('f');
    expect(detectPreset(overrides)).toBe('pro');
  });

  spec('UI-15', 'a keymap saved before Flip that already uses the slash leaves Flip unbound and reads as custom', async () => {
    const saved = { ...await olderPro(), 'app.menu': '/' };
    const { overrides, detectPreset, effectiveCombo } = await openWith(saved);
    expect(effectiveCombo(overrides, 'selection.flip')).toBeNull();
    expect(effectiveCombo(overrides, 'app.menu')).toBe('/');
    expect(detectPreset(overrides)).toBe('custom');
  });

  spec('UI-15', 'a keymap saved once Flip existed keeps what it says of Flip', async () => {
    const saved = await olderPro();
    // Opened once, the keymap is written again knowing every command, so a Flip unbound by hand stays so.
    const first = await openWith(saved);
    expect(first.effectiveCombo(first.overrides, 'selection.flip')).toBe('/');
    const { useKeybinds } = await import('../../../state/keymap/store');
    useKeybinds.getState().clear('selection.flip');
    vi.resetModules();
    const { useKeybinds: reopened } = await import('../../../state/keymap/store');
    const { effectiveCombo } = await import('../../../state/keymap/resolve');
    expect(effectiveCombo(reopened.getState().overrides, 'selection.flip')).toBeNull();
  });
});
