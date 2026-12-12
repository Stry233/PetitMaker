// @vitest-environment jsdom
/**
 * The assistant beside the hand, over the real pointer machine, tool manager and tour: nothing the assistant runs ends a
 * press the user holds or takes the map's history back, and a press that can no longer end holds nothing off.
 */
import { afterEach, describe, expect, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { usePointerInteraction } from '../../../view/interaction/use-pointer-interaction';
import { registerToolManager, setActiveView } from '../../../view/active-view';
import type { ActiveView } from '../../../tools/pointer/runtime';
import { ToolType } from '../../../state/editing/vocabulary';
import { useEditorStore } from '../../../state/store';
import { ToolManager } from '../../../tools/pointer/runtime/tool-manager';
import { editorToolWiring } from '../../../editor/session/tool-wiring';
import { tourCards } from '../../../ui/chrome/tour/deck';
import { makeExecutor, makeState } from '../../_support/map-state';
import { headlessViewVerbs, makeStubView } from '../../_support/tool-manager';
import { armedEditMode, setStoreState } from '../../_support/store';
import { spec } from '../../_support/spec';
import { createExecutor } from '../../../agent/exec/executor';
import type { AgentToolDeps } from '../../../agent/tools';
import { listCommands, runCommand, type CommandInfo } from '../../../editor/commands/run';
import { paintTerrainCommand } from '../../../core/model/command-build';
import { TerrainType } from '../../../core/model/types';
import { groundUnder } from '../../../agent/tools/reading/serialize';
import { editsInFlight } from '../../../state/edits-in-flight';

function Host() {
  const ref = useRef<HTMLDivElement>(null);
  usePointerInteraction(ref);
  return <div ref={ref} data-testid="canvas" />;
}

function pointer(target: EventTarget, type: string, at: [number, number]): void {
  const event = new MouseEvent(type, { bubbles: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: at[0], clientY: at[1] });
  Object.defineProperties(event, { pointerType: { value: 'mouse' }, pointerId: { value: 1 } });
  act(() => { target.dispatchEvent(event); });
}

afterEach(() => { cleanup(); act(() => { useEditorStore.getState().finishTour(); }); registerToolManager(null); setActiveView(null); });

const stubView = (): ActiveView => ({
  projection: {
    screenToPoint: (x: number, y: number) => ({ x: x / 10, y: y / 10 }),
    cellToScreen: (x: number, y: number) => ({ x: x * 10, y: y * 10, scale: 10 }),
  },
  overlay: {
    showGhost: vi.fn(), showGhostSpans: vi.fn(), clearGhost: vi.fn(), clearHover: vi.fn(), showHover: vi.fn(), clearSelection: vi.fn(), showSelection: vi.fn(),
    flashCommit: vi.fn(), showPlacementGhost: vi.fn(),
  },
  camera: { pan: vi.fn(), zoomBy: vi.fn() },
  ...headlessViewVerbs(),
}) as unknown as ActiveView;

/** The editor with a mountain brush armed and a job's tools over its map; `showMe` stands a Show me first. */
function live(opts: { showMe?: boolean; admit?: AgentToolDeps['admit'] } = {}) {
  const state = makeState(32, 32), executor = makeExecutor(state);
  setStoreState({
    gridState: state, commandExecutor: executor, regions: {}, selectingRegion: false, selection: [], autoEdgeCut: 'off', tourRunning: false,
    ...armedEditMode({ tool: ToolType.TerrainBrush, content: 'mountain' }),
  });
  const manager = new ToolManager(makeStubView(), executor, state, editorToolWiring());
  manager.setActiveTool(ToolType.TerrainBrush);
  registerToolManager(manager);
  setActiveView(stubView());
  const canvas = render(<Host />).getByTestId('canvas');
  if (opts.showMe) {
    const card = tourCards(true).findIndex((c) => c.kind === 'shape');
    act(() => { const s = useEditorStore.getState(); s.setTourRunning(true); s.setTourPhase({ kind: 'show', card, step: 1 }); useEditorStore.getState().poseTour({ mode: 'mountain' }); });
  }
  const region: { x: number; y: number }[] = [];
  for (let y = 4; y < 20; y++) for (let x = 4; x < 20; x++) region.push({ x, y });
  const deps: AgentToolDeps = {
    getState: () => state, getExecutor: () => executor, getRegion: () => region, interfaceLanguage: () => 'en', undoFloor: () => 0,
    listAppActions: () => listCommands(), runAppAction: (id, args) => runCommand(id, args), pause: async () => {},
    ...(opts.admit ? { admit: opts.admit } : {}),
  };
  const agent = createExecutor(deps);
  let n = 0;
  type Result = Promise<{ isError?: boolean; content: string }>;
  return {
    state, executor, canvas,
    ground: (x: number, y: number) => groundUnder(state, x, y).kind,
    run: (code: string) => agent.execute({ name: 'run_script', args: { code }, callId: `t${n++}` } as never) as Result,
    call: (name: string, args: Record<string, unknown>) => agent.execute({ name, args, callId: `t${n++}` } as never) as Result,
  };
}

/** A value each argument of `command` accepts by its kind; a command that asks more of a value refuses it. */
function fillerArgs(command: CommandInfo): Record<string, unknown> {
  return Object.fromEntries(command.args.filter((arg) => !arg.optional).map((arg) => [
    arg.name, arg.kind === 'boolean' ? true : arg.kind === 'number' ? arg.min : arg.kind === 'enum' ? arg.values[0] : 'x',
  ]));
}

describe('the assistant beside the hand, in the live editor', () => {
  const allow = { go: true, approved: true } as const;

  spec('ASST-31', 'no app action a job may run takes a step off the map\'s history, with a Show me standing or without', async () => {
    const job = (command: CommandInfo): boolean => command.target === 'app' && command.effect !== 'destroy' && !command.rewinds;
    const ids = listCommands().filter(job).map((command) => command.id);
    expect(ids.length).toBeGreaterThan(20);
    const rewound: string[] = [];
    for (const id of [...ids, 'tour.start']) {
      for (const showMe of [true, false]) {
        const w = live({ showMe });
        w.executor.execute(paintTerrainCommand([{ x: 12, y: 12 }, { x: 13, y: 12 }, { x: 12, y: 13 }, { x: 13, y: 13 }], TerrainType.Mountain, 1));
        const stood = w.executor.getUndoEntries();
        expect(stood.length).toBe(1);
        const command = listCommands().find((entry) => entry.id === id)!;
        await act(async () => {
          void Promise.resolve().then(() => runCommand(id, fillerArgs(command))).catch(() => {});
          await new Promise((resolve) => { setTimeout(resolve, 0); });
        });
        const after = w.executor.getUndoEntries();
        if (stood.some((entry, i) => after[i] !== entry) && !rewound.includes(id)) rewound.push(id);
        cleanup(); act(() => { useEditorStore.getState().finishTour(); }); registerToolManager(null); setActiveView(null);
      }
    }
    // The one command that ends a standing Show me is declared, so it is not among those a job may run; no other rewinds.
    expect(rewound).toEqual(['tour.start']);
    expect(listCommands().find((command) => command.id === 'tour.start')?.rewinds).toBe(true);
  });

  spec('ASST-52', 'a job cannot end a Show me under the user\'s drag: the drag paints, and the job\'s own write stays', async () => {
    const w = live({ showMe: true });
    await w.run('await raise(R(6, 6, 6, 6), 1);');
    expect(w.ground(6, 6)).toBe('mountain');
    const bare = w.ground(27, 25);
    pointer(w.canvas, 'pointerdown', [250, 250]);
    for (const x of [260, 270]) pointer(window, 'pointermove', [x, 250]);
    const listed = await w.call('list_app_actions', {});
    expect(listed.content).not.toContain('tour.start');
    const started = await w.call('run_app_action', { id: 'tour.start' });
    expect(started.isError).toBe(true);
    expect(useEditorStore.getState().tourBorrow).not.toBeNull();
    pointer(window, 'pointermove', [280, 250]);
    pointer(window, 'pointerup', [280, 250]);
    expect(w.ground(27, 25)).not.toBe(bare);
    expect(w.executor.historyDepth()).toBe(2);
    expect(w.ground(6, 6)).toBe('mountain');
  });

  spec('ASST-52', 'an app action that changes the app waits for a drag in progress as a write does; one that answers runs', async () => {
    const w = live();
    const bare = w.ground(25, 25);
    pointer(w.canvas, 'pointerdown', [250, 250]);
    pointer(window, 'pointermove', [260, 250]);
    const changing = await w.call('run_app_action', { id: 'camera.turn' });
    expect(changing.isError).toBe(true);
    expect(changing.content).toContain('The user is editing the map just now');
    const answering = await w.call('run_app_action', { id: 'window.status' });
    expect(answering.content).not.toContain('The user is editing the map just now');
    pointer(window, 'pointerup', [260, 250]);
    expect(w.ground(25, 25)).not.toBe(bare);
  });

  spec('ASST-52', 'a drag whose window lost focus ends at once as a release: the stroke stays as one undo step and no later write is held off', async () => {
    const w = live();
    const bare = w.ground(25, 25);
    pointer(w.canvas, 'pointerdown', [250, 250]);
    pointer(window, 'pointermove', [260, 250]);
    const drawn = w.ground(25, 25);
    expect(drawn).not.toBe(bare);
    expect(w.executor.heldOpen()).toBe(true);
    expect(editsInFlight('hand')).toBe(true);
    act(() => { window.dispatchEvent(new Event('blur')); });
    expect(w.executor.heldOpen()).toBe(false);
    expect(editsInFlight('hand')).toBe(false);
    expect(w.ground(25, 25)).toBe(drawn);
    expect(w.executor.historyDepth()).toBe(1);
    const result = await w.run('print((await raise(R(6, 6, 6, 6), 1)).text);');
    expect(result.isError).toBeFalsy();
    expect(w.ground(6, 6)).toBe('mountain');
    // The button comes up later, over the window again: the stroke was released already.
    pointer(window, 'pointerup', [300, 250]);
    expect(w.executor.historyDepth()).toBe(2);
    expect(w.ground(30, 25)).toBe(bare);
    w.executor.undo();
    w.executor.undo();
    expect(w.ground(25, 25)).toBe(bare);
    expect(w.executor.historyDepth()).toBe(0);
  });

  spec('ASST-52', 'a drag that left the map before its window lost focus keeps its stroke as well', async () => {
    const w = live();
    const bare = w.ground(25, 25);
    pointer(w.canvas, 'pointerdown', [250, 250]);
    for (const x of [260, 270, 280]) pointer(window, 'pointermove', [x, 250]);
    const drawn = w.ground(27, 25);
    expect(drawn).not.toBe(bare);
    const left = new MouseEvent('pointerleave', { bubbles: false, buttons: 1, clientX: 400, clientY: 250, relatedTarget: null });
    Object.defineProperties(left, { pointerType: { value: 'mouse' }, pointerId: { value: 1 } });
    act(() => { w.canvas.dispatchEvent(left); });
    expect(editsInFlight('hand')).toBe(true);
    act(() => { window.dispatchEvent(new Event('blur')); });
    expect(editsInFlight('hand')).toBe(false);
    expect(w.executor.heldOpen()).toBe(false);
    expect(w.ground(27, 25)).toBe(drawn);
    expect(w.executor.historyDepth()).toBe(1);
    w.executor.undo();
    expect(w.ground(27, 25)).toBe(bare);
  });

  spec('ASST-52', 'a planting hold released while its last burst is still building keeps its stroke the user\'s until it settles', async () => {
    const state = makeState(32, 32), executor = makeExecutor(state);
    setStoreState({
      gridState: state, commandExecutor: executor, regions: {}, selectingRegion: false, selection: [], autoEdgeCut: 'off',
      ...armedEditMode({ tool: ToolType.Macro, macro: 'patch-flora' as never, content: 'mountain' }),
    });
    let open!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    const offThread = { build: async () => { await gate; return null; }, preview: null };
    const manager = new ToolManager(stubView() as never, executor, state, { ...editorToolWiring(), offThread });
    manager.syncArming();
    manager.handlePointerDown(120, 120, 0, 4);
    manager.handlePointerUp(120, 120, 10, 300);
    expect(executor.heldOpen()).toBe(true);
    open();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(executor.heldOpen()).toBe(false);
  });

  spec('ASST-78', 'a script whose write a Show me took with it when it ended says the write is gone, failed or not', async () => {
    for (const ending of ['throw new Error("late");', 'print("done");']) {
      let w!: ReturnType<typeof live>;
      let asked = 0;
      w = live({ showMe: true, admit: async () => { if (asked++ === 1) act(() => { useEditorStore.getState().leaveShowMe(); }); return allow; } });
      const result = await w.run(`print((await raise(R(6, 6, 6, 6), 1)).text);\ntry { await tools.paint_terrain({ nonsense: 1 }); } catch (e) {}\n${ending}`);
      expect(w.ground(6, 6)).not.toBe('mountain');
      expect(result.content).toContain('no longer in the map\'s history');
      expect(result.content).not.toMatch(/stays? on the map/);
      cleanup(); act(() => { useEditorStore.getState().finishTour(); }); registerToolManager(null); setActiveView(null);
    }
  });
});
