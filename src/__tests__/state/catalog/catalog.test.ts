import { describe, it, expect } from 'vitest';
import {
  getCatalogItem, getCatalogByCategory, getAllItems, getKnownItems, getPlaceableByCategory, getPlaceableByRole, getPlaceableWhere,
} from '../../../state/catalog/catalog';
import { isYoungPlant } from '../../../core/model/catalog/traits';
import { paletteItems } from '../../../tools/generation/stencil/plan/palette';
import { categoryLines } from '../../../agent/tools/reading/catalog-lines';
import { searchCatalog } from '../../../state/catalog/catalog-search';
import { ItemCategory } from '../../../config/catalog/categories';
import { NEIGHBORS } from '../../../config/neighbors';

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
    ['facility-pavilion', 4, 6],
  ] as const)('%s is %i wide and %i deep', (id, width, height) => {
    const item = getCatalogItem(id)!;
    expect([item.width, item.height]).toEqual([width, height]);
  });

  const neighborHouses = NEIGHBORS.flatMap((n) => (n.profile ? [n.profile.house] : []));
  it.each(neighborHouses)('%s, a neighbour\'s house, is 4 wide and 5 deep', (id) => {
    const item = getCatalogItem(id)!;
    expect([item.width, item.height]).toEqual([4, 5]);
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

describe('a sapling', () => {
  const saplings = getAllItems().filter(isYoungPlant);

  it('[EDIT-99] stands on the shelf right after the grown tree of its species, with that tree\'s load', () => {
    expect(saplings.length).toBeGreaterThan(0);
    for (const sapling of saplings) {
      const row = getCatalogByCategory(sapling.category);
      const grown = row[row.indexOf(sapling) - 1]!;
      expect(isYoungPlant(grown), sapling.id).toBe(false);
      expect(grown.plant?.species, sapling.id).toBe(sapling.plant!.species);
      expect(sapling.loadValue, sapling.id).toBe(grown.loadValue);
      expect([sapling.width, sapling.height], sapling.id).toEqual([1, 1]);
    }
  });

  it('[EDIT-99] is in no pool Generate, a planting or a set chooses from on its own', () => {
    const pools = [
      ...getPlaceableByRole('canopy'), ...getPlaceableByRole('groundcover'), ...getPlaceableByCategory(ItemCategory.Tree),
      ...getPlaceableWhere(() => true), ...(['mixed', 'flora', 'trees', 'roads'] as const).flatMap(paletteItems),
    ];
    expect(pools.filter(isYoungPlant).map((i) => i.id)).toEqual([]);
  });

  it('is listed for the assistant apart from the grown trees', () => {
    const lines = categoryLines(getCatalogByCategory(ItemCategory.Tree)).split('\n');
    for (const sapling of saplings) {
      const line = lines.find((l) => l.includes(`${sapling.id}=`))!;
      expect(line, sapling.id).toContain('sapling)');
      for (const grown of getPlaceableByCategory(ItemCategory.Tree)) expect(line, grown.id).not.toContain(` ${grown.id}=`);
    }
  });
});
