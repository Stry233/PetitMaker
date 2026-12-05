import { describe, it, expect } from 'vitest';
import { DrawingTool } from '../../../../tools/pointer/paint/drawing-tool';
import { finishPaintStroke } from '../../../../tools/pointer/paint/stroke-finish';
import type { EdgeCutCtx } from '../../../../tools/trim/auto-edge-cut';
import { CommandType, TerrainType, type Command, type GridState, type MacroCoord } from '../../../../core/model/types';
import type { CommandExecutor } from '../../../../core/commands/command-executor';
import { line4 } from '../../../../core/grid/shapes';
import { roadLookup } from '../../../../state/object-index';
import { makeState, makeExecutor, setTerrain } from '../../../_support/map-state';
import { makeToolCtx, arm } from '../../../_support/tool-ctx';
import { cell, point } from '../../../_support/grid';

const exec = (state: any) => makeExecutor(state);
const m = (x: number, y: number): MacroCoord => ({ x, y });
const elevAt = (state: any, x: number, y: number) => state.cells[y]?.[x]?.terrain?.elevation ?? 0;

describe('DrawingTool: fast-drag continuity', () => {
  it('[EDIT-04] a single far move paints every cell on the 4-connected path (no gaps)', () => {
    const state = makeState(12, 12);
    const ex = exec(state);
    const tool = new DrawingTool();
    const ctx = makeToolCtx(state, ex, 1);
    arm(ctx, { contentType: 'mountain', shape: 'free' });
    tool.onPointerDown(cell(m(2, 2)), point(m(2, 2)), ctx);  // start
    tool.onPointerMove(cell(m(7, 5)), point(m(7, 5)), ctx);  // One fast jump (+5, +3): no intermediate samples
    tool.onPointerUp(cell(m(7, 5)), point(m(7, 5)), ctx);
    // every cell along the interpolated 4-connected path is painted, not only the endpoints
    for (const p of line4(2, 2, 7, 5)) expect(elevAt(state, p.x, p.y), `(${p.x},${p.y}) painted`).toBe(1);
  });
});

// Atomic undo: with auto-trim on, the trim/fill commands fold into the
// last block entry of the stroke: undo steps are block creations only.
describe('DrawingTool: auto-trim undo folding (ATOMIC UNDO)', () => {
  it('[EDIT-19] a click with auto-trim on undoes in ONE step (block + its trims together)', () => {
    const state = makeState(10, 10);
    const ex = exec(state);
    const tool = new DrawingTool();
    const ctx = makeToolCtx(state, ex, 1, { autoEdgeCut: 'round' });
    arm(ctx, { contentType: 'mountain', shape: 'free' });
    tool.onPointerDown(cell(m(5, 5)), point(m(5, 5)), ctx);
    tool.onPointerUp(cell(m(5, 5)), point(m(5, 5)), ctx);

    expect(state.cells[5]![5]!.terrain?.corners, 'isolated cell got rounded').toEqual(['fan', 'fan', 'fan', 'fan']);
    expect(ex.historyDepth(), 'paint + trims = one history entry').toBe(1);
    ex.undo();
    expect(state.cells[5]![5]!.terrain ?? null, 'one undo removes the block (and its trims)').toBeNull();
  });
});

function ctxOf(state: GridState, ex: CommandExecutor): EdgeCutCtx {
  return {
    state,
    roads: roadLookup(state),
    execute: (cmd) => ex.execute(cmd),
  };
}

const paint = (cells: MacroCoord[], terrainType: TerrainType, elevation: number): Command =>
  ({ type: CommandType.PaintTerrain, cells, terrainType, elevation } as Command);

describe('the trim sweep and locked layers', () => {
  it.each(['round', 'rect'] as const)('leaves a neighbour standing on a locked layer unreshaped with %s', mode => {
    const state = makeState(10, 10);
    setTerrain(state, 7, 2, TerrainType.Mountain, 3);
    state.lockedLayers.add(2);
    const locked = structuredClone(state.cells[2]![7]!.terrain);
    const ex = makeExecutor(state);
    const start = ex.beginStroke();
    const cells: MacroCoord[] = [{ x: 6, y: 3 }, { x: 5, y: 3 }];
    ex.execute(paint(cells, TerrainType.Water, 0));
    const outcome = finishPaintStroke(ctxOf(state, ex), { stroke: start, terrainCells: cells, trim: mode });
    expect(outcome.committed).toBe(true);
    expect(state.cells[2]![7]!.terrain).toEqual(locked);
  });

  it('leaves a neighbour standing on a hidden layer unreshaped', () => {
    const state = makeState(10, 10);
    setTerrain(state, 7, 2, TerrainType.Mountain, 3);
    const hidden = structuredClone(state.cells[2]![7]!.terrain);
    const ex = makeExecutor(state);
    const start = ex.beginStroke();
    const cells: MacroCoord[] = [{ x: 6, y: 3 }, { x: 5, y: 3 }];
    ex.execute(paint(cells, TerrainType.Water, 0));
    finishPaintStroke(ctxOf(state, ex), { stroke: start, terrainCells: cells, trim: 'round', layerVisibility: { 3: false } });
    expect(state.cells[2]![7]!.terrain).toEqual(hidden);
  });
});
