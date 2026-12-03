import { describe, expect, it } from 'vitest';
import { CATEGORIES, SHELF_TABS, placedCategories, ItemCategory } from '../../../config/catalog/categories';
import { isCoatingItem, isCrossing } from '../../../core/model/traits';
import { LANDMARK_ITEMS } from '../../../config/catalog/landmarks';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const CATALOG_DIR = resolve(__dirname, '../../../config/catalog');

describe('the category registry', () => {
  it('lists every item record in a category folder, the landmark bodies kept there excepted', () => {
    const listed = new Set([...CATEGORIES.flatMap((c) => c.items), ...LANDMARK_ITEMS].map((i) => i.id));
    const unlisted = readdirSync(CATALOG_DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).flatMap((dir) =>
      readdirSync(join(CATALOG_DIR, dir.name)).filter((f) => f.endsWith('.json') && !f.endsWith('.model.json'))
        .map((f) => (JSON.parse(readFileSync(join(CATALOG_DIR, dir.name, f), 'utf8')) as { id: string }).id))
      .filter((id) => !listed.has(id));
    expect(unlisted).toEqual([]);
    const landmarks = new Set(LANDMARK_ITEMS.map((i) => i.id));
    expect(CATEGORIES.flatMap((c) => c.items).filter((i) => landmarks.has(i.id))).toEqual([]);
  });

  it('lists every item category exactly once, each with a tint', () => {
    expect(CATEGORIES.map((c) => c.id).sort()).toEqual(Object.values(ItemCategory).sort());
    for (const c of CATEGORIES) expect(Number.isInteger(c.tint)).toBe(true);
  });

  it('holds only items of the entry\'s own category', () => {
    for (const c of CATEGORIES) for (const item of c.items) expect(item.category).toBe(c.id);
  });

  it('gives the build checklist a distinct position for every placed category', () => {
    const placed = CATEGORIES.filter((c) => c.placement).length;
    expect(placedCategories().map((c) => c.placement.checklistRank)).toEqual([...Array(placed).keys()]);
  });

  it('stands every placed category on one shelf tab after All, and All on every one', () => {
    const placed = CATEGORIES.filter((c) => c.placement).map((c) => c.id).sort();
    const [all, ...rest] = SHELF_TABS;
    expect(all!.id).toBe('all');
    expect(rest.flatMap((tab) => tab.categories).sort()).toEqual(placed);
    expect([...all!.categories].sort()).toEqual(placed);
  });

  it('orders a tab of several categories over exactly its items', () => {
    for (const tab of SHELF_TABS.filter((t) => t.id !== 'all' && t.categories.length > 1)) {
      const held = CATEGORIES.filter((c) => tab.categories.includes(c.id)).flatMap((c) => c.items).filter((i) => !i.disabled).map((i) => i.id);
      expect([...(tab.order ?? [])].sort()).toEqual(held.sort());
    }
  });

  it('leaves a category without a role only where every item is a surface or a crossing by its traits', () => {
    const unnamed = CATEGORIES.filter((c) => !c.role).flatMap((c) => c.items).filter((i) => !isCoatingItem(i) && !isCrossing(i));
    expect(unnamed.map((i) => i.id)).toEqual([]);
  });

  it('leaves road, a brush surface, off every placement surface', () => {
    expect(CATEGORIES.find((c) => c.id === ItemCategory.Road)!.placement).toBeUndefined();
  });
});
