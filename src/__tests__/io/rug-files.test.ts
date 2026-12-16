/** A map file and a share image bring back a rug with what stands on it, a table and its rider
 *  included: they are plain objects sharing cells, so neither format records the rug. */
import { describe, expect, it } from 'vitest';
import { world } from '../spec/_world';
import { exportJson, importCode, installInto, preview, shareCode } from '../spec/files/_files';
import { BONFIRE, POST, RUG, lendRugTraits } from '../_support/rug';
import { TABLE, VASE, lendTableTraits } from '../_support/table-top';
import { tableUnder } from '../../state/objects/table-top';
import { isLegalMap } from '../../rules/legality';
import { createDefaultRegistry } from '../../rules';
import type { GridState } from '../../core/model/types';

lendRugTraits();
lendTableTraits();

/** Each fixture object with where it stands and the item of the table it stands on, in reading order. */
function standing(state: GridState): { id: string; x: number; y: number; rotation: number; on: string | null }[] {
  const ours = new Set([RUG, POST, BONFIRE, TABLE, VASE]);
  return [...state.objects.values()].filter((o) => ours.has(o.catalogId))
    .map((o) => ({ id: o.catalogId, ...o.position, rotation: o.rotation, on: tableUnder(state, o)?.obj.catalogId ?? null }))
    .sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));
}

describe('a rug in files', () => {
  it('comes back from a map file and a share image with what stands on it', async () => {
    const w = world();
    const ground = w.openGround(12, 8);
    const at = { x: ground.x + 4, y: ground.y + 2 };
    const lay: [string, number, number][] = [
      [RUG, at.x, at.y], [POST, at.x + 1, at.y + 1], [BONFIRE, at.x + 2, at.y + 2],
      [RUG, at.x - 4, at.y], [TABLE, at.x - 4, at.y], [VASE, at.x - 4, at.y],
    ];
    for (const [item, x, y] of lay) {
      const placed = w.place(item, x, y);
      if (!placed.ok) throw new Error(`${item} was refused: ${placed.refusedBy.join(', ')}`);
    }
    const stood = standing(w.state);
    expect(stood).toHaveLength(6);

    const { deps, installed } = installInto();
    expect((await preview(exportJson(w.state))).commit(deps).status).toBe('imported');
    expect(standing(installed.state!)).toEqual(stood);
    expect(isLegalMap(installed.state!, createDefaultRegistry())).toBe(true);

    const shared = await importCode(await shareCode(w.state));
    if (!shared.ok) throw new Error(shared.error.code);
    if (shared.kind !== 'map') throw new Error('the code carries blueprints, not a map');
    expect(standing(shared.state)).toEqual(stood);
    expect(isLegalMap(shared.state, createDefaultRegistry())).toBe(true);
  });
});
