import { describe, it, expect } from 'vitest';
import { getCatalogItem, getCatalogByCategory, getAllItems, getKnownItems } from '../../state/catalog';
import { searchCatalog } from '../../state/catalog-search';
import { ItemCategory } from '../../config/catalog/categories';

describe('a disabled catalog item', () => {
  const id = 'facility-station';

  it('stays known, so saves holding one still load and render', () => {
    expect(getCatalogItem(id)).toBeDefined();
    expect(getKnownItems().some((i) => i.id === id)).toBe(true);
  });

  it('is offered by no list, tab or search', () => {
    expect(getAllItems().some((i) => i.id === id)).toBe(false);
    expect(getCatalogByCategory(ItemCategory.Facility).some((i) => i.id === id)).toBe(false);
    expect(searchCatalog('station', 'en').some((i) => i.id === id)).toBe(false);
  });
});

/** The one place a test states catalog values: footprints and caps the game shows, which other
 *  tests read from the catalog rather than repeat. */
describe('in-game item facts', () => {
  it.each([
    ['building-myhouse', 5, 5],
    ['building-pine-cabin', 5, 4],
    ['building-peach-cabin', 5, 4],
    ['building-bamboo-cabin', 5, 4],
    ['building-plush-cabin', 5, 4],
    ['facility-pavilion', 6, 4],
  ] as const)('%s is %i wide and %i deep', (id, width, height) => {
    const item = getCatalogItem(id)!;
    expect([item.width, item.height]).toEqual([width, height]);
  });

  it('caps the Omni-Gallery at one per map and leaves the consignment stall uncapped', () => {
    expect(getCatalogItem('facility-pavilion')!.maxCount).toBe(1);
    expect(getCatalogItem('other-medium-trading-rack')!.maxCount).toBeUndefined();
  });
});

// Roads have a confirmed zero cost, distinct from unmeasured catalog entries.
it('marks road loads as known zero and keeps unknown loads weightless', () => {
  for (const item of getAllItems()) {
    if (item.id.startsWith('path-')) {
      expect(item.loadValue).toBe(0);
      expect(item.loadUnknown).not.toBe(true);
    }
    if (item.loadUnknown) expect(item.loadValue).toBe(0);
  }
});
