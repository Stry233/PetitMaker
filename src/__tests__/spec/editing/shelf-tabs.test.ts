/**
 * The object shelf's tabs: All first, Facilities, the plants, bridges and ramps, then the build menu's
 * decorative tabs in its order, Other last; All holding every other tab's row in turn, so the
 * decorations follow everything else; Facilities holding the houses with the facilities in the game
 * list's order; the game's two trading racks in Other, with no small one.
 */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { CATEGORIES, ItemCategory } from '../../../config/catalog/categories';
import { getAllItems, getCatalogByCategory, getCatalogItem, getOfferedItem, itemRole } from '../../../state/catalog';
import { searchCatalog } from '../../../state/catalog-search';
import { OBJECT_SHELF_TABS, openingTab, ownTab, tabItems } from '../../../state/object-shelf-view';
import { macroForShelfCategory } from '../../../tools/macros/facts';

const ids = (items: readonly { id: string }[]) => items.map((item) => item.id);

describe('the shelf tabs', () => {
  spec('EDIT-83', 'run All, Facilities, the plants, bridges and ramps, the build menu\'s decorative tabs in its order, then Other', () => {
    expect(OBJECT_SHELF_TABS.map((tab) => tab.labelKey)).toEqual([
      'shelf.tab_all',
      'shelf.tab_facility', 'shelf.tab_tree', 'shelf.tab_flora', 'shelf.tab_bridge', 'shelf.tab_ramp',
      'shelf.tab_furniture', 'shelf.tab_utility', 'shelf.tab_fixture', 'shelf.tab_decoration', 'shelf.tab_greenery', 'shelf.tab_outdoor',
      'shelf.tab_other',
    ]);
  });

  spec('EDIT-83', 'show in All the houses, facilities, plants, bridges and ramps before every decoration', () => {
    const decor = tabItems('all').map((item) => itemRole(item) === 'decor');
    const first = decor.indexOf(true);
    expect(first).toBeGreaterThan(0);
    expect(decor.slice(first)).not.toContain(false);
  });

  spec('EDIT-83', 'open on All with nothing armed', () => {
    expect(openingTab({ itemId: null, macro: null }, macroForShelfCategory)).toBe('all');
  });

  spec('EDIT-83', 'hold every placed item once outside All, and All holds them all, tab after tab in each tab\'s order', () => {
    const rest = OBJECT_SHELF_TABS.filter((tab) => tab.id !== 'all');
    const placed = CATEGORIES.filter((c) => c.placement).flatMap((c) => getCatalogByCategory(c.id)).map((item) => item.id);
    const tabbed = rest.flatMap((tab) => ids(tabItems(tab.id)));
    expect([...tabbed].sort()).toEqual([...placed].sort());
    expect(new Set(tabbed).size).toBe(tabbed.length);
    expect(ids(tabItems('all'))).toEqual(tabbed);
    expect(ownTab('other-medium-trading-rack')).toBe(ItemCategory.Other);
  });

  spec('EDIT-83', 'hold the houses with the facilities in Facilities, in the game list\'s order, Timeless Pine House last', () => {
    expect(ids(tabItems(ItemCategory.Facility))).toEqual([
      'building-peach-cabin', 'facility-pavilion', 'building-bamboo-cabin', 'building-forest-cabin', 'building-boat-cabin',
      'building-plush-cabin', 'facility-shop', 'building-sunset-cabin', 'building-starbay-cabin', 'building-wave-cabin',
      'building-fluorite-cabin', 'building-orchard-cabin', 'building-myhouse', 'building-pine-cabin',
    ]);
    expect(OBJECT_SHELF_TABS.some((tab) => tab.id === ItemCategory.Building)).toBe(false);
  });

});

describe('the trading racks', () => {
  spec('EDIT-83', 'are the game\'s medium and large racks, side by side in Other, and no small one', () => {
    const racks = getAllItems().filter((item) => item.name.zh?.endsWith('寄售架')).map((item) => item.id);
    expect(racks).toEqual(['other-large-trading-rack', 'other-medium-trading-rack']);
    const other = ids(getCatalogByCategory(ItemCategory.Other));
    expect(other.slice(other.indexOf('other-large-trading-rack'), other.indexOf('other-large-trading-rack') + 2)).toEqual(racks);
    expect(getCatalogItem('other-medium-trading-rack')!.name.en).toBe('Medium Trading Rack');
    expect(getOfferedItem('building-stall')).toBeUndefined();
  });

  spec('EDIT-83', 'answer a search for a trading rack, or for the stall the small one was found by, with the medium rack', () => {
    for (const [query, locale] of [['Trading Rack', 'en'], ['寄售架', 'zh'], ['摊位', 'zh']] as const) {
      expect(ids(searchCatalog(query, locale)), query).toContain('other-medium-trading-rack');
    }
  });
});
