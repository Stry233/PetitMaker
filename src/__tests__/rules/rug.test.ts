/** Rugs: other objects stand on a rug at ground level and a rug lies under objects already standing,
 *  but never over another rug or a landmark, nor off level ground; a rug keeps the road under it; a
 *  table stands on a rug with its riders on its top; and the views draw and pick what stands on a rug
 *  before the rug. */
import { describe, expect, it } from 'vitest';
import { world, rect, TerrainType, type SpecWorld } from '../spec/_world';
import { BONFIRE, POST, RUG, RUNNER_RUG, lendRugTraits } from '../_support/rug';
import { TABLE, TABLE_TOP, VASE, lendTableTraits } from '../_support/table-top';
import { isLegalMap } from '../../rules/legality';
import { objectElevation } from '../../state/object-geometry';
import { objectAtPoint, getObjectIndex } from '../../state/object-index';
import { tableUnder } from '../../state/table-top';
import { objectInstance } from '../../view/map3d/geometry/object-meshes';
import { surfaceY } from '../../view/map3d/geometry/coords';
import { mapPoint } from '../../core/grid/grids';
import { landmarkObjects } from '../../core/model/landmarks';
import { ToolType } from '../../state/editing/vocabulary';
import { pointerTarget } from '../../view/interaction/selection-hover';
import type { MacroCoord } from '../../core/model/types';

lendRugTraits();
lendTableTraits();

const ROAD = 'path-garden-stone';

/** A 3 by 3 rug on open ground with room on every side; returns the world, the rug's id and its top-left. */
function rugWorld(): { w: SpecWorld; rug: string; at: MacroCoord } {
  const w = world();
  const ground = w.openGround(11, 9);
  const at = { x: ground.x + 4, y: ground.y + 3 };
  const placed = w.place(RUG, at.x, at.y);
  if (!placed.ok) throw new Error(`the rug was refused: ${placed.refusedBy.join(', ')}`);
  return { w, rug: placed.id!, at };
}

const placedId = (w: SpecWorld, item: string, x: number, y: number): string => {
  const placed = w.place(item, x, y);
  if (!placed.ok) throw new Error(`${item} was refused: ${placed.refusedBy.join(', ')}`);
  return placed.id!;
};

