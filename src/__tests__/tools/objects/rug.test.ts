/** A rug and what stands on it move apart: a drag or a delete of the rug leaves the objects on it where
 *  they stand, and one of an object leaves the rug; a table on a rug carries its riders and leaves the
 *  rug; and a copy, a paste and a blueprint bring a rug and what stands on it as plain objects. */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { world, type SpecWorld } from '../../spec/_world';
import { BONFIRE, POST, RUG, RUNNER_RUG, lendRugTraits } from '../../_support/rug';
import { TABLE, VASE, lendTableTraits } from '../../_support/table-top';
import { isLegalMap } from '../../../rules/legality';
import { tableUnder } from '../../../state/objects/table-top';
import type { MacroCoord, PlacedObject } from '../../../core/model/types';
import { runs, steps } from '../../_support/property';

lendRugTraits();
lendTableTraits();

/** A 3 by 3 rug with a post on its centre and a bonfire over its bottom-right corner, on open ground
 *  with room around; returns the ids and the rug's top-left. */
function laidRug(): { w: SpecWorld; rug: string; post: string; bonfire: string; at: MacroCoord } {
  const w = world();
  const ground = w.openGround(16, 12);
  const at = { x: ground.x + 6, y: ground.y + 4 };
  const ids = [w.place(RUG, at.x, at.y), w.place(POST, at.x + 1, at.y + 1), w.place(BONFIRE, at.x + 2, at.y + 2)]
    .map((o) => { if (!o.ok) throw new Error(`refused: ${o.refusedBy.join(', ')}`); return o.id!; });
  const [rug, post, bonfire] = ids as [string, string, string];
  return { w, rug, post, bonfire, at };
}

const where = (w: SpecWorld, id: string): MacroCoord | undefined => w.object(id)?.position;
const legal = (w: SpecWorld): boolean => isLegalMap(w.state, w.sandbox.kit.registry);

/** Selects what stands at `p` with a tap and drags it by (dx, dy) on the map, as a person does. */
function dragBy(w: SpecWorld, p: MacroCoord, dx: number, dy: number): void {
  w.sandbox.pressMap(p);
  w.sandbox.releaseMap(p);
  w.sandbox.pressMap(p);
  w.sandbox.moveMap({ x: p.x + dx, y: p.y + dy });
  w.sandbox.releaseMap({ x: p.x + dx, y: p.y + dy });
}

