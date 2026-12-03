/** A map file and a share image bring a table back with what stands on it, standing on it: the link is
 *  read from footprints, so neither format records it. */
import { describe, expect, it } from 'vitest';
import { world } from '../spec/_world';
import { exportJson, importCode, installInto, preview, shareCode } from '../spec/files/_files';
import { CUP, RUNNER, TABLE, VASE, lendTableTraits } from '../_support/table-top';
import { tableUnder } from '../../state/table-top';
import type { GridState } from '../../core/model/types';

lendTableTraits();

/** Each fixture object with where it stands and the item of the table it stands on, in reading order. */
function standing(state: GridState): { id: string; x: number; y: number; rotation: number; on: string | null }[] {
  const ours = new Set([TABLE, VASE, RUNNER, CUP]);
  return [...state.objects.values()].filter((o) => ours.has(o.catalogId))
    .map((o) => ({ id: o.catalogId, ...o.position, rotation: o.rotation, on: tableUnder(state, o)?.obj.catalogId ?? null }))
    .sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));
}

describe('a table in files', () => {
  it('comes back from a map file and a share image with its riders on its top', async () => {
    const w = world();
    const ground = w.openGround(10, 8);
    const at = { x: ground.x + 3, y: ground.y + 2 };
    for (const [item, x, y] of [[TABLE, at.x, at.y], [VASE, at.x, at.y], [RUNNER, at.x, at.y + 1], [CUP, at.x + 2, at.y], [VASE, at.x - 2, at.y]] as const) {
      const placed = w.place(item, x, y);
      if (!placed.ok) throw new Error(`${item} was refused: ${placed.refusedBy.join(', ')}`);
    }
    const stood = standing(w.state);
    expect(stood.filter((o) => o.on === TABLE)).toHaveLength(3);

    const { deps, installed } = installInto();
    expect((await preview(exportJson(w.state))).commit(deps).status).toBe('imported');
    expect(standing(installed.state!)).toEqual(stood);

    const shared = await importCode(await shareCode(w.state));
    if (!shared.ok) throw new Error(shared.error.code);
    expect(standing(shared.state)).toEqual(stood);
  });
});
