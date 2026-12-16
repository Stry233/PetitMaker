/** The assistant turns a table as a person does: what stands on its top turns with it, in one step. */
import { describe, expect, it } from 'vitest';
import { world } from '../../../spec/_world';
import { CUP, TABLE, VASE, lendTableTraits } from '../../../_support/table-top';
import { tableUnder } from '../../../../state/objects/table-top';
import { executeToolCall, type AgentToolDeps } from '../../../../agent/tools';

lendTableTraits();

describe('rotate_object on a table', () => {
  it('turns a table with items on its top and carries them, as one undo step', async () => {
    const w = world();
    const ground = w.openGround(14, 12);
    const at = { x: ground.x + 5, y: ground.y + 4 };
    const ids = [w.place(TABLE, at.x, at.y), w.place(VASE, at.x, at.y), w.place(CUP, at.x + 2, at.y)]
      .map((o) => { if (!o.ok) throw new Error(`refused: ${o.refusedBy.join(', ')}`); return o.id!; });
    const [table, vase, cup] = ids as [string, string, string];
    const before = w.fingerprint();
    const deps: AgentToolDeps = { getState: () => w.state, getExecutor: () => w.sandbox.executor, getRegion: () => [] };
    const r = await executeToolCall({ id: 'r1', name: 'rotate_object', input: { objectId: table, rotation: 90 } }, deps);
    expect(r.isError, r.content).toBe(false);
    expect(w.object(table)!.rotation).toBe(90);
    // The 3 by 2 top turns clockwise into a 2 by 3 one at the same corner.
    expect(w.object(vase)!.position).toEqual({ x: at.x + 1, y: at.y });
    expect(w.object(cup)!.position).toEqual({ x: at.x + 1, y: at.y + 2 });
    for (const id of [vase, cup]) expect(tableUnder(w.state, w.object(id)!)?.obj.id).toBe(table);
    expect(w.undo()).toBe(true);
    expect(w.fingerprint()).toBe(before);
  });
});
