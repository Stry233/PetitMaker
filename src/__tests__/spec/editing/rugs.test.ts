/** The catalog's rugs: other objects stand on a rug at ground level, a rug lies under what already
 *  stands, and two rugs never overlap. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { world } from '../_world';
import { getAllItems } from '../../../state/catalog/catalog';
import { hasTrait, isTable } from '../../../core/model/catalog/traits';
import { objectElevation } from '../../../state/objects/object-geometry';
import { isLegalMap } from '../../../rules/legality';

const rugs = getAllItems().filter((i) => hasTrait(i, 'rug'));
/** The largest rug, and a one-cell table that fits on it. */
const rug = [...rugs].sort((a, b) => b.width * b.height - a.width * a.height)[0]!;
const table = getAllItems().find((i) => isTable(i) && i.width === 1 && i.height === 1)!;

describe('the catalog\'s rugs', () => {
  spec('EDIT-86', 'take a table on them at ground level, and lie under one already standing', () => {
    expect(rugs.length, 'the catalog holds rugs').toBeGreaterThan(0);
    const w = world();
    const at = w.openGround(Math.ceil(rug.width) * 2 + 4, Math.ceil(rug.height) + 4);
    const first = w.place(rug.id, at.x + 1, at.y + 1);
    expect(first.ok, first.refusedBy.join(', ')).toBe(true);
    const onRug = w.place(table.id, at.x + 1, at.y + 1);
    expect(onRug.ok, onRug.refusedBy.join(', ')).toBe(true);
    expect(objectElevation(w.state, w.object(onRug.id!)!)).toBe(0);

    const beside = at.x + Math.ceil(rug.width) + 2;
    const standing = w.place(table.id, beside, at.y + 1);
    expect(standing.ok, standing.refusedBy.join(', ')).toBe(true);
    const under = w.place(rug.id, beside, at.y + 1);
    expect(under.ok, under.refusedBy.join(', ')).toBe(true);
    expect(isLegalMap(w.state, w.sandbox.kit.registry)).toBe(true);
  });

  spec('EDIT-86', 'never overlap one another', () => {
    const w = world();
    const at = w.openGround(Math.ceil(rug.width) + 4, Math.ceil(rug.height) + 4);
    expect(w.place(rug.id, at.x + 1, at.y + 1).ok).toBe(true);
    for (const other of rugs) expect(w.place(other.id, at.x + 1, at.y + 1).ok, other.id).toBe(false);
  });
});
