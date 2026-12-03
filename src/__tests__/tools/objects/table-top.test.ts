/** A table carries what stands on its top: a drag, a turn, a flip or a move of a selection holding the
 *  table takes its riders along as one undo step, a delete takes them away, and a copy, a paste and a
 *  blueprint bring them with it. */
import { describe, expect, it } from 'vitest';
import { world, type SpecWorld } from '../../spec/_world';
import { CUP, RUNNER, TABLE, VASE, lendTableTraits } from '../../_support/table-top';
import { flipGroup } from '../../../tools/objects';
import { isLegalMap } from '../../../rules/legality';
import { tableUnder } from '../../../state/table-top';
import type { MacroCoord, PlacedObject } from '../../../core/model/types';
import { makeRng } from '../../../core/base/rng';

lendTableTraits();

/** A 3 by 2 table with a vase on its top-left cell, a runner along its bottom row and a cup on its
 *  top-right cell, on open ground with room around; returns the ids and the table's top-left. */
function laidTable(): { w: SpecWorld; table: string; vase: string; runner: string; cup: string; at: MacroCoord } {
  const w = world();
  const ground = w.openGround(14, 12);
  const at = { x: ground.x + 5, y: ground.y + 4 };
  const ids = [
    w.place(TABLE, at.x, at.y), w.place(VASE, at.x, at.y), w.place(RUNNER, at.x, at.y + 1), w.place(CUP, at.x + 2, at.y),
  ].map((o) => { if (!o.ok) throw new Error(`refused: ${o.refusedBy.join(', ')}`); return o.id!; });
  const [table, vase, runner, cup] = ids as [string, string, string, string];
  return { w, table, vase, runner, cup, at };
}

const where = (w: SpecWorld, id: string): MacroCoord | undefined => w.object(id)?.position;
const onTable = (w: SpecWorld, id: string, table: string): boolean => tableUnder(w.state, w.object(id)!)?.obj.id === table;

/** Selects what stands at `p` with a tap and drags it by (dx, dy) on the map, as a person does. */
function dragBy(w: SpecWorld, p: MacroCoord, dx: number, dy: number): void {
  w.sandbox.pressMap(p);
  w.sandbox.releaseMap(p);
  w.sandbox.pressMap(p);
  w.sandbox.moveMap({ x: p.x + dx, y: p.y + dy });
  w.sandbox.releaseMap({ x: p.x + dx, y: p.y + dy });
}

