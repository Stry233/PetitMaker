/**
 * What giving a command a key does to the command that held it, in every toolbar a command id serves,
 * and which commands an empty key is offered. The stored keymap stays a plain map of command to key.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COMMAND_META, META_BY_ID } from '../../../state/keymap/registry';
import { commandsForKey, effectiveCombo, type Overrides } from '../../../state/keymap/resolve';
import { rebindPlan, restorePlan } from '../../../state/keymap/rebind';
import { useKeybinds } from '../../../state/keymap/store';
import { TOOLBAR_CONTEXTS, toolbarDefault, type ToolbarContext } from '../../../state/keymap/toolbar';
import { parseKeybinds, serializeKeybinds } from '../../../io/save/keymap-codec';

const PAN_LEFT = 'camera.pan_left';
/** Auto Trim's id, which the region, the notes and the route toolbars use for an option group of their own. */
const LAST_GROUP = 'tool.option_cycle';
const HOLDS_LAST_GROUP = TOOLBAR_CONTEXTS.filter((context) => toolbarDefault(context, LAST_GROUP) !== null);

const keymap = (): Overrides => useKeybinds.getState().overrides;
const key = (id: string, context: ToolbarContext, overrides: Overrides = keymap()): string | null => effectiveCombo(overrides, id, context);

/** Every command's key in every toolbar. */
function keysEverywhere(overrides: Overrides): Map<string, string | null> {
  const keys = new Map<string, string | null>();
  for (const context of TOOLBAR_CONTEXTS) for (const { id } of COMMAND_META) keys.set(`${context} ${id}`, effectiveCombo(overrides, id, context));
  return keys;
}

/** The commands that had a key somewhere under `before` and have none there under `after`. */
function leftWithout(before: Overrides, after: Overrides): string[] {
  const now = keysEverywhere(after);
  return [...keysEverywhere(before)].filter(([place, combo]) => combo !== null && now.get(place) === null).map(([place]) => place);
}

beforeEach(() => { useKeybinds.getState().resetAll(); });
afterEach(() => { useKeybinds.getState().resetAll(); });

