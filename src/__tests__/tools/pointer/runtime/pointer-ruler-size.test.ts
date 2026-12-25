/** The pointer context: a tool is told the cell size its view draws rulers for. */
import { describe, expect, it } from 'vitest';
import { resolvePointer } from '../../../../tools/pointer/runtime/pointer';
import type { Tool, ToolContext, ViewProjection } from '../../../../tools/pointer/runtime';
import { PLACEMENT_GRID } from '../../../../core/game/profile';

const tool = { grid: () => PLACEMENT_GRID } as unknown as Tool<typeof PLACEMENT_GRID>;
const projection = (rulerCellPixels?: () => number): ViewProjection => ({
  screenToPoint: () => ({ x: 3.2, y: 4.7 }),
  cellToScreen: () => ({ x: 0, y: 0, scale: 40 }),
  ...(rulerCellPixels ? { rulerCellPixels } : {}),
} as unknown as ViewProjection);

describe('the ruler size a pointer context carries', () => {
  it('is the size a view names when it sizes its rulers by the map', () => {
    const ctx = {} as ToolContext;
    resolvePointer({ projection: projection(() => 5) }, tool, ctx, 10, 10);
    expect([ctx.cellPixels, ctx.rulerCellPixels]).toEqual([40, 5]);
  });

  it('is a cell on screen in a view that names none', () => {
    const ctx = {} as ToolContext;
    resolvePointer({ projection: projection() }, tool, ctx, 10, 10);
    expect(ctx.rulerCellPixels).toBe(40);
  });
});
