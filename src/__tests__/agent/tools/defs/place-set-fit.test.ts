/**
 * place_set fits a frame too small for the set: it grows the frame from its top-left corner to the
 * set's size where the set stands whole there, and otherwise names the size it needs and frames
 * nearby where the whole set stands.
 */
import { describe, expect, it } from 'vitest';
import { createDefaultRegistry } from '../../../../rules';
import { createExecutor } from '../../../../state/executor';
import { executeToolCall, type AgentToolDeps } from '../../../../agent/tools';
import { makeState } from '../../../_support/map-state';

const call = (name: string, input: Record<string, unknown>) => ({ id: 't1', name, input });
const DINING = { kind: 'dining', facing: 'south', theme: 'cafe' };

function world() {
  const state = makeState(40, 24);
  const exec = createExecutor(state, createDefaultRegistry());
  const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
  return { state, exec, deps };
}

/** The whole set's size and piece count, laid in a frame large enough for it. */
async function wholeSet(): Promise<{ w: number; h: number; pieces: number }> {
  const { state, deps } = world();
  const done = await executeToolCall(call('place_set', { ...DINING, x1: 2, y1: 2, x2: 30, y2: 20 }), deps);
  const [, x1, y1, x2, y2] = /Laid the dining set in \((\d+),(\d+)\)-\((\d+),(\d+)\)/.exec(done.content)!.map(Number);
  return { w: x2! - x1! + 1, h: y2! - y1! + 1, pieces: state.objects.size };
}

describe('place_set frame fitting', () => {
  it('lays the whole set in the smallest frame that fits at the given corner, and names that frame', async () => {
    const whole = await wholeSet();
    const { state, deps } = world();
    const done = await executeToolCall(call('place_set', { ...DINING, x1: 4, y1: 4, x2: 5, y2: 5 }), deps);
    expect(done.isError, done.content).toBe(false);
    expect(state.objects.size).toBe(whole.pieces);
    expect(done.content).toContain(`grown to (4,4)-(${4 + whole.w - 1},${4 + whole.h - 1})`);
    expect(done.content).not.toContain('Left out');
  });

  it('refuses where the grown frame would leave the map, naming the size needed and frames nearby where the set stands', async () => {
    const whole = await wholeSet();
    const { state, exec, deps } = world();
    const depth = exec.historyDepth();
    const done = await executeToolCall(call('place_set', { ...DINING, x1: 39, y1: 23, x2: 39, y2: 23 }), deps);
    expect(done.isError).toBe(true);
    expect(done.content).toContain(`needs ${whole.w} by ${whole.h} cells`);
    expect(state.objects.size).toBe(0);
    expect(exec.historyDepth()).toBe(depth);
    const frames = [...done.content.slice(done.content.indexOf('nearby')).matchAll(/\((\d+),(\d+)\)-\((\d+),(\d+)\)/g)].map((m) => m.slice(1).map(Number));
    const offered = frames.filter(([x1, y1, x2, y2]) => x2! - x1! + 1 === whole.w && y2! - y1! + 1 === whole.h);
    expect(offered.length, done.content).toBeGreaterThan(0);
    expect(offered.length).toBeLessThanOrEqual(3);
    const [x1, y1, x2, y2] = offered[0]!;
    const laid = await executeToolCall(call('place_set', { ...DINING, x1, y1, x2, y2 }), deps);
    expect(laid.isError, laid.content).toBe(false);
    expect(state.objects.size).toBe(whole.pieces);
  });
});
