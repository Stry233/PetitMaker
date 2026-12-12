import { describe, it, expect } from 'vitest';
import { writesMap } from '../../../agent/core/tool-facts';
import { EventBus } from '../../../core/commands/event-bus';
import { createDefaultRegistry } from '../../../rules';
import type { EditorEvents } from '../../../state/editing/events';
import { makeState } from '../../_support/map-state';
import { roleToolNames, type AgentToolDeps } from '../../../agent/tools';
import { createExecutor } from '../../../agent/exec/executor';
import { shouldGate } from '../../../agent/core/loop/gates';
import { createExecutor as createCommandExecutor } from '../../../state/executor';
import { translate } from '../../../i18n/context';

function setup(w = 20, h = 20) {
  const state = makeState(w, h);
  const bus = new EventBus<EditorEvents>();
  const exec = createCommandExecutor(state, createDefaultRegistry(), bus);
  const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
  return { state, exec, deps };
}

describe('exec/executor', () => {
  it('a read tool runs clean and never touches the undo stack', async () => {
    const { exec, deps } = setup();
    const executor = createExecutor(deps);
    const before = exec.historyDepth();
    const r = await executor.execute({ callId: 't1', name: 'inspect_region', args: { x1: 0, y1: 0, x2: 2, y2: 2 } });
    expect(r.isError).toBe(false);
    expect(exec.historyDepth()).toBe(before);
  });

  it('[ASST-07] paint_terrain lands one undo step and the result carries detail.cells', async () => {
    const { exec, deps } = setup();
    const executor = createExecutor(deps);
    const before = exec.historyDepth();
    const r = await executor.execute({
      callId: 't2', name: 'paint_terrain',
      args: { rect: { x1: 2, y1: 2, x2: 4, y2: 4 }, terrain: 'mountain', elevation: 1 },
    });
    expect(r.isError).toBe(false);
    expect(exec.historyDepth()).toBe(before + 1);
    expect(r.detail?.cells).toBeGreaterThan(0);
  });

  it('[ASST-16] wide access is exactly clearing an area and handing work to a helper', () => {
    const { deps } = setup();
    const executor = createExecutor(deps);
    const wide = roleToolNames().filter((name) => executor.facts.access(name) === 'wide').sort();
    expect(wide).toEqual(['clear_area', 'delegate_task']);
  });

  it('checkpoint oversight gates delegate_task: the helper burst gets the one approval there is', () => {
    const { deps } = setup();
    const executor = createExecutor(deps);
    const ask = (tool: string): boolean => shouldGate({
      isWrite: writesMap(executor.facts, tool), isWide: executor.facts.access(tool) === 'wide',
      oversight: 'checkpoint', restApproved: false,
    });
    expect(ask('delegate_task')).toBe(true);
    expect(ask('place_object')).toBe(false); // an ordinary write still rides through checkpoint
  });

  it('[ASST-17] a question says the step and how much in words, never raw data or coordinates', () => {
    const { deps } = setup();
    const executor = createExecutor(deps);
    const placed = executor.describe({ name: 'place_object', args: { catalogId: 'building-myhouse', x: 3, y: 4 } });
    expect(placed).not.toContain('{');
    expect(placed).not.toContain('building-myhouse');
    const painted = executor.describe({ name: 'paint_terrain', args: { rect: { x1: 2, y1: 2, x2: 8, y2: 6 }, terrain: 'water', elevation: 0 } });
    expect(painted).toContain(translate('units.cells', { n: 35 }));
    for (const line of [placed, painted]) expect(line).not.toMatch(/\(\s*-?\d+\s*,\s*-?\d+\s*\)|→/);
  });

  it('an unknown tool name is reported as an isError result, not a throw', async () => {
    const { deps } = setup();
    const executor = createExecutor(deps);
    const r = await executor.execute({ callId: 't3', name: 'totally_bogus_tool', args: {} });
    expect(r.isError).toBe(true);
    expect(r.content).toContain('totally_bogus_tool');
  });

  it('a helper is offered the tools of a place builder, and none of the lead\'s protocol or history', () => {
    const names = roleToolNames({ subagent: true });
    expect(names).not.toContain('delegate_task');
    expect(names).not.toContain('update_plan');
    expect(names).not.toContain('suggest_reply');
    expect(names).not.toContain('list_app_actions');
    expect(names).not.toContain('run_app_action');
    expect(names).not.toContain('undo');
    expect(names).not.toContain('set_annotation');
    for (const name of ['inspect_region', 'draw_area', 'place_object', 'lay_route', 'check_build', 'load_skill']) expect(names).toContain(name);
  });

  it('delegate_task is an unknown tool to an executor given no delegate context', async () => {
    const { deps } = setup();
    const executor = createExecutor(deps);
    const r = await executor.execute({ callId: 't4', name: 'delegate_task', args: { task: 'x' } });
    expect(r.isError).toBe(true);
    expect(r.content).toBe('Unknown tool "delegate_task".');
  });
});
