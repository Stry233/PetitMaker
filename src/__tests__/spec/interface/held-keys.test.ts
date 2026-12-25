// @vitest-environment jsdom
/** The keys held for an action (the pan keys, the teleport key, the held commands) when their press
 *  is another command's shortcut. */
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { fireEvent, renderHook } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { resetStore } from '../../_support/store';
import { heldToken, splitCombo } from '../../../platform/input/combo';
import { installKeyTracking } from '../../../platform/input/held-keys';
import { isCommandHeld } from '../../../state/keymap/held';
import { effectiveCombo } from '../../../state/keymap/resolve';
import { useKeybinds } from '../../../state/keymap/store';
import { CREEP_FACTOR, useHeldPan } from '../../../view/interaction/use-view-shortcuts';

const bound = (id: string): string => effectiveCombo(useKeybinds.getState().overrides, id)!;
const rebind = (id: string, combo: string): void => { expect(useKeybinds.getState().rebind(id, combo).ok, `${id} on ${combo}`).toBe(true); };

/** A press of `combo` as the browser reports it; `cmd` holds Cmd where the combo names Ctrl. */
function chord(combo: string, cmd = false): KeyboardEventInit {
  const { key, ctrl, alt, shift } = splitCombo(combo);
  return { key: shift ? key.toUpperCase() : key, code: `Key${key.toUpperCase()}`, ctrlKey: ctrl && !cmd, metaKey: ctrl && cmd, altKey: alt, shiftKey: shift };
}

/** The pan keys' loop over a map with no window open, and what its held keys ask. */
function mounted(): { way: () => [number, number]; factor: () => number; teleport: () => boolean; unmount: () => void } {
  const heard = { right: 0, forward: 0, factor: 1, teleport: false };
  const held = {
    heading: (right: number, forward: number, factor: number): void => { Object.assign(heard, { right, forward, factor }); },
    commands: { 'view.teleport': (down: boolean): void => { heard.teleport = down; } },
  };
  const pan = (): void => {}, enabled = (): boolean => true;
  const hook = renderHook(() => useHeldPan(pan, enabled, held));
  return { way: () => [heard.right, heard.forward], factor: () => heard.factor, teleport: () => heard.teleport, unmount: hook.unmount };
}

let keys = mounted();
beforeEach(() => {
  resetStore();
  useKeybinds.getState().resetAll();
  installKeyTracking();
  keys = mounted();
});
afterEach(() => { keys.unmount(); fireEvent.blur(window); });

/** The way the pan keys point while `press` is down. */
function wayUnder(press: KeyboardEventInit): [number, number] {
  fireEvent.keyDown(window, press);
  const way = keys.way();
  fireEvent.keyUp(window, press);
  return way;
}