describe('a key recorded that another command holds', () => {
  it.each(TOOLBAR_CONTEXTS)('gives the holder the key the command had, in every toolbar the holder serves, recorded from %s', (context) => {
    const result = useKeybinds.getState().rebind(PAN_LEFT, 'q', context);
    expect(result).toEqual({ ok: true, exchanged: LAST_GROUP, unbound: [] });
    expect(keymap()).toEqual({ [PAN_LEFT]: 'q', [LAST_GROUP]: 'a' });
    for (const toolbar of TOOLBAR_CONTEXTS) {
      expect(key(PAN_LEFT, toolbar), toolbar).toBe('q');
      expect(key(LAST_GROUP, toolbar), toolbar).toBe(HOLDS_LAST_GROUP.includes(toolbar) ? 'a' : null);
    }
    expect(leftWithout({}, keymap())).toEqual([]);
  });

  it.each(HOLDS_LAST_GROUP)('ends the same when the other command records the key, from %s', (context) => {
    expect(useKeybinds.getState().rebind(LAST_GROUP, 'a', context)).toEqual({ ok: true, exchanged: PAN_LEFT, unbound: [] });
    expect(keymap()).toEqual({ [PAN_LEFT]: 'q', [LAST_GROUP]: 'a' });
    expect(leftWithout({}, keymap())).toEqual([]);
  });

  it('leaves the holder without a key when the command being set has none', () => {
    expect(key('surface.mountain', 'terrain')).toBeNull();
    expect(useKeybinds.getState().rebind('surface.mountain', 'q', 'terrain')).toEqual({ ok: true, unbound: [LAST_GROUP] });
    expect(keymap()).toEqual({ 'surface.mountain': 'q', [LAST_GROUP]: null });
  });

  it('leaves the holder without a key when the toolbar in front gives the command being set none', () => {
    expect(key(LAST_GROUP, 'objects')).toBeNull();
    expect(useKeybinds.getState().rebind(LAST_GROUP, 'a', 'objects')).toEqual({ ok: true, unbound: [PAN_LEFT] });
    expect(keymap()).toEqual({ [LAST_GROUP]: 'a', [PAN_LEFT]: null });
  });

  it('takes a free key from nobody', () => {
    expect(useKeybinds.getState().rebind(PAN_LEFT, 'k', 'terrain')).toEqual({ ok: true, unbound: [] });
    expect(keymap()).toEqual({ [PAN_LEFT]: 'k' });
  });

  it('exchanges with the holder in the toolbar in front where toolbars give the key to different commands, and leaves the others without', () => {
    // 5 is Brush shape on the terrain bar and Measure on the notes bars.
    expect(useKeybinds.getState().rebind(PAN_LEFT, '5', 'terrain')).toEqual({ ok: true, exchanged: 'tool.shape_cycle', unbound: ['tool.measure'] });
    expect(keymap()).toEqual({ [PAN_LEFT]: '5', 'tool.shape_cycle': 'a', 'tool.measure': null });
    useKeybinds.getState().resetAll();
    expect(useKeybinds.getState().rebind(PAN_LEFT, '5', 'notes-chip')).toEqual({ ok: true, exchanged: 'tool.measure', unbound: ['tool.shape_cycle'] });
  });

  it('exchanges with a holder of another toolbar where the toolbar in front leaves the key free', () => {
    // 6 is free on the terrain bar and Brush shape on the zone notes bar.
    expect(useKeybinds.getState().rebind(PAN_LEFT, '6', 'terrain')).toEqual({ ok: true, exchanged: 'tool.shape_cycle', unbound: [] });
    expect(keymap()).toEqual({ [PAN_LEFT]: '6', 'tool.shape_cycle': 'a' });
  });

  it('gives the holder its key as a rebind of a command without one, so a command of another toolbar on that key loses it', () => {
    // Brush shape gives Rotate its terrain key 5, which is Measure on the notes bars.
    expect(useKeybinds.getState().rebind('tool.shape_cycle', 'e', 'terrain')).toEqual({ ok: true, exchanged: 'selection.rotate_cw', unbound: ['tool.measure'] });
    expect(keymap()).toEqual({ 'tool.shape_cycle': 'e', 'selection.rotate_cw': '5', 'tool.measure': null });
  });

  it('never takes a key from the command being set to give its holder one', () => {
    // Brush shape on 5 everywhere and Rotate on 3: reset from the region bar, Brush shape returns to
    // 3 there and to 5 on the terrain bar, so the 5 it had is still its own.
    useKeybinds.getState().applyBinds({}, { 'tool.shape_cycle': '5', 'selection.rotate_cw': '3', 'tool.trim': null });
    expect(useKeybinds.getState().restoreDefault('tool.shape_cycle', 'region')).toEqual({ ok: true, unbound: ['selection.rotate_cw'] });
    expect(keymap()).toEqual({ 'selection.rotate_cw': null, 'tool.trim': null });
    expect(key('tool.shape_cycle', 'terrain')).toBe('5');
    expect(key('tool.shape_cycle', 'region')).toBe('3');
  });

  it('refuses as before and changes nothing', () => {
    expect(useKeybinds.getState().rebind(PAN_LEFT, 'f5', 'terrain')).toEqual({ ok: false, reason: 'unbindable-key' });
    expect(useKeybinds.getState().rebind(PAN_LEFT, 'ctrl+shift+=', 'terrain')).toEqual({ ok: false, reason: 'reserved-combo' });
    expect(useKeybinds.getState().rebind('no.such', 'k', 'terrain')).toEqual({ ok: false });
    expect(keymap()).toEqual({});
  });

  it('says beforehand what the store then does', () => {
    const plan = rebindPlan({}, PAN_LEFT, 'q', 'terrain');
    expect(plan).toEqual({ ok: true, overrides: { [PAN_LEFT]: 'q', [LAST_GROUP]: 'a' }, exchanged: LAST_GROUP, unbound: [] });
    useKeybinds.getState().rebind(PAN_LEFT, 'q', 'terrain');
    expect(keymap()).toEqual(plan.ok && plan.overrides);
  });
});

