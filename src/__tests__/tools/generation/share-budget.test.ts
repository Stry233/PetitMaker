/** The furniture ledger: what it counts is held to its share of every region's limit, counted from
 *  what already stands, while everything still keeps to the whole limit. */
import { describe, expect, it } from 'vitest';
import { CHUNK_LOAD_LIMIT } from '../../../core/game/profile';
import type { PlacedObject } from '../../../core/model/types';
import { getAllItems, itemRole } from '../../../state/catalog/catalog';
import { ShareBudget } from '../../../tools/generation/load-budget';
import { makeState } from '../../_support/map-state';

const piece = getAllItems().find((i) => itemRole(i) === 'decor' && i.width === 1 && i.height === 1 && i.loadValue >= 100)!;
const tree = getAllItems().find((i) => itemRole(i) === 'canopy' && i.loadValue > 0)!;
const at = (catalogId: string, x: number, y: number, id = ''): PlacedObject => ({ id, catalogId, position: { x, y }, rotation: 0, elevation: 0 });
const isPiece = (o: PlacedObject): boolean => o.catalogId === piece.id;
/** How many of `piece` the share of one region holds. */
const room = Math.floor((0.3 * CHUNK_LOAD_LIMIT) / piece.loadValue);

describe('ShareBudget', () => {
  it('fits the counted kind up to its share of a region and refuses the next one', () => {
    const budget = new ShareBudget(makeState(16, 16), 0.3, isPiece);
    for (let i = 0; i < room; i++) budget.change(at(piece.id, i % 16, Math.floor(i / 16)), 1);
    expect(budget.fits).toBe(true);
    budget.change(at(piece.id, 15, 15), 1);
    expect(budget.fits).toBe(false);
    budget.change(at(piece.id, 15, 15), -1);
    expect(budget.fits).toBe(true);
  });

  it('counts what already stands toward the share, and leaves other kinds to the whole limit', () => {
    const state = makeState(16, 16);
    for (let i = 0; i < room; i++) state.objects.set(`p${i}`, at(piece.id, i % 16, Math.floor(i / 16), `p${i}`));
    const budget = new ShareBudget(state, 0.3, isPiece);
    budget.change(at(tree.id, 8, 8), 1);
    expect(budget.fits).toBe(true);
    budget.change(at(piece.id, 15, 15), 1);
    expect(budget.fits).toBe(false);
  });
});
