import { describe, it, expect } from 'vitest';
import { DrawingTool } from '../../../../tools/pointer/paint/drawing-tool';
import { EraserTool } from '../../../../tools/pointer/paint/eraser';
import { placeTileCell } from '../../../../tools/pointer/paint/tile-coating';
import { TerrainType, type MacroCoord } from '../../../../core/model/types';
import { makeState, setTerrain, makeExecutor } from '../../../_support/map-state';
import { makeToolCtx, objectsByCatalog, arm } from '../../../_support/tool-ctx';
import { cell, point } from '../../../_support/grid';

const exec = (state: any) => makeExecutor(state);
const m = (x: number, y: number): MacroCoord => ({ x, y });

describe('DrawingTool: tile surface', () => {
  it('brush places a single tile (size 1)', () => {
    const state = makeState(10, 10);
    const tool = new DrawingTool();
    const ctx = makeToolCtx(state, exec(state));
    arm(ctx, { contentType: 'road', shape: 'free' });
    tool.onPointerDown(cell(m(5, 5)), point(m(5, 5)), ctx);
    tool.onPointerUp(cell(m(5, 5)), point(m(5, 5)), ctx);
    const t = objectsByCatalog(state, 'path-overgrown-dirt');
    expect(t.length).toBe(1);
    expect(t[0]!.position).toEqual({ x: 5, y: 5 });
  });

  it('rect fills its footprint with tiles', () => {
    const state = makeState(10, 10);
    const tool = new DrawingTool();
    const ctx = makeToolCtx(state, exec(state));
    arm(ctx, { contentType: 'road', shape: 'rect' });
    tool.onPointerDown(cell(m(2, 2)), point(m(2, 2)), ctx);
    tool.onPointerUp(cell(m(4, 4)), point(m(4, 4)), ctx);
    expect(objectsByCatalog(state, 'path-overgrown-dirt').length).toBe(9); // 3x3
  });

  it('does not paint terrain in tile mode', () => {
    const state = makeState(10, 10);
    const tool = new DrawingTool();
    const ctx = makeToolCtx(state, exec(state));
    arm(ctx, { contentType: 'road', shape: 'free' });
    tool.onPointerDown(cell(m(7, 7)), point(m(7, 7)), ctx);
    tool.onPointerUp(cell(m(7, 7)), point(m(7, 7)), ctx);
    expect(state.cells[7]![7]!.terrain).toBeNull();
  });
});

describe('EraserTool: tile surface', () => {
  it('removes a tile under the brush and leaves terrain', () => {
    const state = makeState(10, 10);
    // The flat trait checks pos+1 on both axes, so all four cells share one elevation.
    setTerrain(state, 5, 5, TerrainType.Mountain, 2);
    setTerrain(state, 6, 5, TerrainType.Mountain, 2);
    setTerrain(state, 5, 6, TerrainType.Mountain, 2);
    setTerrain(state, 6, 6, TerrainType.Mountain, 2);
    const e = exec(state);
    placeTileCell(m(5, 5), makeToolCtx(state, e), new Set());
    expect(objectsByCatalog(state, 'path-overgrown-dirt').length).toBe(1);

    const tileCtx = makeToolCtx(state, e, 1, { contentType: 'road' });
    const eraser = new EraserTool();
    eraser.onPointerDown(cell(m(5, 5)), point(m(5, 5)), tileCtx);
    eraser.onPointerUp(cell(m(5, 5)), point(m(5, 5)), tileCtx);

    expect(objectsByCatalog(state, 'path-overgrown-dirt').length).toBe(0);
    expect(state.cells[5]![5]!.terrain?.type).toBe(TerrainType.Mountain); // terrain untouched
  });
});
