/** Layers: the ground under everything, the stack above it, and locked and hidden layers. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { rect, TerrainType, world, type SpecWorld } from '../_world';
import { brush, eraser, plateau, Pointer, setLayerLocked, terrainCell } from './_editing';
import { ToolType } from '../../../state/editing/vocabulary';
import { ELEVATION_MAX, layerNumber } from '../../../core/game/profile';
import type { MacroCoord } from '../../../core/model/types';
import { cellKey } from '../../../core/grid/rect';
import { waterfallFaceMap } from '../../../core/domain/terrain/waterfall-geometry';
import { visibilityView } from '../../../view/map3d/geometry/terrain/visibility-view';
import { cellRenderSpec } from '../../../view/shared/terrain/layer-visibility';

const shift = (c: MacroCoord, dx: number, dy: number): MacroCoord => ({ x: c.x + dx, y: c.y + dy });
/** The 3x3 block at `at` as drawn, corners included, as one comparable string. */
const shape = (w: SpecWorld, at: MacroCoord): string => JSON.stringify(rect(at, 3, 3).map((c) => terrainCell(w, c)));

describe('layers', () => {
  spec('EDIT-13', 'the ground stays under every eraser, outside the planet editor', () => {
    const w = world();
    const at = w.openGround(4, 4);
    const before = w.fingerprint();
    for (const contentType of ['mountain', 'water', 'road'] as const) {
      eraser(w, { contentType, eraserShape: 'rect' }).drag(at, shift(at, 3, 3));
    }
    expect(w.fingerprint()).toBe(before);
  });

  spec('EDIT-13', 'terrain stacks up to the game\'s highest layer and no further, named by the game\'s number', () => {
    const w = world();
    const at = w.openGround(5, 5);
    plateau(w, at, 5, 5, ELEVATION_MAX - 6);
    plateau(w, shift(at, 1, 1), 3, 3, ELEVATION_MAX - 3);
    const top = shift(at, 2, 2);
    const p = brush(w);
    for (let e = ELEVATION_MAX - 2; e <= ELEVATION_MAX; e++) {
      p.click(top);
      expect(w.terrainAt(top)?.elevation).toBe(e);
    }
    p.click(top);
    expect(w.terrainAt(top)?.elevation, 'a further dab stacks nothing').toBe(ELEVATION_MAX);

    expect(w.stroke([top], TerrainType.Mountain, ELEVATION_MAX + 1).refusedBy).toEqual(['V-MTN-01']);
    expect(w.sandbox.refusal?.params).toEqual({ max: layerNumber(ELEVATION_MAX) });
    expect(layerNumber(ELEVATION_MAX)).toBe(ELEVATION_MAX + 1);
  });

  spec('EDIT-14', 'a locked layer refuses the brush, the eraser, the shapes and the corner tool', () => {
    const w = world();
    const at = w.openGround(6, 6);
    plateau(w, shift(at, 1, 1), 3, 3, 1);
    setLayerLocked(w, 1, true);
    const before = w.fingerprint();

    brush(w).click(shift(at, 2, 2));
    brush(w, { contentType: 'water' }).click(shift(at, 2, 2));
    brush(w, { shape: 'rect' }).drag(at, shift(at, 5, 5));
    brush(w, { shape: 'line' }).drag(at, shift(at, 5, 0));
    eraser(w).click(shift(at, 2, 2));
    eraser(w, { eraserShape: 'circle' }).drag(shift(at, 2, 2), shift(at, 4, 2));
    new Pointer(w, { tool: ToolType.EdgeCut }).click(shift(at, 0, 0));
    expect(w.fingerprint()).toBe(before);

    setLayerLocked(w, 1, false);
    new Pointer(w, { tool: ToolType.EdgeCut }).click(shift(at, 0, 0));
    expect(w.fingerprint(), 'unlocked, the same corner click cuts').not.toBe(before);
  });

  spec('EDIT-14', 'automatic trimming leaves terrain standing on a locked layer as it is', () => {
    const trimmedBeside = (locked: boolean) => {
      const w = world();
      const at = w.openGround(6, 3);
      plateau(w, at, 3, 3, 2);
      if (locked) setLayerLocked(w, 2, true);
      const block = shape(w, at);
      brush(w, { autoEdgeCut: 'round', shape: 'rect' }).drag(shift(at, 3, 0), shift(at, 4, 2));
      expect(w.terrainAt(shift(at, 3, 1)), 'the new stroke stands').toEqual({ type: TerrainType.Mountain, elevation: 1 });
      return shape(w, at) !== block;
    };
    expect(trimmedBeside(false), 'unlocked, the trim reshapes the block beside the stroke').toBe(true);
    expect(trimmedBeside(true), 'locked, it stays as it was').toBe(false);
  });

  spec('EDIT-15', 'the eraser passes over terrain on a hidden layer without refusing the stroke', () => {
    const w = world();
    const at = w.openGround(6, 3);
    plateau(w, at, 3, 3, 2);
    plateau(w, shift(at, 3, 0), 3, 3, 1);
    const before = w.fingerprint();
    const e = eraser(w, { eraserShape: 'rect', layerVisibility: { 2: false } });
    e.drag(at, shift(at, 5, 2));
    expect(e.toasts).toEqual([]);
    expect(w.fingerprint(), 'pressed on the hidden layer, nothing changes').toBe(before);
    e.drag(shift(at, 5, 2), at);
    expect(e.toasts).toEqual([]);
    expect(w.terrainAt(shift(at, 1, 1)), 'the hidden block stays').toEqual({ type: TerrainType.Mountain, elevation: 2 });
    expect(w.terrainAt(shift(at, 4, 1)), 'the visible one is lowered').toBeNull();
  });

  spec('EDIT-15', 'automatic trimming passes over terrain on a hidden layer', () => {
    const trimmedBeside = (hidden: boolean) => {
      const w = world();
      const at = w.openGround(6, 3);
      plateau(w, at, 3, 3, 2);
      const block = shape(w, at);
      brush(w, { autoEdgeCut: 'round', shape: 'rect', layerVisibility: hidden ? { 2: false } : {} }).drag(shift(at, 3, 0), shift(at, 4, 2));
      return shape(w, at) !== block;
    };
    expect(trimmedBeside(false)).toBe(true);
    expect(trimmedBeside(true)).toBe(false);
  });

  /** What each view shows at `c` with `hidden` layers hidden: the block the 2D view draws and the cell
   *  the 3D view meshes, as type and layer; null for bare ground. */
  const shownAt = (w: SpecWorld, c: MacroCoord, hidden: number[]) => {
    const flat = cellRenderSpec(w.state, c.x, c.y, new Set(hidden))?.base;
    const solid = visibilityView(w.state, new Set(hidden)).cells[c.y]![c.x]!.terrain;
    return {
      flat: flat ? { type: flat.type, elevation: flat.tier } : null,
      solid: solid ? { type: solid.type, elevation: solid.elevation } : null,
    };
  };
  const both = (type: TerrainType, elevation: number) => ({ flat: { type, elevation }, solid: { type, elevation } });

  spec('EDIT-101', 'a pond on a mountain top hides with its layer and shows the ground under it', () => {
    const w = world();
    const at = w.openGround(5, 5);
    plateau(w, at, 5, 5, 3);
    brush(w, { contentType: 'water', shape: 'rect' }).drag(shift(at, 1, 1), shift(at, 3, 3));
    const pond = shift(at, 2, 2);
    expect(w.terrainAt(pond)).toEqual({ type: TerrainType.Water, elevation: 3 });

    expect(shownAt(w, pond, [])).toEqual(both(TerrainType.Water, 3));
    expect(shownAt(w, pond, [3]), 'the top layer hidden').toEqual(both(TerrainType.Mountain, 2));
    expect(shownAt(w, pond, [3, 2])).toEqual(both(TerrainType.Mountain, 1));
    expect(shownAt(w, pond, [3, 2, 1]), 'every raised layer hidden').toEqual({ flat: null, solid: null });
    expect(w.terrainAt(pond), 'the map itself keeps its water').toEqual({ type: TerrainType.Water, elevation: 3 });
  });

  spec('EDIT-101', 'a waterfall hides with the layer its water lies on, and the pool below stays on its own', () => {
    const w = world();
    const at = w.openGround(5, 6);
    plateau(w, at, 5, 6, 1);
    plateau(w, at, 5, 3, 3);
    const lip = shift(at, 2, 2), pool = shift(at, 2, 3);
    brush(w, { contentType: 'water' }).click(lip);
    brush(w, { contentType: 'water' }).click(pool);
    expect(w.terrainAt(lip)).toEqual({ type: TerrainType.Water, elevation: 3 });
    expect(w.terrainAt(pool)).toEqual({ type: TerrainType.Water, elevation: 1 });
    const fallsWith = (hidden: number[]) => [...waterfallFaceMap(visibilityView(w.state, new Set(hidden))).keys()];

    expect(fallsWith([])).toEqual([cellKey(lip.x, lip.y)]);
    expect(fallsWith([3]), 'no fall is left where the water is hidden').toEqual([]);
    expect(shownAt(w, lip, [3])).toEqual(both(TerrainType.Mountain, 2));
    expect(shownAt(w, lip, [3, 2]), 'the hidden water never joins the pool').toEqual(both(TerrainType.Mountain, 1));
    expect(shownAt(w, pool, [3, 2])).toEqual(both(TerrainType.Water, 1));
  });
});
