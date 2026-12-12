/** The 3D view's hover shadow lies on the ground under what a click would select: it follows a
 *  terrain edit under a pointer that has not moved, comes back after it was taken down, and lies on
 *  the map the view shows when that map changes. */
import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { OverlayLayer3D } from '../../../../view/map3d/layers/overlay-layer';
import { paintTerrainCommand } from '../../../../core/model/command-build';
import { PLACEMENT_GRID } from '../../../../core/game/profile';
import { TerrainType, type GridState, type MacroCoord } from '../../../../core/model/types';
import { makeExecutor, makeState } from '../../../_support/map-state';

const HOVER = { x: 4, y: 4, w: 3, h: 2 };

/** The terrain cells a block of the map covers, with a ring round it. */
function ground(): MacroCoord[] {
  const cells: MacroCoord[] = [];
  for (let y = 2; y <= 8; y++) for (let x = 2; x <= 9; x++) cells.push({ x, y });
  return cells;
}

/** The height of the highest point the overlay draws, and how many meshes it draws. */
function shadow(overlay: OverlayLayer3D): { top: number; meshes: number } {
  let top = -Infinity, meshes = 0;
  overlay.group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !o.visible) return;
    meshes += 1;
    const position = mesh.geometry.getAttribute('position');
    for (let i = 0; position && i < position.count; i++) top = Math.max(top, position.getY(i));
  });
  return { top, meshes };
}

describe('the hover shadow in the 3D view', () => {
  it('rises and falls with the ground edited under a pointer that stays where it is', () => {
    const state = makeState();
    const executor = makeExecutor(state);
    const overlay = new OverlayLayer3D({ state: () => state, requestRender: () => {} });
    overlay.showHover(HOVER, PLACEMENT_GRID);
    const flat = shadow(overlay).top;

    expect(executor.execute(paintTerrainCommand(ground(), TerrainType.Mountain, 1)).success).toBe(true);
    overlay.showHover(HOVER, PLACEMENT_GRID);
    expect(shadow(overlay).top).toBeGreaterThan(flat + 0.2);

    expect(executor.undo()).toBe(true);
    overlay.showHover(HOVER, PLACEMENT_GRID);
    expect(shadow(overlay).top).toBeCloseTo(flat, 6);
    overlay.dispose();
  });

  it('comes back over the same place after it was taken down', () => {
    const state = makeState();
    const overlay = new OverlayLayer3D({ state: () => state, requestRender: () => {} });
    const bare = shadow(overlay).meshes;
    overlay.showHover(HOVER, PLACEMENT_GRID);
    const shown = shadow(overlay);
    expect(shown.meshes).toBeGreaterThan(bare);

    overlay.clearHover();
    expect(shadow(overlay).meshes).toBe(bare);
    overlay.showHover(HOVER, PLACEMENT_GRID);
    expect(shadow(overlay)).toEqual(shown);
    overlay.dispose();
  });

  it('lies on the map the view shows once that map is another', () => {
    const flat = makeState();
    const raised = makeState();
    expect(makeExecutor(raised).execute(paintTerrainCommand(ground(), TerrainType.Mountain, 1)).success).toBe(true);
    let shownMap: GridState = flat;
    const overlay = new OverlayLayer3D({ state: () => shownMap, requestRender: () => {} });
    overlay.showHover(HOVER, PLACEMENT_GRID);
    const low = shadow(overlay).top;

    shownMap = raised;
    overlay.showHover(HOVER, PLACEMENT_GRID);
    expect(shadow(overlay).top).toBeGreaterThan(low + 0.2);
    overlay.dispose();
  });

  it('moves with the place hovered', () => {
    const state = makeState();
    expect(makeExecutor(state).execute(paintTerrainCommand(ground(), TerrainType.Mountain, 1)).success).toBe(true);
    const overlay = new OverlayLayer3D({ state: () => state, requestRender: () => {} });
    overlay.showHover(HOVER, PLACEMENT_GRID);
    const high = shadow(overlay).top;

    overlay.showHover({ ...HOVER, x: 13, y: 13 }, PLACEMENT_GRID);
    expect(shadow(overlay).top).toBeLessThan(high - 0.2);
    overlay.dispose();
  });
});
