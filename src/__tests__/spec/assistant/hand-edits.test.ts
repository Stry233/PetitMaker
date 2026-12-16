/**
 * By-hand editing while a job runs, through the map's own tool manager: a press is a gesture in progress until its release
 * or its cancel, and the assistant's write waits for it and lands as a step of its own.
 */
import { beforeEach, describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { world } from '../_world';
import { brush } from '../editing/_editing';
import { resetStore } from '../../_support/store';
import { executeToolCall, type AgentToolDeps } from '../../../agent/tools';
import { groundUnder } from '../../../agent/tools/reading/serialize';
import { useEditorStore } from '../../../state/store';
import { holdEditInFlight } from '../../../state/session/edits-in-flight';
import { startEditorTools } from '../../../editor/session/editor-tools';
import { createDefaultRegistry } from '../../../rules';
import { makeTemplate } from '../../_support/map-state';

const PAINT = { shape: 'rect', x1: 20, y1: 20, x2: 21, y2: 21, terrain: 'mountain', elevation: 1 };

describe('a press on the map while a job runs', () => {
  beforeEach(() => { resetStore(); });

  spec('ASST-52', 'the press is a gesture in progress until it is released or cancelled', () => {
    const w = world();
    const exec = w.sandbox.executor;
    const pointer = brush(w);
    expect(exec.heldOpen()).toBe(false);
    pointer.press({ x: 8, y: 8 });
    expect(exec.heldOpen()).toBe(true);
    pointer.move({ x: 9, y: 8 });
    expect(exec.heldOpen()).toBe(true);
    pointer.release({ x: 9, y: 8 });
    expect(exec.heldOpen()).toBe(false);
    pointer.press({ x: 12, y: 12 });
    pointer.cancel();
    expect(exec.heldOpen()).toBe(false);
  });

  spec('ASST-52', 'an edit of the assistant\'s waits for the figure being drawn, which stays one step of the hand\'s', async () => {
    const w = world();
    const exec = w.sandbox.executor;
    const pointer = brush(w, { shape: 'rect' });
    let waits = 0;
    const deps = {
      getState: () => w.state, getExecutor: () => exec, getRegion: () => [],
      // The hand moves on and lets go while the assistant's call waits.
      pause: async () => { if (++waits === 2) { pointer.move({ x: 29, y: 29 }); pointer.release({ x: 29, y: 29 }); } },
    } as unknown as AgentToolDeps;
    const depth = exec.historyDepth();
    pointer.press({ x: 28, y: 28 });
    const painted = await executeToolCall({ id: 'p1', name: 'paint_terrain', input: PAINT }, deps);
    expect(painted.isError).toBe(false);
    expect(groundUnder(w.state, 20, 20).kind).toBe('mountain');
    expect(groundUnder(w.state, 28, 28).kind).toBe('mountain');
    const steps = exec.getUndoEntries().slice(depth).map((entry) => exec.sourceOf(entry)?.tool ?? 'hand');
    expect(steps).toEqual(['hand', 'agent']);
    // A press that is cancelled while the assistant is refused leaves the history as it was.
    pointer.press({ x: 30, y: 24 });
    const refused = await executeToolCall({ id: 'p2', name: 'paint_terrain', input: { ...PAINT, x1: 24, x2: 25 } }, { ...deps, pause: async () => {} });
    expect(refused.content).toContain('The user is editing the map just now');
    pointer.cancel();
    expect(groundUnder(w.state, 24, 20).kind).not.toBe('mountain');
    expect(groundUnder(w.state, 20, 20).kind).toBe('mountain');
    expect(exec.getUndoEntries().slice(depth).map((entry) => exec.sourceOf(entry)?.tool ?? 'hand')).toEqual(['hand', 'agent']);
  });

  spec('ASST-52', 'whatever is still landing on the live map by hand or by a build is a gesture in progress', () => {
    useEditorStore.getState().initMap(makeTemplate(30, 30), createDefaultRegistry());
    const stop = startEditorTools();
    const exec = useEditorStore.getState().commandExecutor!;
    expect(exec.heldOpen()).toBe(false);
    // An object being dragged or a card being carried, and a Generate card's replay, as the page holds them.
    for (const by of ['hand', 'build'] as const) {
      const release = holdEditInFlight(() => {}, by);
      expect(exec.heldOpen(), by).toBe(true);
      release();
      expect(exec.heldOpen(), by).toBe(false);
    }
    stop();
  });
});
