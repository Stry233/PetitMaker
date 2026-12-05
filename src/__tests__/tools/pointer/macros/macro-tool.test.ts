/**
 * The macro tool: what a press builds, and what makes each press its own.
 *
 * The tool reads the armed macro and the live editor from the context (the pointer machine hands
 * it only coordinates), so the setup here builds a `ToolContext` directly: a map, a macro armed via
 * `armedMacro`, and a minimal overlay/translator for the overlay-facing assertions.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { CommandExecutor } from '../../../../core/commands/command-executor';
import type { GridState, MacroCoord } from '../../../../core/model/types';
import { MacroTool } from '../../../../tools/pointer/macros/macro-tool';
import { makeState, makeExecutor } from '../../../_support/map-state';
import { makeToolCtx, type ToolCtxOver } from '../../../_support/tool-ctx';
import { cell, point } from '../../../_support/grid';

function installMap(): { state: GridState; exec: CommandExecutor } {
  const state = makeState(32, 32);
  const exec = makeExecutor(state);
  return { state, exec };
}

function ctxFor(state: GridState, exec: CommandExecutor, over: ToolCtxOver = {}) {
  const overlay = { showGhost: vi.fn(), clearGhost: vi.fn() };
  const ctx = makeToolCtx(state, exec, 1, { armedMacro: 'raise', overlay: overlay as any, ...over });
  return { ctx, overlay };
}

const at = (x: number, y: number): MacroCoord => ({ x, y });

afterEach(() => {
  vi.useRealTimers();
});

describe('a press', () => {
  it('lays one per press, each its own undo entry, at the cell it names', () => {
    const { state, exec } = installMap();
    const { ctx } = ctxFor(state, exec);
    const tool = new MacroTool();
    tool.onActivate();

    tool.onPointerDown(cell(at(10, 10)), point({ x: 10, y: 10 }), ctx);
    tool.onPointerUp(cell(at(10, 10)), point({ x: 10, y: 10 }), ctx);
    expect(exec.historyDepth()).toBe(1);
    expect(state.cells[10]![10]!.terrain?.elevation).toBe(2);

    tool.onPointerDown(cell(at(22, 22)), point({ x: 22, y: 22 }), ctx);
    tool.onPointerUp(cell(at(22, 22)), point({ x: 22, y: 22 }), ctx);
    expect(state.cells[22]![22]!.terrain?.elevation).toBe(2);
    expect(exec.historyDepth()).toBe(2);

    exec.undo();
    exec.undo();
    expect(exec.historyDepth()).toBe(0);
  });

  it('does nothing off the buildable ground the badge already refuses', () => {
    const { state, exec } = installMap();
    const { ctx } = ctxFor(state, exec);
    const tool = new MacroTool();
    expect(tool.canActAt(cell(at(-1, 0)), ctx)).toBe(false);
    tool.onPointerDown(cell(at(-1, 0)), point({ x: -1, y: 0 }), ctx);
    expect(exec.historyDepth()).toBe(0);
    void state;
  });
});
