/** Standing on a table's top: an item that may stand on a table stands on it where its footprint lies
 *  wholly within the table's, on open ground beside it as before, and never across the table's edge;
 *  items on one table keep apart, and the views draw and pick what stands on top first. */
import { describe, expect, it } from 'vitest';
import { world, type SpecWorld } from '../spec/_world';
import { CUP, POST, RUNNER, TABLE, TABLE_TOP, VASE, lendTableTraits } from '../_support/table-top';
import { placeObjectCommand } from '../../core/model/command-build';
import { candidateObject } from '../../tools/objects';
import { getCatalogItem } from '../../state/catalog';
import type { MacroCoord } from '../../core/model/types';
import { objectInstance } from '../../view/map3d/geometry/object-meshes';
import { surfaceY } from '../../view/map3d/geometry/coords';
import { isLegalMap } from '../../rules/legality';
import { objectAtPoint, getObjectIndex } from '../../state/object-index';
import { mapPoint } from '../../core/grid/grids';

lendTableTraits();

/** The refusal messages a placement of `item` with its anchor at `at` raises, none when it lands. */
function refusals(w: SpecWorld, item: string, at: MacroCoord): string[] {
  const obj = candidateObject(getCatalogItem(item)!, at, 0, w.state, { id: `probe-${item}` });
  return w.sandbox.kit.registry.validatePreCommand(placeObjectCommand(obj), w.state).map((e) => e.message);
}

/** A 3 by 2 table on open ground with room on every side; returns the world, the table's id and its top-left. */
function tableWorld(): { w: SpecWorld; table: string; at: MacroCoord } {
  const w = world();
  const ground = w.openGround(9, 6);
  const at = { x: ground.x + 3, y: ground.y + 2 };
  const placed = w.place(TABLE, at.x, at.y);
  if (!placed.ok) throw new Error(`the table was refused: ${placed.refusedBy.join(', ')}`);
  return { w, table: placed.id!, at };
}

describe('standing on a table', () => {
  it('stands an item for the ground or a table on the top, and on open ground beside the table', () => {
    const { w, at } = tableWorld();
    expect(w.place(VASE, at.x, at.y).ok).toBe(true);
    expect(w.place(RUNNER, at.x + 1, at.y + 1).ok).toBe(true);
    expect(w.place(VASE, at.x - 2, at.y).ok).toBe(true);
    expect(isLegalMap(w.state, w.sandbox.kit.registry)).toBe(true);
  });

  it('stands an item for a table only on the top, and refuses it on the ground', () => {
    const { w, at } = tableWorld();
    expect(refusals(w, CUP, { x: at.x - 2, y: at.y })).toEqual(['error.needs_table']);
    expect(w.place(CUP, at.x + 2, at.y + 1).ok).toBe(true);
  });

  it('refuses a footprint partly over a table', () => {
    const { w, at } = tableWorld();
    // The runner's two cells at x + 2 and x + 3 hold the table's last column and the ground past it.
    expect(refusals(w, RUNNER, { x: at.x + 2, y: at.y })).toContain('error.across_table');
    expect(refusals(w, CUP, { x: at.x + 2, y: at.y + 1 })).toEqual([]);
    expect(w.place(RUNNER, at.x + 2, at.y).ok).toBe(false);
  });

  it('keeps the items on one table apart, sharing cells with the table alone', () => {
    const { w, at } = tableWorld();
    expect(w.place(RUNNER, at.x, at.y).ok).toBe(true);
    expect(w.place(VASE, at.x + 1, at.y).refusedBy).toEqual(['V-PLACE-OVERLAP']);
    expect(w.place(VASE, at.x + 2, at.y).ok).toBe(true);
  });

  it('keeps an item for the ground only off the table, and a table laid fresh off what stands on the ground', () => {
    const { w, at } = tableWorld();
    expect(w.place(POST, at.x + 1, at.y).refusedBy).toContain('V-PLACE-OVERLAP');
    const beside = { x: at.x - 3, y: at.y };
    expect(w.place(VASE, beside.x + 1, beside.y).ok).toBe(true);
    expect(w.place(TABLE, beside.x, beside.y).refusedBy).toContain('V-PLACE-OVERLAP');
  });

  it('draws what stands on a table at the top in 3D, and a press over both picks it before the table', () => {
    const { w, table, at } = tableWorld();
    const vase = w.object(w.place(VASE, at.x + 1, at.y + 1).id!)!;
    const beside = w.object(w.place(VASE, at.x - 2, at.y).id!)!;
    expect(objectInstance(w.state, w.object(table)!)!.inst.y).toBeCloseTo(surfaceY(0));
    expect(objectInstance(w.state, vase)!.inst.y).toBeCloseTo(surfaceY(0) + TABLE_TOP);
    expect(objectInstance(w.state, beside)!.inst.y).toBeCloseTo(surfaceY(0));
    const index = getObjectIndex(w.state);
    expect(objectAtPoint(index, mapPoint({ x: at.x + 1.5, y: at.y + 1.5 }))?.id).toBe(vase.id);
    expect(objectAtPoint(index, mapPoint({ x: at.x + 0.5, y: at.y + 0.5 }))?.id).toBe(table);
    w.sandbox.pressMap({ x: at.x + 1, y: at.y + 1 });
    w.sandbox.releaseMap({ x: at.x + 1, y: at.y + 1 });
    expect(w.sandbox.selectedIds()).toEqual([vase.id]);
  });
});
