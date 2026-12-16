/** Catalog items picked by how the game's shops sell them, for tests of what a map costs. */
import { isCoatingItem } from '../../core/model/catalog/traits';
import type { CatalogEntry } from '../../config/catalog/catalog-entry';
import { getAllItems } from '../../state/catalog/catalog';

const first = (keep: (item: CatalogEntry) => boolean): CatalogEntry => {
  const item = getAllItems().find(keep);
  if (!item) throw new Error('the catalog holds no such item');
  return item;
};

/** An item sold on its own in `currency`: a surface (a road or a print) when `surface`, else a placed object. */
export const soldItem = (currency: string, surface = false): CatalogEntry =>
  first((i) => isCoatingItem(i) === surface && i.shopPrice?.currency === currency && i.shopPrice.set === undefined);

/** An item no shop prices. */
export const unpricedItem = (surface = false): CatalogEntry => first((i) => isCoatingItem(i) === surface && i.shopPrice === undefined);

/** The items of each set a shop sells as one purchase, by set. */
export function soldSets(): CatalogEntry[][] {
  const sets = new Map<string, CatalogEntry[]>();
  for (const item of getAllItems()) {
    const set = item.shopPrice?.set;
    if (set === undefined) continue;
    if (!sets.has(set)) sets.set(set, []);
    sets.get(set)!.push(item);
  }
  return [...sets.values()];
}
