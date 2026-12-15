import { describe, expect, it, vi } from 'vitest';
import { PLACEMENT_GRID } from '../../../core/game/profile';
import { CellZone } from '../../../core/game/zones';
import { gridCell, mapPoint } from '../../../core/grid/grids';
import { placeObjectCommand } from '../../../core/model/command-build';
import { layBeadDesign, previewBeadDesign, suggestBeadOrigin } from '../../../editor/operations/bead-design';
import { adjustBeadCrop, drawBeadCrop } from '../../../tools/generation/facts';
import { buildBeadDesign, declaredColorPalette, type BeadFit, type SourceRect } from '../../../tools/generation/stencil';
import { BlueprintTool } from '../../../tools/pointer/blueprint';
import { HEADLESS_OVERLAY } from '../../../tools/pointer/runtime/host';
import { makeExecutor, makeState } from '../../_support/map-state';
import { arm, makeToolCtx } from '../../_support/tool-ctx';

const roads = declaredColorPalette('roads');
const pink = roads.find((entry) => entry.catalogId === 'path-pink-board')!;
const blue = roads.find((entry) => entry.catalogId === 'path-blue-board')!;

function options(fit: BeadFit, crop: SourceRect | null = null) {
  return { fit, crop, background: 'transparent' as const, contrast: 1, dither: false };
}

describe('a road bead design', () => {
  it('includes the 29 paths and excludes transparent overlays', () => {
    expect(roads).toHaveLength(29);
    expect(roads.every(({ catalogId }) => catalogId.startsWith('path-'))).toBe(true);
  });

  it('keeps an exact rectangular canvas with transparent source pixels and contain margins', () => {
    const source = { width: 2, height: 1, data: Uint8Array.of(219, 127, 150, 255, 0, 0, 0, 0) };
    const design = buildBeadDesign(source, { width: 2, height: 3 }, roads, options('contain'));
    expect(design).toEqual({ width: 2, height: 3, cells: [null, null, pink, null, null, null] });
  });

  it('fills every destination cell with cover and keeps a free crop in proportion', () => {
    const source = { width: 2, height: 1, data: Uint8Array.of(219, 127, 150, 255, 95, 129, 165, 255) };
    const size = { width: 2, height: 4 };
    const center = buildBeadDesign(source, size, roads, options('cover'));
    const left = buildBeadDesign(source, size, roads, options('manual', { x: 0, y: 0, width: 1, height: 1 }));
    expect(center?.cells).toEqual([pink, blue, pink, blue, pink, blue, pink, blue]);
    expect(left?.cells).toEqual([null, null, pink, pink, pink, pink, null, null]);
  });

  it('draws a crop in reverse and resizes one axis while keeping the opposite edge anchored', () => {
    const image = { width: 80, height: 40 };
    const crop = drawBeadCrop(image, { x: 68, y: 34 }, { x: 12, y: 6 });
    expect(crop).toEqual({ x: 12, y: 6, width: 56, height: 28 });
    const wider = adjustBeadCrop(image, crop, { x: 35, y: 9 }, { x: 1, y: 0 });
    expect(wider).toEqual({ x: 12, y: 6, width: 68, height: 28 });
    expect(adjustBeadCrop(image, wider, { x: 0, y: 90 }, { x: 0, y: -1 })).toEqual({ x: 12, y: 33, width: 68, height: 1 });
    expect(adjustBeadCrop(image, crop, { x: -40, y: 45 })).toEqual({ x: 0, y: 12, width: 56, height: 28 });
  });

  it('suggests a clear place near the centre when that canvas would overlap a road', () => {
    const state = makeState(16, 16);
    const executor = makeExecutor(state);
    const centre = { x: 7, y: 7 };
    const occupied = { id: 'road', catalogId: pink.catalogId, position: centre, elevation: 0, rotation: 0 as const };
    expect(executor.execute(placeObjectCommand(occupied)).success).toBe(true);
    const origin = suggestBeadOrigin(state, { width: 1, height: 1 }, centre);
    expect(Math.abs(origin.x - centre.x) + Math.abs(origin.y - centre.y)).toBe(1);
  });

  it('previews and places the same materials, skips unbuildable ground, and undoes the whole lay', () => {
    const state = makeState(16, 16);
    state.cells[5]![8]!.zone = CellZone.Void;
    const executor = makeExecutor(state);
    const editor = { state, executor, registry: executor.getRegistry() };
    const old = { id: 'old-road', catalogId: 'path-square-brick', position: { x: 6, y: 5 }, elevation: 0, rotation: 0 as const };
    expect(executor.execute(placeObjectCommand(old)).success).toBe(true);
    const design = { width: 4, height: 1, cells: [pink, null, blue, pink] };
    const origin = { x: 5, y: 5 };
    const preview = previewBeadDesign(editor, design, origin);
    expect(preview).toMatchObject({ placed: 2, skipped: 1 });
    expect([...state.objects.values()]).toEqual([old]);
    expect(layBeadDesign(editor, design, origin)).toEqual({ placed: 2, skipped: 1 });
    const materials = (objects: typeof state.objects) => [...objects.values()].map(({ position, catalogId }) => [position, catalogId]);
    expect(materials(state.objects)).toEqual(materials(preview.state.objects));
    expect(materials(state.objects)).toContainEqual([{ x: 7, y: 5 }, blue.catalogId]);
    executor.undo();
    expect([...state.objects.values()]).toEqual([old]);
  });

  it('holds the chart by its centre, previews only buildable roads and places them at that position', () => {
    const state = makeState(16, 16);
    state.cells[5]![7]!.zone = CellZone.Void;
    const executor = makeExecutor(state);
    const editor = { state, executor, registry: executor.getRegistry() };
    const showGhost = vi.fn<typeof HEADLESS_OVERLAY.showGhost>();
    const ctx = makeToolCtx(state, executor, 1, {
      overlay: { ...HEADLESS_OVERLAY, showGhost },
      beadPlaced: (design, origin) => { layBeadDesign(editor, design, origin); },
    });
    arm(ctx, { beadPlacement: { id: 'chart', design: { width: 3, height: 1, cells: [pink, null, blue] } } });
    const tool = new BlueprintTool();
    const cell = gridCell(PLACEMENT_GRID, { x: 6, y: 5 });
    const point = mapPoint({ x: 6.5, y: 5.5 });
    tool.onPointerMove(cell, point, ctx);

    expect(state.objects.size).toBe(0);
    const [, paint, , losses] = showGhost.mock.calls[0]!;
    expect(paint).toMatchObject({ tiles: [{ catalogId: pink.catalogId, position: { x: 5, y: 5 } }] });
    expect(losses).toEqual([{ grid: PLACEMENT_GRID, x: 7, y: 5 }]);

    tool.onPointerDown(cell, point, ctx);
    tool.onPointerUp(cell, point, ctx);
    expect([...state.objects.values()]).toMatchObject([{ catalogId: pink.catalogId, position: { x: 5, y: 5 } }]);
  });
});