describe('Reset', () => {
  it('exchanges back when the shipped key went to another command in an exchange', () => {
    useKeybinds.getState().rebind(PAN_LEFT, 'q', 'terrain');
    expect(useKeybinds.getState().restoreDefault(PAN_LEFT, 'terrain')).toEqual({ ok: true, exchanged: LAST_GROUP, unbound: [] });
    expect(keymap()).toEqual({});
  });

  it('gives the holder of the shipped key the key the command had', () => {
    useKeybinds.getState().rebind(PAN_LEFT, 'k', 'terrain');
    useKeybinds.getState().rebind('surface.mountain', 'a', 'terrain');
    expect(useKeybinds.getState().restoreDefault(PAN_LEFT, 'terrain')).toEqual({ ok: true, exchanged: 'surface.mountain', unbound: [] });
    expect(keymap()).toEqual({ 'surface.mountain': 'k' });
  });

  it('leaves the holder of the shipped key without one when the command had none', () => {
    useKeybinds.getState().rebind('surface.mountain', 'q', 'terrain');
    expect(keymap()).toEqual({ 'surface.mountain': 'q', [LAST_GROUP]: null });
    expect(useKeybinds.getState().restoreDefault(LAST_GROUP, 'terrain')).toEqual({ ok: true, unbound: ['surface.mountain'] });
    expect(keymap()).toEqual({ 'surface.mountain': null });
  });

  it('returns a command to a shipped key nobody holds, and clears one shipped without a key', () => {
    useKeybinds.getState().rebind(PAN_LEFT, 'k', 'terrain');
    expect(useKeybinds.getState().restoreDefault(PAN_LEFT, 'terrain')).toEqual({ ok: true, unbound: [] });
    expect(keymap()).toEqual({});
    useKeybinds.getState().rebind('surface.mountain', 'k', 'terrain');
    expect(useKeybinds.getState().restoreDefault('surface.mountain', 'terrain')).toEqual({ ok: true, unbound: [] });
    expect(key('surface.mountain', 'terrain')).toBeNull();
    expect(restorePlan({ 'surface.mountain': 'k' }, 'surface.mountain', 'terrain')).toEqual({ ok: true, overrides: { 'surface.mountain': null }, unbound: [] });
  });
});

describe('the player\'s exchange of Auto Trim on Q and Pan left on A', () => {
  it('is three actions: select Pan left, Record, press Q', () => {
    const selected = PAN_LEFT;
    const recorded = 'q';
    useKeybinds.getState().rebind(selected, recorded, 'terrain');
    expect(key(PAN_LEFT, 'terrain')).toBe('q');
    expect(key(LAST_GROUP, 'terrain')).toBe('a');
  });

  it('is stored and exported as two ordinary bindings', () => {
    useKeybinds.getState().rebind(PAN_LEFT, 'q', 'terrain');
    expect(keymap()).toEqual({ [PAN_LEFT]: 'q', [LAST_GROUP]: 'a' });
    const file = JSON.parse(serializeKeybinds(keymap())) as { version: number; binds: Record<string, string | null>; overrides: Overrides };
    expect(Object.keys(file).sort()).toEqual(['app', 'binds', 'overrides', 'version']);
    expect(file.version).toBe(1);
    expect(file.overrides).toEqual({ [PAN_LEFT]: 'q', [LAST_GROUP]: 'a' });
    expect(file.binds[PAN_LEFT]).toBe('q');
    expect(file.binds[LAST_GROUP]).toBe('a');
    for (const value of Object.values(file.binds)) expect(value === null || typeof value === 'string').toBe(true);
    const read = parseKeybinds(JSON.stringify(file));
    expect(read.ok).toBe(true);
    expect(read.overrides).toEqual({ [PAN_LEFT]: 'q', [LAST_GROUP]: 'a' });
  });
});

