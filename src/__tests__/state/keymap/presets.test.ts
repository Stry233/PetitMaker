/**
 * Keymap presets ("shortcut styles") + JSON import/export. A preset must be internally valid (unique
 * combo per command) or applying it would leave a broken keymap; import must reject conflicts so a
 * crafted/edited file can't collide two commands onto one key. Pure logic, unit-tested directly.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PRESETS, withCurrentIds } from '../../../state/keymap/registry';
import { detectPreset, effectiveCombo, overridesFor, currentBinds } from '../../../state/keymap/resolve';
import { serializeKeybinds, parseKeybinds } from '../../../io/save/keymap-codec';
import { useKeybinds } from '../../../state/keymap/store';

describe('keymap presets', () => {
  it('every preset assigns a unique combo per command (internally valid)', () => {
    for (const p of PRESETS) {
      const combos = [...currentBinds(overridesFor(p.binds)).values()].filter((c): c is string => c != null);
      expect(new Set(combos).size, `${p.id} has duplicate combos`).toBe(combos.length);
    }
  });
});

describe('preset apply + detect', () => {
  beforeEach(() => useKeybinds.getState().resetAll());
  const ov = (): Record<string, string | null> => useKeybinds.getState().overrides;

  it('detects default with no overrides', () => {
    expect(detectPreset({})).toBe('default');
  });

  it('applyBinds(preset) makes detectPreset return that preset, for every preset', () => {
    for (const p of PRESETS) {
      useKeybinds.getState().applyBinds(p.binds);
      expect(detectPreset(ov()), p.id).toBe(p.id);
    }
    // numeric keeps the game default's digits and moves pan to the arrows; spot-check both, and
    // that move carries no number (it inherits Pro's letter through the spread).
    useKeybinds.getState().applyBinds(PRESETS.find((p) => p.id === 'numeric')!.binds);
    expect(effectiveCombo(ov(), 'tool.brush')).toBe('1');
    expect(effectiveCombo(ov(), 'tool.smart')).toBe('4');
    expect(effectiveCombo(ov(), 'tool.move')).toBe('v');
    expect(effectiveCombo(ov(), 'selection.delete')).toBe('delete');
    expect(effectiveCombo(ov(), 'tool.rect')).toBeNull();
    expect(effectiveCombo(ov(), 'camera.pan_up')).toBe('arrowup');
  });

  it('a hand-edit reads as custom', () => {
    useKeybinds.getState().rebind('tool.brush', 'k');
    expect(detectPreset(ov())).toBe('custom');
  });

  it('re-applying default clears every override', () => {
    useKeybinds.getState().applyBinds(PRESETS.find((p) => p.id === 'numeric')!.binds);
    useKeybinds.getState().applyBinds(PRESETS.find((p) => p.id === 'default')!.binds);
    expect(ov()).toEqual({});
  });
});

describe('keybinds import / export', () => {
  it('round-trips the current keymap', () => {
    const res = parseKeybinds(serializeKeybinds({ 'tool.brush': 'k' }));
    expect(res.ok).toBe(true);
    expect(res.binds!['tool.brush']).toBe('k');
    // surface.mountain has no game default (null) and no override here, so it round-trips unbound.
    expect(res.binds!['surface.mountain']).toBe(null);
  });

  it('binds a command named by its id from before a rename, unless the file also names the new id', () => {
    const res = parseKeybinds(JSON.stringify({ 'tool.eraser': 'k', 'tool.auto_trim': 'j', 'tool.edgecut': 'l', 'tool.trim': 'm' }));
    expect(res.ok).toBe(true);
    expect(res.binds).toMatchObject({ 'tool.erase': 'k', 'tool.option_cycle': 'j', 'tool.trim': 'm' });
    expect(withCurrentIds({ 'tool.eraser': null, 'tool.brush': 'b' })).toEqual({ 'tool.erase': null, 'tool.brush': 'b' });
  });

  it('accepts a bare id->combo map and ignores unknown ids', () => {
    const res = parseKeybinds(JSON.stringify({ 'tool.brush': 'k', 'not.a.command': 'z' }));
    expect(res.ok).toBe(true);
    expect(res.binds!['tool.brush']).toBe('k');
    expect('not.a.command' in res.binds!).toBe(false);
  });

  it('rejects invalid JSON, duplicate combos, and a UI-scale twin', () => {
    expect(parseKeybinds('{nope').error).toBe('invalid-json');
    expect(parseKeybinds(JSON.stringify({ 'tool.brush': 'k', 'tool.erase': 'k' })).error).toBe('duplicate-combo');
    // Ctrl+Shift+= is the shifted keycap of the file's own zoom-in binding (its default here).
    expect(parseKeybinds(JSON.stringify({ 'tool.brush': 'ctrl+shift+=' })).error).toBe('reserved-combo');
  });

  it('drops a binding on a key the browser or the system takes, so the command keeps its shipped key', () => {
    const res = parseKeybinds(JSON.stringify({ 'tool.brush': 'enter', 'tool.erase': 'ctrl+f5', 'history.undo': 'ctrl+alt+u' }));
    expect(res.ok).toBe(true);
    expect('tool.brush' in res.binds! || 'tool.erase' in res.binds!).toBe(false);
    expect(res.binds!['history.undo']).toBe('ctrl+alt+u');
    try {
      useKeybinds.getState().applyBinds(res.binds!, res.overrides);
      expect(effectiveCombo(useKeybinds.getState().overrides, 'tool.brush', 'terrain')).toBe(effectiveCombo({}, 'tool.brush', 'terrain'));
    } finally {
      useKeybinds.getState().resetAll();
    }
  });

  it('opens a keymap file exported while such a key could still be bound, without that binding', () => {
    const res = parseKeybinds(serializeKeybinds({ 'history.undo': 'enter', 'tool.brush': 'k' }));
    expect(res.ok).toBe(true);
    expect('history.undo' in res.binds!).toBe(false);
    expect(res.overrides).toEqual({ 'tool.brush': 'k' });
  });

  it('judges the twins against the zoom keys the file itself carries', () => {
    // Moving zoom-in off `=` frees its twin, and the file is read as one keymap.
    const res = parseKeybinds(JSON.stringify({ 'app.ui_zoom_in': 'ctrl+9', 'tool.brush': 'ctrl+shift+=' }));
    expect(res.ok).toBe(true);
    expect(res.binds!['tool.brush']).toBe('ctrl+shift+=');
  });

  it('imports a keymap exported before the layer up and down commands were removed', () => {
    const before: Record<string, string | null> = { ...PRESETS.find((p) => p.id === 'pro')!.binds, 'layer.up': 'q', 'layer.down': 'z' };
    delete before['tool.thickness_cycle'];
    const res = parseKeybinds(JSON.stringify({ version: 1, binds: before }));
    expect(res.ok).toBe(true);
    expect('layer.up' in res.binds! || 'layer.down' in res.binds!).toBe(false);
    expect(res.binds!['tool.brush']).toBe('b');
  });

  it('imports history and UI-scale bindings like any other command', () => {
    const res = parseKeybinds(JSON.stringify({ 'history.undo': 'ctrl+alt+u', 'app.ui_zoom_in': 'ctrl+9' }));
    expect(res.ok).toBe(true);
    expect(res.binds!['history.undo']).toBe('ctrl+alt+u');
    expect(res.binds!['app.ui_zoom_in']).toBe('ctrl+9');
  });
});

describe('keymap load migration for stored Pro keymaps', () => {
  const KEY = 'petit-planet-keybinds';
  const loadWith = async (stored: Record<string, string | null>) => {
    localStorage.setItem(KEY, JSON.stringify(stored));
    vi.resetModules();
    const [{ useKeybinds: store }, resolve] = await Promise.all([
      import('../../../state/keymap/store'), import('../../../state/keymap/resolve'),
    ]);
    return { overrides: store.getState().overrides, resolve };
  };
  afterEach(() => { localStorage.removeItem(KEY); vi.resetModules(); });

  it('freezes Delete for a keymap that holds the rectangle on R and leaves delete unset, so it reads as Pro', async () => {
    const oldPro = { ...PRESETS.find((p) => p.id === 'pro')!.binds };
    delete oldPro['selection.delete'];
    const stored = overridesFor(oldPro);
    expect('selection.delete' in stored).toBe(false);
    const { overrides, resolve } = await loadWith(stored);
    expect(overrides['selection.delete']).toBe('delete');
    expect(resolve.detectPreset(overrides)).toBe('pro');
    expect(JSON.parse(localStorage.getItem(KEY)!)['selection.delete']).toBe('delete');
  });

  it('loads a Pro keymap stored before the layer up and down commands were removed, and still reads it as Pro', async () => {
    const before: Record<string, string | null> = { ...PRESETS.find((p) => p.id === 'pro')!.binds, 'layer.up': 'q', 'layer.down': 'z' };
    delete before['tool.thickness_cycle'];
    const stored = { ...overridesFor(before), 'layer.up': 'q', 'layer.down': 'z' };
    const { overrides, resolve } = await loadWith(stored);
    expect(overrides['tool.brush']).toBe('b');
    expect(resolve.detectPreset(overrides)).toBe('pro');
    expect(resolve.effectiveCombo(overrides, 'tool.thickness_cycle')).toBe('l');
  });

  it('leaves every other custom keymap untouched', async () => {
    for (const stored of <Record<string, string | null>[]>[{ 'tool.brush': 'k' }, { 'tool.rect': 'r', 'selection.delete': null }, { 'tool.rect': 'u' }]) {
      const { overrides } = await loadWith(stored);
      expect(overrides).toEqual(stored);
    }
  });
});