describe('a rug', () => {
  it('takes other objects on it, standing at ground level, wholly or partly over it', () => {
    const { w, rug, at } = rugWorld();
    const post = placedId(w, POST, at.x + 1, at.y + 1);
    const bonfire = placedId(w, BONFIRE, at.x + 2, at.y + 2);
    for (const id of [rug, post, bonfire]) {
      expect(objectElevation(w.state, w.object(id)!)).toBe(0);
      expect(objectInstance(w.state, w.object(id)!)!.inst.y).toBeCloseTo(surfaceY(0));
    }
    expect(isLegalMap(w.state, w.sandbox.kit.registry)).toBe(true);
  });

  it('lies under objects already standing, which stay where they are', () => {
    const w = world();
    const ground = w.openGround(9, 7);
    const at = { x: ground.x + 3, y: ground.y + 2 };
    const post = placedId(w, POST, at.x, at.y);
    const bonfire = placedId(w, BONFIRE, at.x + 1, at.y + 1);
    const before = [post, bonfire].map((id) => w.object(id));
    expect(w.place(RUG, at.x, at.y).ok).toBe(true);
    expect([post, bonfire].map((id) => w.object(id))).toEqual(before);
    expect(isLegalMap(w.state, w.sandbox.kit.registry)).toBe(true);
  });

  it('keeps clear of another rug, under it or over it', () => {
    const { w, at } = rugWorld();
    expect(w.place(RUNNER_RUG, at.x + 1, at.y + 1).refusedBy).toEqual(['V-PLACE-OVERLAP']);
    expect(w.place(RUNNER_RUG, at.x + 2, at.y + 2).refusedBy).toEqual(['V-PLACE-OVERLAP']);
    expect(w.place(RUNNER_RUG, at.x + 3, at.y).ok).toBe(true);
  });

  it('keeps clear of a landmark', () => {
    const w = world();
    const landmark = landmarkObjects(w.state)[0]!;
    const { x, y } = landmark.position;
    expect(w.place(RUG, Math.ceil(x), Math.ceil(y)).refusedBy).toContain('V-PLACE-OVERLAP');
  });

  it('lies only on level ground, as the ground furniture does', () => {
    const w = world();
    const ground = w.openGround(9, 7);
    expect(w.stroke(rect({ x: ground.x + 4, y: ground.y }, 3, 7), TerrainType.Mountain, 1).ok).toBe(true);
    expect(w.place(RUG, ground.x + 2, ground.y + 2).refusedBy).toContain('V-PLACE-TRAIT');
    expect(w.place(RUG, ground.x, ground.y + 2).ok).toBe(true);
  });

  it('lies over a road and keeps it, and takes a road laid under it', () => {
    const w = world();
    const ground = w.openGround(9, 7);
    const at = { x: ground.x + 3, y: ground.y + 2 };
    const road = placedId(w, ROAD, at.x + 1, at.y + 1);
    w.sandbox.pick({ tool: ToolType.ObjectPlacer, armedItem: RUG, picks: [RUG] });
    // The placer holds a fresh placement by its footprint's centre.
    w.sandbox.click({ x: at.x + 1.5, y: at.y + 1.5 });
    const rug = [...w.state.objects.values()].find((o) => o.catalogId === RUG);
    expect(rug?.position).toEqual(at);
    expect(w.object(road), 'the road under the rug stays').toBeDefined();
    expect(w.place(ROAD, at.x + 2, at.y + 1).ok).toBe(true);
    expect(isLegalMap(w.state, w.sandbox.kit.registry)).toBe(true);
  });

  it('takes a table, whose riders still stand on its top', () => {
    const { w, at } = rugWorld();
    const table = placedId(w, TABLE, at.x, at.y);
    const vase = placedId(w, VASE, at.x + 1, at.y + 1);
    expect(tableUnder(w.state, w.object(vase)!)?.obj.id).toBe(table);
    expect(objectInstance(w.state, w.object(table)!)!.inst.y).toBeCloseTo(surfaceY(0));
    expect(objectInstance(w.state, w.object(vase)!)!.inst.y).toBeCloseTo(surfaceY(0) + TABLE_TOP);
    expect(isLegalMap(w.state, w.sandbox.kit.registry)).toBe(true);
  });

  it('lies under a table and its riders, which stay on the table', () => {
    const w = world();
    const ground = w.openGround(9, 7);
    const at = { x: ground.x + 3, y: ground.y + 2 };
    const table = placedId(w, TABLE, at.x, at.y);
    const vase = placedId(w, VASE, at.x + 2, at.y);
    expect(w.place(RUG, at.x, at.y).ok).toBe(true);
    expect(tableUnder(w.state, w.object(vase)!)?.obj.id).toBe(table);
    expect(isLegalMap(w.state, w.sandbox.kit.registry)).toBe(true);
  });

  it('is picked after what stands on it, by a press and in either order of placing', () => {
    for (const rugFirst of [true, false]) {
      const w = world();
      const ground = w.openGround(9, 7);
      const at = { x: ground.x + 3, y: ground.y + 2 };
      const post = rugFirst ? null : placedId(w, POST, at.x + 1, at.y + 1);
      const rug = placedId(w, RUG, at.x, at.y);
      const onRug = post ?? placedId(w, POST, at.x + 1, at.y + 1);
      const index = getObjectIndex(w.state);
      expect(objectAtPoint(index, mapPoint({ x: at.x + 1.5, y: at.y + 1.5 }))?.id).toBe(onRug);
      expect(objectAtPoint(index, mapPoint({ x: at.x + 0.5, y: at.y + 0.5 }))?.id).toBe(rug);
      w.sandbox.pressMap({ x: at.x + 1, y: at.y + 1 });
      w.sandbox.releaseMap({ x: at.x + 1, y: at.y + 1 });
      expect(w.sandbox.selectedIds()).toEqual([onRug]);
    }
  });

  it('is picked in 3D after what stands on it, where the ray reached the rug beside it', () => {
    const { w, rug, at } = rugWorld();
    const post = placedId(w, POST, at.x + 1, at.y + 1);
    expect(pointerTarget(w.state, mapPoint({ x: at.x + 1.9, y: at.y + 1.9 }), rug).hit?.id).toBe(post);
    expect(pointerTarget(w.state, mapPoint({ x: at.x + 0.5, y: at.y + 0.5 }), rug).hit?.id).toBe(rug);
    expect(pointerTarget(w.state, mapPoint({ x: at.x + 0.5, y: at.y + 0.5 }), post).hit?.id).toBe(post);
  });

  it('is picked after a table on it, and the table after its rider', () => {
    const { w, rug, at } = rugWorld();
    const table = placedId(w, TABLE, at.x, at.y);
    const vase = placedId(w, VASE, at.x + 1, at.y + 1);
    const index = getObjectIndex(w.state);
    expect(objectAtPoint(index, mapPoint({ x: at.x + 1.5, y: at.y + 1.5 }))?.id).toBe(vase);
    expect(objectAtPoint(index, mapPoint({ x: at.x + 0.5, y: at.y + 0.5 }))?.id).toBe(table);
    expect(objectAtPoint(index, mapPoint({ x: at.x + 0.5, y: at.y + 2.5 }))?.id).toBe(rug);
  });
});
