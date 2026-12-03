// Object catalog indices in share payloads are stable wire identities.
import { describe, it, expect } from 'vitest';
import { SHARE_CATALOG_ORDER, SHARE_CATALOG_LIMIT } from '../../../../io/share/codec/catalog-order';
import { RETIRED_CATALOG_IDS, currentCatalogId } from '../../../../config/catalog/retired-ids';
import { getCatalogItem } from '../../../../state/catalog';
import { signedCatalogItems } from '../../../../io/save/canonical';
import PIN from '../../../fixtures/share/catalog-order.json';

/** The order every share code so far was written with (`fixtures/share/catalog-order.json`, written only by
 *  `scripts/internal/compat/write-share-order-pin.mts`): a share code names an object by its index here,
 *  and the catalog signature sorts ids, so this pin is the only record of which item an old code meant. */
const PINNED: readonly string[] = PIN;
const WRITER = 'node scripts/internal/compat/write-share-order-pin.mts';

describe('share catalog wire order', () => {
  it('keeps every pinned id at its index, so the order grows only at its end', () => {
    const moved = PINNED.flatMap((id, index) => (SHARE_CATALOG_ORDER[index] === id ? [] : [`${index}: ${id} became ${SHARE_CATALOG_ORDER[index] ?? 'nothing'}`]));
    expect(moved, 'the share order is append-only; an old share code would open these indices as other items').toEqual([]);
  });

  it('pins every id the order lists', () => {
    expect(SHARE_CATALOG_ORDER.slice(PINNED.length), `pin the appended ids with ${WRITER}`).toEqual([]);
  });

  it('names every item a share code may carry, and nothing else a reader cannot resolve', () => {
    const live = signedCatalogItems().map((i) => i.id);
    const resolvable = SHARE_CATALOG_ORDER.map(currentCatalogId);
    expect([...new Set(resolvable)].sort()).toEqual([...live].sort());
  });

  it('gives every retired id a replacement that exists, and no item of its own', () => {
    for (const [retired, replacement] of Object.entries(RETIRED_CATALOG_IDS)) {
      expect(SHARE_CATALOG_ORDER, `${retired} lost its slot`).toContain(retired);
      expect(getCatalogItem(retired), `${retired} is still in the catalog`).toBeUndefined();
      expect(getCatalogItem(replacement), `${replacement} is not a catalog item`).toBeTruthy();
    }
  });

  it('lists each id once', () => {
    expect(new Set(SHARE_CATALOG_ORDER).size).toBe(SHARE_CATALOG_ORDER.length);
  });

  it('stays inside the indices a share code can name', () => {
    expect(SHARE_CATALOG_ORDER.length).toBeLessThanOrEqual(SHARE_CATALOG_LIMIT);
  });
});