describe('a rug and what stands on it', () => {
  it('part when the rug is dragged: the objects stay, and one undo puts the rug back', () => {
    const { w, rug, post, bonfire, at } = laidRug();
    const before = w.fingerprint();
    // The rug's top-left cell holds nothing else, so the press takes the rug.
    dragBy(w, at, -4, 0);
    expect(where(w, rug)).toEqual({ x: at.x - 4, y: at.y });
    expect(where(w, post)).toEqual({ x: at.x + 1, y: at.y + 1 });
    expect(where(w, bonfire)).toEqual({ x: at.x + 2, y: at.y + 2 });
    expect(legal(w)).toBe(true);
    expect(w.undo()).toBe(true);
    expect(w.fingerprint()).toBe(before);
  });

  it('part when an object on the rug is dragged off it and back: the rug stays', () => {
    const { w, rug, post, at } = laidRug();
    dragBy(w, { x: at.x + 1, y: at.y + 1 }, 0, -3);
    expect(where(w, post)).toEqual({ x: at.x + 1, y: at.y - 2 });
    expect(where(w, rug)).toEqual(at);
    w.sandbox.clearSelection();
    dragBy(w, { x: at.x + 1, y: at.y - 2 }, 0, 3);
    expect(where(w, post)).toEqual({ x: at.x + 1, y: at.y + 1 });
    expect(legal(w)).toBe(true);
  });

  it('part when the rug is deleted, and when an object on it is', () => {
    const { w, rug, post, bonfire } = laidRug();
    const before = w.fingerprint();
    w.sandbox.deleteSelection([rug]);
    expect(w.object(rug)).toBeUndefined();
    expect(w.object(post)).toBeDefined();
    expect(w.object(bonfire)).toBeDefined();
    expect(w.undo()).toBe(true);
    expect(w.fingerprint()).toBe(before);
    w.sandbox.deleteSelection([post]);
    expect(w.object(post)).toBeUndefined();
    expect(w.object(rug)).toBeDefined();
  });

  it('turn together as a selection, as one undo step', () => {
    const { w, rug, post, bonfire } = laidRug();
    const before = w.fingerprint();
    expect(w.sandbox.rotateGroup([rug, post, bonfire], 1).moved).toBe(3);
    expect(legal(w)).toBe(true);
    expect(w.undo()).toBe(true);
    expect(w.fingerprint()).toBe(before);
  });

  it('leave the rug under a table dragged off it, its riders going with the table', () => {
    const w = world();
    const ground = w.openGround(14, 10);
    const at = { x: ground.x + 5, y: ground.y + 4 };
    const rug = w.place(RUG, at.x, at.y).id!;
    const table = w.place(TABLE, at.x, at.y).id!;
    const vase = w.place(VASE, at.x, at.y).id!;
    // The table's free top-right cell, so the press takes the table.
    dragBy(w, { x: at.x + 2, y: at.y }, 0, -4);
    expect(where(w, table)).toEqual({ x: at.x, y: at.y - 4 });
    expect(where(w, vase)).toEqual({ x: at.x, y: at.y - 4 });
    expect(tableUnder(w.state, w.object(vase)!)?.obj.id).toBe(table);
    expect(where(w, rug)).toEqual(at);
    expect(legal(w)).toBe(true);
  });

  it('copy and paste together, the objects standing on the pasted rug', () => {
    const { w, rug, post, bonfire, at } = laidRug();
    const taken = w.sandbox.copy([rug, post, bonfire]);
    expect(taken.arrangement?.members).toHaveLength(3);
    const pasted = w.sandbox.pasteWhole(taken.arrangement!, { x: at.x - 5, y: at.y });
    expect(pasted.refusal).toBeNull();
    expect(pasted.placed).toHaveLength(3);
    const items = pasted.placed.map((id) => w.object(id)!.catalogId).sort();
    expect(items).toEqual([BONFIRE, POST, RUG].sort());
    expect(legal(w)).toBe(true);
  });

  it('lay together from a blueprint', () => {
    const { w, at } = laidRug();
    const body = w.sandbox.captureFrame({ x: at.x, y: at.y, w: 4, h: 4 });
    expect(body?.objects).toHaveLength(3);
    const group = w.sandbox.placeBody(body!, { x: at.x - 5, y: at.y }, 'rug');
    expect(group?.objects).toHaveLength(3);
    expect(legal(w)).toBe(true);
  });

  it('in any order of drags, turns, deletes, placements, undos and redos, leaving a legal map and undo back to the start', () => {
    const place = fc.record({
      op: fc.constant('place' as const), item: fc.constantFrom(RUG, RUNNER_RUG, POST, BONFIRE, TABLE, VASE),
      at: fc.tuple(fc.integer({ min: -3, max: 5 }), fc.integer({ min: -2, max: 4 })),
    });
    const step = fc.oneof(
      // A press on a cell of one of the objects, which takes it or what stands over it there.
      fc.record({ op: fc.constant('drag' as const), pick: fc.nat(63), at: fc.tuple(fc.nat(1), fc.nat(1)), by: fc.tuple(fc.constantFrom(-2, -1, 1, 2), fc.constantFrom(-1, 0, 1)) }),
      fc.record({ op: fc.constant('turn' as const), pick: fc.nat(63) }),
      fc.record({ op: fc.constant('delete' as const), pick: fc.nat(63) }),
      { arbitrary: place, weight: 2 },
      fc.record({ op: fc.constant('undo' as const) }),
      fc.record({ op: fc.constant('redo' as const) }),
    );
    fc.assert(fc.property(steps(step, 30), (session) => {
      const { w, at } = laidRug();
      const start = w.fingerprint();
      const depth = w.sandbox.executor.historyDepth();
      session.forEach((s, i) => {
        const ours = [...w.state.objects.values()].filter((o) => !o.locked && Math.abs(o.position.x - at.x) < 8 && Math.abs(o.position.y - at.y) < 8);
        if (s.op === 'drag' && ours.length > 0) {
          const n = w.state.objects.size;
          const o = ours[s.pick % ours.length]!.position;
          w.sandbox.clearSelection(false);
          dragBy(w, { x: Math.floor(o.x) + s.at[0], y: Math.floor(o.y) + s.at[1] }, s.by[0], s.by[1]);
          expect(w.state.objects.size, `step ${i}: a drag changed the count`).toBe(n);
        } else if (s.op === 'turn' && ours.length > 0) {
          const o: PlacedObject = ours[s.pick % ours.length]!;
          w.sandbox.rotateObject(o, ((o.rotation + 90) % 360) as PlacedObject['rotation'], { from: o.rotation, to: o.rotation + 90 });
        } else if (s.op === 'delete' && ours.length > 0) w.sandbox.deleteSelection([ours[s.pick % ours.length]!.id]);
        else if (s.op === 'place') w.place(s.item, at.x + s.at[0], at.y + s.at[1]);
        else if (s.op === 'undo' && w.sandbox.executor.historyDepth() > depth) w.undo();
        else if (s.op === 'redo') w.redo();
        expect(legal(w), `step ${i}: ${s.op}`).toBe(true);
      });
      while (w.sandbox.executor.historyDepth() > depth) w.undo();
      expect(w.fingerprint(), `after ${session.length} steps`).toBe(start);
    }), runs(6));
  });
});
