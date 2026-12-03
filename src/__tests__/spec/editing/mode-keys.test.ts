// @vitest-environment jsdom
/** A mode's shortcut pressed as a person presses it, beside a press on the mode's tile. */
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { resetStore } from '../../_support/store';
import { makeTemplate } from '../../_support/map-state';
import { runCommand } from '../../../editor/commands/run';
import { createDefaultRegistry } from '../../../rules';
import { PRESETS, type RunCommandId } from '../../../state/keymap/registry';
import { effectiveCombo } from '../../../state/keymap/resolve';
import { useKeybinds } from '../../../state/keymap/store';
import { toolbarContextOf } from '../../../state/keymap/toolbar';
import { splitCombo } from '../../../platform/input/combo';
import { useEditorStore } from '../../../state/store';
import { useEditorShortcuts } from '../../../ui/shell/use-editor-shortcuts';
import type { BuildMode } from '../../../state/editing/edit-mode';

const s = () => useEditorStore.getState();

/** Each mode's key and the mode its tile opens. */
const MODE_KEYS: ReadonlyArray<[RunCommandId, Exclude<BuildMode, null>]> = [
  ['surface.mountain', 'mountain'],
  ['surface.river', 'water'],
  ['surface.road', 'road'],
  ['app.generate', 'generate'],
];

/** Where the press starts: a tool picked in a mode, then another mode, each step a control's command. */
const STARTS: ReadonlyArray<[string, ReadonlyArray<[string, Record<string, unknown>]>]> = [
  ['Mountains with the rectangle, then no mode', [['mode.set', { mode: 'mountain' }], ['tool.shape', { value: 'rect' }], ['mode.set', { mode: 'none' }]]],
  ['Mountains with the rectangle, then Generate', [['mode.set', { mode: 'mountain' }], ['tool.shape', { value: 'rect' }], ['mode.set', { mode: 'generate' }]]],
  ['Roads with the line, then no mode', [['mode.set', { mode: 'road' }], ['tool.shape', { value: 'line' }], ['mode.set', { mode: 'none' }]]],
  ['Roads with the eraser, then Generate', [['mode.set', { mode: 'road' }], ['tool.erase', {}], ['mode.set', { mode: 'generate' }]]],
];

async function start(steps: ReadonlyArray<[string, Record<string, unknown>]>): Promise<void> {
  await act(async () => {
    resetStore();
    s().initMap(makeTemplate(24, 24), createDefaultRegistry());
    for (const [id, args] of steps) expect(await runCommand(id, args), `${id} ${JSON.stringify(args)}`).toMatchObject({ ok: true });
  });
}

/** What a press leaves: the mode, what it holds and remembers, and the region brush. */
const seen = () => ({ editMode: s().editMode, selectingRegion: s().selectingRegion, regionSelectionOwner: s().regionSelectionOwner });

/** A keydown spelling `combo`, as the keyboard sends it. */
function pressCombo(combo: string): void {
  const { key, ctrl, alt, shift } = splitCombo(combo);
  const code = /^[0-9]$/.test(key) ? `Digit${key}` : /^[a-z]$/.test(key) ? `Key${key.toUpperCase()}` : '';
  const event = new KeyboardEvent('keydown', { key: shift ? key.toUpperCase() : key, code, ctrlKey: ctrl, altKey: alt, shiftKey: shift, cancelable: true });
  act(() => { window.dispatchEvent(event); });
}

/** The mode tile's press: the deck presses none on the mode already open (`ui/shell/Shell.tsx`). */
async function pressTile(mode: Exclude<BuildMode, null>): Promise<void> {
  await act(async () => { await runCommand('mode.set', { mode: s().editMode.mode === mode ? 'none' : mode }); });
}

beforeEach(() => { useKeybinds.getState().resetAll(); });
afterEach(() => { useKeybinds.getState().resetAll(); });

describe('a mode\'s shortcut and its tile', () => {
  spec('EDIT-40', 'a mode\'s key, in every shortcut style that binds it, leaves the editor as its tile does, the tool the mode was left with included', async () => {
    const keys = renderHook(() => useEditorShortcuts({ toggleMenu: () => {} }));
    const pressed = new Set<RunCommandId>();
    try {
      for (const preset of PRESETS) {
        act(() => { useKeybinds.getState().applyBinds(preset.binds); });
        for (const [label, steps] of STARTS) {
          for (const [id, mode] of MODE_KEYS) {
            await start(steps);
            const combo = effectiveCombo(useKeybinds.getState().overrides, id, toolbarContextOf(s()));
            if (!combo) continue;
            pressCombo(combo);
            const byKey = seen();
            await start(steps);
            await pressTile(mode);
            expect(byKey, `${preset.id}: ${combo} (${id}) from ${label}`).toEqual(seen());
            pressed.add(id);
          }
        }
      }
    } finally {
      keys.unmount();
    }
    expect([...pressed].sort(), 'every mode key is bound in some style').toEqual(MODE_KEYS.map(([id]) => id).sort());
  });

  spec('EDIT-40', 'a mode\'s key pressed on its open mode while the assistant paints its region keeps the painted steps for the brush, as its tile does', async () => {
    const keys = renderHook(() => useEditorShortcuts({ toggleMenu: () => {} }));
    /** The assistant's brush painting two steps over `mode`, then the press, then the brush picked up again. */
    const stepsKept = async (mode: Exclude<BuildMode, null>, press: () => Promise<void> | void): Promise<number> => {
      await start([['mode.set', { mode }]]);
      act(() => {
        s().setSelectingRegion(true, 'agent');
        s().commitRegion([{ x: 2, y: 2 }]);
        s().commitRegion([{ x: 2, y: 2 }, { x: 3, y: 2 }]);
      });
      await press();
      expect(s().selectingRegion, 'the press ends the painting').toBe(false);
      act(() => { s().setSelectingRegion(true, 'agent'); });
      return s().regionUndoLane.length;
    };
    let pressed = 0;
    try {
      for (const preset of PRESETS) {
        act(() => { useKeybinds.getState().applyBinds(preset.binds); });
        for (const [id, mode] of MODE_KEYS) {
          await start([['mode.set', { mode }]]);
          const combo = effectiveCombo(useKeybinds.getState().overrides, id, toolbarContextOf(s()));
          if (!combo) continue;
          const byKey = await stepsKept(mode, () => pressCombo(combo));
          expect(byKey, `${preset.id}: ${combo} (${id})`).toBe(await stepsKept(mode, () => pressTile(mode)));
          expect(byKey, `${preset.id}: ${combo} (${id}) keeps both steps`).toBe(2);
          pressed++;
        }
      }
    } finally {
      keys.unmount();
    }
    expect(pressed, 'some style binds a mode key').toBeGreaterThan(0);
  });
});