describe('a key no command holds', () => {
  const names = (ids: readonly { id: string }[]): string[] => ids.map((command) => command.id);
  const nameOf = (id: string): string => id;

  it('is offered first the commands that lost a shipped key, then the others without a key, and none with one', () => {
    const overrides: Overrides = { 'surface.mountain': 'q', [LAST_GROUP]: null, 'selection.flip': null };
    const offered = names(commandsForKey(overrides, 'k', 'terrain', '', nameOf));
    expect(offered.slice(0, 2)).toEqual([LAST_GROUP, 'selection.flip']);
    const rest = offered.slice(2);
    expect(rest.length).toBeGreaterThan(0);
    for (const id of rest) {
      expect(key(id, 'terrain', overrides), id).toBeNull();
      expect(key(id, 'terrain', {}), id).toBeNull();
    }
    expect(rest).toEqual(COMMAND_META.filter((c) => rest.includes(c.id)).map((c) => c.id));
    expect(offered).not.toContain('surface.mountain');
    expect(offered).not.toContain(PAN_LEFT);
  });

  it('leaves out a command the toolbar in front has no place for', () => {
    expect(names(commandsForKey({}, 'k', 'objects', '', nameOf))).not.toContain(LAST_GROUP);
    expect(names(commandsForKey({}, 'k', 'objects', 'option', nameOf))).not.toContain(LAST_GROUP);
  });

  it('searches every command once something is typed, with or without a key', () => {
    const found = names(commandsForKey({}, 'k', 'terrain', 'PAN_', nameOf));
    expect(found).toEqual(['camera.pan_up', 'camera.pan_left', 'camera.pan_down', 'camera.pan_right', 'camera.pan_drag']);
  });

  it('offers a modifier key held commands alone, since a press of a modifier alone runs nothing', () => {
    const overrides: Overrides = { 'selection.multi': null };
    const offered = names(commandsForKey(overrides, 'ctrl', 'terrain', '', nameOf));
    expect(offered).toEqual(['selection.multi']);
    for (const id of names(commandsForKey(overrides, 'ctrl', 'terrain', '.', nameOf))) expect(META_BY_ID.get(id)?.continuous, id).toBe(true);
  });

  it.each([
    ['the base layer', 'k'], ['Shift', 'shift+k'], ['Ctrl', 'ctrl+k'], ['Alt', 'alt+k'], ['Ctrl with Alt and Shift', 'ctrl+alt+shift+k'],
  ])('gives the chosen command the key of %s and frees the key it had', (_layer, combo) => {
    expect(commandsForKey({}, combo, 'terrain', 'pan_left', nameOf).map((c) => c.id)).toEqual([PAN_LEFT]);
    expect(useKeybinds.getState().rebind(PAN_LEFT, combo, 'terrain')).toEqual({ ok: true, unbound: [] });
    expect(key(PAN_LEFT, 'terrain')).toBe(combo);
    expect([...keysEverywhere(keymap()).values()]).not.toContain('a');
  });
});

describe('a keymap the released app saved', () => {
  it('reads as it was written: a taken key leaves its holder without one', () => {
    const released: Overrides = { [PAN_LEFT]: 'q', [LAST_GROUP]: null };
    useKeybinds.getState().applyBinds({}, released);
    expect(keymap()).toEqual(released);
    for (const toolbar of TOOLBAR_CONTEXTS) {
      expect(key(PAN_LEFT, toolbar), toolbar).toBe('q');
      expect(key(LAST_GROUP, toolbar), toolbar).toBeNull();
    }
    const read = parseKeybinds(serializeKeybinds(released));
    expect(read.overrides).toEqual(released);
  });
});
