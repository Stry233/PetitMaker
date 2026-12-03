/** A test that lends a shipped item other traits replaces it in place, so the catalog never holds an id twice. */
import { describe, expect, it } from 'vitest';
import { __setCatalogItem, getAllItems, getCatalogByCategory, getCatalogItem, getKnownItems } from '../../state/catalog';

const ID = 'decoration-harvest-basket';
const count = (list: readonly { id: string }[]): number => list.filter((item) => item.id === ID).length;

describe('replacing a catalog item', () => {
  it('keeps one entry of its id, where the original stood, and gives the original back the same way', () => {
    const original = getCatalogItem(ID)!;
    const at = getAllItems().findIndex((item) => item.id === ID);
    __setCatalogItem({ ...original, traits: [{ type: 'flat' }] });
    for (const list of [getKnownItems(), getAllItems(), getCatalogByCategory(original.category)]) expect(count(list)).toBe(1);
    expect(getAllItems()[at]!.traits).toEqual([{ type: 'flat' }]);
    __setCatalogItem(original);
    for (const list of [getKnownItems(), getAllItems(), getCatalogByCategory(original.category)]) expect(count(list)).toBe(1);
    expect(getAllItems()[at]).toBe(original);
  });
});
