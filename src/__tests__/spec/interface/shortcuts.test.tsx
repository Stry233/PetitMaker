// @vitest-environment jsdom
/** Keyboard shortcuts: every one rebinds, a held key is exchanged, a key with no command is offered one,
 *  none reaches the map behind a window, a keymap saved before a command existed gives it its style's
 *  key where that key is free, and a keymap the released app saved opens as it was written. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { useKeybinds } from '../../../state/keymap/store';
import { COMMAND_META, KEYMAP_REVISION } from '../../../state/keymap/registry';
import { commandsForKey, effectiveCombo, type Overrides } from '../../../state/keymap/resolve';
import { TOOLBAR_CONTEXTS, type ToolbarContext } from '../../../state/keymap/toolbar';
import { normalizeCombo } from '../../../platform/input/combo';
import { ShortcutManager } from '../../../platform/input/shortcut-manager';
import { ModalShell } from '../../../ui/primitives/window/ModalShell';
import { readPref, removePref, writePref } from '../../../platform/storage/prefs';

const bound = (id: string): string | null => effectiveCombo(useKeybinds.getState().overrides, id);
const boundIn = (id: string, toolbar: ToolbarContext, overrides: Overrides = useKeybinds.getState().overrides): string | null =>
  effectiveCombo(overrides, id, toolbar);

beforeEach(() => { useKeybinds.getState().resetAll(); });
afterEach(() => { useKeybinds.getState().resetAll(); cleanup(); });

describe('rebinding', () => {
  spec('UI-15', 'takes a new key for every shortcut', () => {
    const combo = normalizeCombo('ctrl+alt+shift+k')!;
    for (const { id } of COMMAND_META) {
      const result = useKeybinds.getState().rebind(id, combo);
      expect(result.ok, id).toBe(true);
      expect(bound(id), id).toBe(combo);
    }
  });

  spec('UI-15', 'exchanges the keys of two commands when the one being set has a key, in every toolbar', () => {
    for (const toolbar of TOOLBAR_CONTEXTS) {
      useKeybinds.getState().resetAll();
      const result = useKeybinds.getState().rebind('camera.pan_left', 'q', toolbar);
      expect(result, toolbar).toEqual({ ok: true, exchanged: 'tool.option_cycle', unbound: [] });
      for (const shown of TOOLBAR_CONTEXTS) {
        expect(boundIn('camera.pan_left', shown), shown).toBe('q');
        if (boundIn('tool.option_cycle', shown, {}) !== null) expect(boundIn('tool.option_cycle', shown), shown).toBe('a');
      }
    }
  });

  spec('UI-15', 'leaves the holder unbound when the command being set has no key', () => {
    const result = useKeybinds.getState().rebind('surface.mountain', 'q', 'terrain');
    expect(result).toEqual({ ok: true, unbound: ['tool.option_cycle'] });
    expect(boundIn('surface.mountain', 'terrain')).toBe('q');
    expect(boundIn('tool.option_cycle', 'terrain')).toBeNull();
  });

  spec('UI-15', 'Reset exchanges with the holder of the shipped key, or leaves it unbound when the command had no key', () => {
    useKeybinds.getState().rebind('camera.pan_left', 'q', 'terrain');
    expect(useKeybinds.getState().restoreDefault('camera.pan_left', 'terrain')).toEqual({ ok: true, exchanged: 'tool.option_cycle', unbound: [] });
    expect(useKeybinds.getState().overrides).toEqual({});

    useKeybinds.getState().rebind('surface.mountain', 'q', 'terrain');
    expect(useKeybinds.getState().restoreDefault('tool.option_cycle', 'terrain')).toEqual({ ok: true, unbound: ['surface.mountain'] });
    expect(boundIn('tool.option_cycle', 'terrain')).toBe('q');
    expect(boundIn('surface.mountain', 'terrain')).toBeNull();
  });

  spec('UI-15', 'stores an exchange as two bindings', () => {
    useKeybinds.getState().rebind('camera.pan_left', 'q', 'terrain');
    expect(useKeybinds.getState().overrides).toEqual({ 'camera.pan_left': 'q', 'tool.option_cycle': 'a' });
    expect(JSON.parse(readPref('keybinds')!)).toEqual({ 'camera.pan_left': 'q', 'tool.option_cycle': 'a' });
  });

  spec('UI-15', 'offers a key that carries no command the commands without a key, those that shipped with one first, and every command to a search', () => {
    const overrides = { 'surface.mountain': 'q', 'tool.option_cycle': null };
    const offered = commandsForKey(overrides, 'k', 'terrain', '', (id) => id).map((c) => c.id);
    expect(offered[0]).toBe('tool.option_cycle');
    for (const id of offered) expect(effectiveCombo(overrides, id, 'terrain'), id).toBeNull();
    expect(commandsForKey(overrides, 'k', 'terrain', 'pan_left', (id) => id).map((c) => c.id)).toEqual(['camera.pan_left']);
    for (const combo of ['k', 'shift+k', 'ctrl+k', 'alt+k']) {
      useKeybinds.getState().resetAll();
      expect(useKeybinds.getState().rebind('camera.pan_left', combo, 'terrain').ok, combo).toBe(true);
      expect(boundIn('camera.pan_left', 'terrain'), combo).toBe(combo);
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

  spec('UI-15', 'a keymap the released app saved after a key was taken opens as it was written', async () => {
    const saved = { 'camera.pan_left': 'q', 'tool.option_cycle': null };
    writePref('keybindsRevision', KEYMAP_REVISION);
    const { overrides, effectiveCombo } = await openWith(saved);
    expect(overrides).toEqual(saved);
    expect(JSON.parse(readPref('keybinds')!)).toEqual(saved);
    expect(effectiveCombo(overrides, 'camera.pan_left')).toBe('q');
    expect(effectiveCombo(overrides, 'tool.option_cycle')).toBeNull();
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
