/**
 * The plain writes of the kit: one call of a script as the tool calls that make it, cut to the selection and kept
 * off the room a stair needs, with one line saying what landed and what was skipped and why.
 */
import { cellKey } from '../../../../core/grid/rect';
import { isRamp } from '../../../../core/model/catalog/traits';
import { getOfferedItem } from '../../../../state/catalog/catalog';
import { getObjectIndex } from '../../../../state/objects/object-index';
import { Outcome } from '../outcome';
import type { KitContext } from '../context';
import type { Items } from './items';
import type { Reading } from './reading';
import { createGroundWrites } from './ground-writes';
import { createPathWrites } from './path-writes';
import { createThingWrites } from './thing-writes';

/** The plain writes of one run. */
export function createWrites(ctx: KitContext, items: Items, reading: Reading) {
  const { state, region } = ctx;
  const ground = createGroundWrites(ctx, reading);
  const things = createThingWrites(ctx, items, reading, ground);
  const { terrain, pool, fall } = ground;
  const { plant, put, face, set, remove, wild, stair } = things;
  const { pave, route } = createPathWrites(ctx, items, reading, ground, things);

  /** Level ground leaves a stair nothing to join, so a stair that holds cells back goes with the levels it joined. */
  async function flatten(target: unknown): Promise<Outcome> {
    const first = await terrain('flatten', 'erase', target, 0);
    const stairs = new Set<string>();
    for (const c of first.skipped) {
      if (!region.contains(c.x, c.y)) continue;
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        for (const e of getObjectIndex(state()).byCell.get(cellKey(c.x + dx, c.y + dy)) ?? []) {
          const made = getOfferedItem(e.obj.catalogId);
          if (made && isRamp(made)) stairs.add(e.obj.id);
        }
      }
    }
    if (stairs.size === 0) return first;
    const taken = await remove([...stairs]);
    if (!taken.ok) return first;
    const again = await terrain('flatten', 'erase', target, 0);
    return new Outcome({ ok: again.ok, done: again.done, skipped: again.skipped, text: `${again.line}; ${stairs.size} stair(s) between the levels went with them`, ...(again.rect ? { rect: again.rect, top: again.rect } : {}) });
  }

  return { terrain, pool, fall, pave, route, plant, put, face, set, remove, flatten, wild, stair };
}

export type Writes = ReturnType<typeof createWrites>;