describe('a table carries what stands on it', () => {
  it('through a drag of the table alone, as one undo step', () => {
    const { w, table, vase, runner, cup, at } = laidTable();
    const before = w.fingerprint();
    // The table's one free cell on its top row, so the press takes the table and none of its riders.
    dragBy(w, { x: at.x + 1, y: at.y }, 3, 2);
    expect(where(w, table)).toEqual({ x: at.x + 3, y: at.y + 2 });
    expect(where(w, vase)).toEqual({ x: at.x + 3, y: at.y + 2 });
    expect(where(w, runner)).toEqual({ x: at.x + 3, y: at.y + 3 });
    expect(where(w, cup)).toEqual({ x: at.x + 5, y: at.y + 2 });
    for (const id of [vase, runner, cup]) expect(onTable(w, id, table)).toBe(true);
    expect(w.undo()).toBe(true);
    expect(w.fingerprint()).toBe(before);
  });

  it('through a drag of a rider alone, which leaves the table where it stands', () => {
    const { w, table, vase, at } = laidTable();
    dragBy(w, at, -3, 0);
    expect(where(w, vase)).toEqual({ x: at.x - 3, y: at.y });
    expect(where(w, table)).toEqual(at);
  });

  it('through a quarter turn of the table, its riders keeping their places on the top', () => {
    const { w, table, vase, runner, cup, at } = laidTable();
    const before = w.fingerprint();
    const res = w.sandbox.rotateObject(w.object(table)!, 90, { from: 0, to: 90 });
    expect(res.ok).toBe(true);
    // The 3 by 2 top turns clockwise into a 2 by 3 one at the same corner: the top-left cell goes to
    // the top-right, the bottom row to the left column, the top-right cell to the bottom-right.
    expect(where(w, vase)).toEqual({ x: at.x + 1, y: at.y });
    expect(where(w, runner)).toEqual({ x: at.x, y: at.y });
    expect(w.object(runner)!.rotation).toBe(90);
    expect(where(w, cup)).toEqual({ x: at.x + 1, y: at.y + 2 });
    for (const id of [vase, runner, cup]) expect(onTable(w, id, table)).toBe(true);
    expect(w.undo()).toBe(true);
    expect(w.fingerprint()).toBe(before);
  });

  it('through a turn and a flip of a selection holding the table, as one undo step each', () => {
    const { w, table, vase, runner, cup, at } = laidTable();
    const other = w.place(VASE, at.x + 4, at.y).id!;
    const before = w.fingerprint();
    expect(w.sandbox.rotateGroup([table, other], 1).moved).toBe(5);
    for (const id of [vase, runner, cup]) expect(onTable(w, id, table)).toBe(true);
    expect(isLegalMap(w.state, w.sandbox.kit.registry)).toBe(true);
    expect(w.undo()).toBe(true);
    expect(w.fingerprint()).toBe(before);
    expect(flipGroup(w.sandbox.executor, w.state, [table, other], { mirror: true, quarters: 0 }).moved).toBe(5);
    // Mirrored left to right about the selection's box, x + 0 to x + 4: the table moves to x + 2.
    expect(where(w, table)).toEqual({ x: at.x + 2, y: at.y });
    expect(where(w, cup)).toEqual({ x: at.x + 2, y: at.y });
    expect(where(w, vase)).toEqual({ x: at.x + 4, y: at.y });
    for (const id of [vase, runner, cup]) expect(onTable(w, id, table)).toBe(true);
    expect(w.undo()).toBe(true);
    expect(w.fingerprint()).toBe(before);
  });

  it('away when the table is deleted, and back with one undo', () => {
    const { w, table, vase, runner, cup } = laidTable();
    const before = w.fingerprint();
    w.sandbox.deleteSelection([table]);
    for (const id of [table, vase, runner, cup]) expect(w.object(id)).toBeUndefined();
    expect(w.undo()).toBe(true);
    expect(w.fingerprint()).toBe(before);
  });

  it('into a copy of the table, which pastes with its riders on the new table', () => {
    const { w, table, at } = laidTable();
    const taken = w.sandbox.copy([table]);
    expect(taken.arrangement?.members).toHaveLength(4);
    const pasted = w.sandbox.pasteWhole(taken.arrangement!, { x: at.x, y: at.y + 4 });
    expect(pasted.refusal).toBeNull();
    expect(pasted.placed).toHaveLength(4);
    const objects = pasted.placed.map((id) => w.object(id)!);
    const newTable = objects.find((o) => o.catalogId === TABLE)!;
    for (const o of objects) if (o !== newTable) expect(tableUnder(w.state, o)?.obj.id).toBe(newTable.id);
    expect(isLegalMap(w.state, w.sandbox.kit.registry)).toBe(true);
  });

  it('into a blueprint of the table, which lays its riders on the laid table', () => {
    const { w, at } = laidTable();
    const body = w.sandbox.captureFrame({ x: at.x, y: at.y, w: 3, h: 2 });
    expect(body?.objects).toHaveLength(4);
    const group = w.sandbox.placeBody(body!, { x: at.x, y: at.y + 4 }, 'table');
    expect(group?.objects).toHaveLength(4);
    const laidTop = group!.objects.find((o) => o.catalogId === TABLE)!;
    for (const o of group!.objects) if (o.id !== laidTop.id) expect(tableUnder(w.state, o)?.obj.id).toBe(laidTop.id);
  });

  it('in any order of moves, turns, deletes, placements, undos and redos, leaving a legal map and undo back to the start', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const rng = makeRng(seed);
      const rand = (): number => rng.float();
      const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
      const { w, table, at } = laidTable();
      const start = w.fingerprint();
      const depth = w.sandbox.executor.historyDepth();
      let steps = 0;
      for (let i = 0; i < 24; i++) {
        const t = w.object(table);
        const objects = [...w.state.objects.values()].filter((o) => o.catalogId !== TABLE && !o.locked && o.position.x >= at.x - 5);
        const op = pick(['drag', 'turn', 'delete', 'place', 'undo', 'redo'] as const);
        if (op === 'drag' && t) {
          const n = w.state.objects.size;
          dragBy(w, { x: t.position.x + Math.floor(rand() * 2), y: t.position.y + Math.floor(rand() * 2) }, pick([-1, 0, 1, 2]), pick([-1, 0, 1]));
          expect(w.state.objects.size, `seed ${seed}, step ${i}: a drag changed the count`).toBe(n);
        }
        else if (op === 'turn' && t) w.sandbox.rotateObject(t, ((t.rotation + 90) % 360) as PlacedObject['rotation'], { from: t.rotation, to: t.rotation + 90 });
        else if (op === 'delete' && objects.length > 0) w.sandbox.deleteSelection([pick(objects).id]);
        else if (op === 'place' && t) {
          const r = { x: t.position.x + Math.floor(rand() * 3), y: t.position.y + Math.floor(rand() * 3) };
          w.place(pick([VASE, CUP, RUNNER]), r.x, r.y);
        } else if (op === 'undo' && w.sandbox.executor.historyDepth() > depth) w.undo();
        else if (op === 'redo') w.redo();
        steps++;
        expect(isLegalMap(w.state, w.sandbox.kit.registry), `seed ${seed}, step ${i}: ${op}`).toBe(true);
        for (const o of w.state.objects.values()) {
          if (o.catalogId === CUP) expect(tableUnder(w.state, o), `seed ${seed}, step ${i}: a cup off its table`).not.toBeNull();
        }
      }
      while (w.sandbox.executor.historyDepth() > depth) w.undo();
      expect(w.fingerprint(), `seed ${seed} after ${steps} steps`).toBe(start);
    }
  });
});
