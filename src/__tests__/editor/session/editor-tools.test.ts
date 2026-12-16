/** The live editor's tools over a map that is parked and brought back: the map keeps its executor,
 *  and only the tools on duty answer whether one of its gestures is under way. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore } from '../../../state/store';
import { resetStore } from '../../_support/store';
import { makeState, makeTemplate } from '../../_support/map-state';
import { createDefaultRegistry } from '../../../rules';
import { startEditorTools } from '../../../editor/session/editor-tools';
import { parkLiveEditor, restoreParkedMap } from '../../../editor/live/context';
import { holdEditInFlight } from '../../../state/session/edits-in-flight';
import { ToolType } from '../../../state/editing/vocabulary';
import { world } from '../../spec/_world';

describe('a map parked and brought back', () => {
  beforeEach(() => { resetStore(); });

  it('is asked about a gesture by the tools on duty alone, however often it was parked', () => {
    useEditorStore.getState().initMap(makeTemplate(30, 30), createDefaultRegistry());
    const exec = useEditorStore.getState().commandExecutor!;
    let asked = 0;
    const watch = exec.watchGesture.bind(exec);
    vi.spyOn(exec, 'watchGesture').mockImplementation((under) => watch(() => { asked++; return under(); }));
    const stop = startEditorTools();
    const ask = (): number => { asked = 0; exec.heldOpen(); return asked; };
    const onDuty = ask();
    expect(onDuty).toBeGreaterThan(0);

    for (let round = 0; round < 5; round++) {
      const parked = parkLiveEditor(null, null)!;
      useEditorStore.getState().loadMap(makeState(16, 16), createDefaultRegistry());
      expect(ask(), 'while parked').toBe(0);
      restoreParkedMap(parked);
      expect(useEditorStore.getState().commandExecutor).toBe(exec);
      expect(ask(), `after restore ${round + 1}`).toBe(onDuty);
    }

    const release = holdEditInFlight(() => {}, 'hand');
    expect(exec.heldOpen()).toBe(true);
    release();
    expect(exec.heldOpen()).toBe(false);
    stop();
    expect(ask(), 'with the tools stopped').toBe(0);
  });
});

describe('tools put down and taken up again on one map', () => {
  it('hold a stroke open from their next press to its release', () => {
    const w = world();
    const at = w.openGround(3, 3);
    w.sandbox.pick({ tool: ToolType.TerrainBrush, shape: 'free' });
    const exec = w.sandbox.executor;
    expect(exec.heldOpen()).toBe(false);
    w.sandbox.pointerDown({ x: at.x + 0.5, y: at.y + 0.5 });
    expect(exec.heldOpen()).toBe(true);
    w.sandbox.pointerUp();
    expect(exec.heldOpen()).toBe(false);
  });
});
