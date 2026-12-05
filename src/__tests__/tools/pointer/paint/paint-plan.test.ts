import { describe, it, expect } from 'vitest';
import { TerrainType, type MacroCoord } from '../../../../core/model/types';
import { DrawingTool } from '../../../../tools/pointer/paint/drawing-tool';
import { rectCells } from '../../../../core/grid/shapes';
import { CommandExecutor } from '../../../../core/commands/command-executor';
import { makeState, makeExecutor, setTerrain } from '../../../_support/map-state';
import { makeToolCtx, arm } from '../../../_support/tool-ctx';
import { cell, point } from '../../../_support/grid';

const m = (x: number, y: number): MacroCoord => ({ x, y });

function exec(state: any): CommandExecutor {
  return makeExecutor(state);
}

describe('paint-plan: a figure sheds its off-map cells before anything validates them', () => {

  it('paints the in-bounds part of a straddling rect exactly as the same rect painted fully inside the map', () => {
    // Baseline: the same 10x10 rect, fully inside a big enough map, at the same build floor.
    const baseline = makeState(40, 40);
    const bTool = new DrawingTool();
    const bCtx = makeToolCtx(baseline, exec(baseline), 1, { shape: 'rect', contentType: 'mountain' });
    bTool.onPointerDown(cell(m(15, 15)), point(m(15, 15)), bCtx);
    bTool.onPointerUp(cell(m(24, 24)), point(m(24, 24)), bCtx);

    // Straddling: the identical rect (same origin), but the map ends at 20x20 so half of it is off-map.
    const straddling = makeState(20, 20);
    const sTool = new DrawingTool();
    const sCtx = makeToolCtx(straddling, exec(straddling), 1, { shape: 'rect', contentType: 'mountain' });
    sTool.onPointerDown(cell(m(15, 15)), point(m(15, 15)), sCtx);
    sTool.onPointerUp(cell(m(24, 24)), point(m(24, 24)), sCtx);

    // Every in-bounds cell of the rect must match the baseline exactly.
    for (const c of rectCells(m(15, 15), m(19, 19))) {
      const got = straddling.cells[c.y]![c.x]!.terrain?.elevation ?? 0;
      const want = baseline.cells[c.y]![c.x]!.terrain?.elevation ?? 0;
      expect(got, `cell (${c.x},${c.y})`).toBe(want);
    }
  });

  it('a brush dab straddling the map edge still raises its in-bounds cells past layer 1', () => {
    // An off-map neighbour refuses the whole batch (V-MTN-02) and a brush dab never retries per cell,
    // so a dab that keeps its footprint atomic has to plan the in-bounds cells on their own or painting
    // near any edge above floor 1 silently caps at layer 1.
    const state = makeState(20, 20);
    for (let y = 0; y <= 10; y++) for (let x = 0; x <= 10; x++) setTerrain(state, x, y, TerrainType.Mountain, 1);
    const tool = new DrawingTool();
    const ctx = makeToolCtx(state, exec(state), 21); // a 21x21 dab centred on the corner: half off-map
    tool.onPointerDown(cell(m(0, 0)), point(m(0, 0)), ctx);
    arm(ctx, { contentType: 'mountain', shape: 'free' });
    tool.onPointerUp(cell(m(0, 0)), point(m(0, 0)), ctx);
    expect(state.cells[0]![0]!.terrain?.elevation).toBe(2);
    expect(state.cells[5]![5]!.terrain?.elevation).toBe(2);
  });
});