describe('a key held for an action, pressed as another command\'s shortcut', () => {
  spec('UI-67', 'a pan key pans nothing under a shortcut another command holds, on the shipped keys and on a key of the player\'s', () => {
    // As shipped, Select all is Ctrl with Pan left's key.
    const all = bound('selection.all');
    expect(heldToken(all)).toBe(bound('camera.pan_left'));
    expect(wayUnder(chord(bound('camera.pan_left')))).toEqual([-1, 0]);
    expect(wayUnder(chord(all))).toEqual([0, 0]);
    expect(wayUnder(chord(all, true))).toEqual([0, 0]);
    // Pan up moved onto Undo's letter, as a hand on an AZERTY keyboard has it.
    const undo = bound('history.undo'), redo = bound('history.redo');
    rebind('camera.pan_up', heldToken(undo));
    expect(wayUnder(chord(heldToken(undo)))).toEqual([0, 1]);
    for (const press of [chord(undo), chord(undo, true), chord(redo)]) expect(wayUnder(press), JSON.stringify(press)).toEqual([0, 0]);
    // The key stays the other command's while it is down: its repeat after Ctrl is let go pans nothing.
    fireEvent.keyDown(window, chord(undo));
    fireEvent.keyUp(window, { key: 'Control' });
    fireEvent.keyDown(window, { ...chord(heldToken(undo)), repeat: true });
    expect(keys.way()).toEqual([0, 0]);
    fireEvent.keyUp(window, chord(heldToken(undo)));
    // A pan key already down keeps panning when Ctrl joins it.
    fireEvent.keyDown(window, chord(heldToken(undo)));
    fireEvent.keyDown(window, { ...chord(undo), repeat: true });
    expect(keys.way()).toEqual([0, 1]);
    fireEvent.keyUp(window, chord(heldToken(undo)));
    expect(keys.way()).toEqual([0, 0]);
  });

  spec('UI-67', 'the slow key held with a pan key still pans, slowly, unless that combination is another command\'s shortcut', () => {
    const up = bound('camera.pan_up'), slow = bound('tool.constrain');
    expect(slow).toBe('shift');
    fireEvent.keyDown(window, { key: 'Shift', code: 'ShiftLeft', shiftKey: true });
    fireEvent.keyDown(window, chord(`shift+${up}`));
    expect(keys.way()).toEqual([0, 1]);
    expect(keys.factor()).toBe(CREEP_FACTOR);
    fireEvent.keyUp(window, chord(`shift+${up}`));
    rebind('view.toggle', `shift+${up}`);
    expect(wayUnder(chord(`shift+${up}`))).toEqual([0, 0]);
    fireEvent.keyUp(window, { key: 'Shift', code: 'ShiftLeft' });
    expect(wayUnder(chord(up))).toEqual([0, 1]);
  });

  spec('UI-67', 'a pan key or the teleport key held with Ctrl, Cmd or Alt moves nothing where that chord is no command\'s shortcut', () => {
    // Ctrl with Pan right's key is the browser's bookmark shortcut, and Alt with Pan left's key is no shortcut at all.
    const right = bound('camera.pan_right'), left = bound('camera.pan_left'), teleport = bound('view.teleport');
    for (const press of [chord(`ctrl+${right}`), chord(`ctrl+${right}`, true), chord(`alt+${left}`), chord(`ctrl+alt+${left}`)]) {
      expect(wayUnder(press), JSON.stringify(press)).toEqual([0, 0]);
    }
    fireEvent.keyDown(window, chord(`alt+${teleport}`));
    expect(keys.teleport()).toBe(false);
    fireEvent.keyUp(window, chord(`alt+${teleport}`));
    // A pan key the player moved onto a chord pans on that chord.
    rebind('camera.pan_up', 'alt+k');
    expect(wayUnder(chord('alt+k'))).toEqual([0, 1]);
  });

  spec('UI-67', 'letting Cmd go lets the pan keys go, since a key released under Cmd reports no release', () => {
    const up = bound('camera.pan_up');
    fireEvent.keyDown(window, chord(up));
    expect(keys.way()).toEqual([0, 1]);
    fireEvent.keyDown(window, { key: 'Meta', code: 'MetaLeft', metaKey: true });
    fireEvent.keyUp(window, { key: 'Meta', code: 'MetaLeft' });
    expect(keys.way()).toEqual([0, 0]);
  });

  spec('UI-67', 'the teleport key and a held command moved onto a letter answer no press that is another command\'s shortcut', () => {
    const teleport = bound('view.teleport');
    rebind('view.toggle', `shift+${teleport}`);
    fireEvent.keyDown(window, chord(`shift+${teleport}`));
    expect(keys.teleport()).toBe(false);
    fireEvent.keyUp(window, chord(`shift+${teleport}`));
    fireEvent.keyDown(window, chord(teleport));
    expect(keys.teleport()).toBe(true);
    fireEvent.keyUp(window, chord(teleport));
    expect(keys.teleport()).toBe(false);
    // Pan drag moved onto the letter Generate's shortcut ends on.
    const generate = bound('app.generate');
    rebind('camera.pan_drag', heldToken(generate));
    fireEvent.keyDown(window, chord(generate));
    expect(isCommandHeld('camera.pan_drag')).toBe(false);
    fireEvent.keyUp(window, chord(generate));
    fireEvent.keyDown(window, chord(heldToken(generate)));
    expect(isCommandHeld('camera.pan_drag')).toBe(true);
    fireEvent.keyUp(window, chord(heldToken(generate)));
    expect(isCommandHeld('camera.pan_drag')).toBe(false);
    // A modifier that is itself a held command stays down through the shortcuts pressed with it.
    expect(bound('selection.multi')).toBe('ctrl');
    fireEvent.keyDown(window, { key: 'Control', code: 'ControlLeft', ctrlKey: true });
    fireEvent.keyDown(window, chord(bound('history.undo')));
    expect(isCommandHeld('selection.multi')).toBe(true);
  });
});
