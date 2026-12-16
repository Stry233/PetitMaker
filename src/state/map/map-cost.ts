/**
 * What a map costs at the game's shops, one total per shop currency: the one rule every figure of
 * it reads (the build checklist's rows and totals, the statistics a file carries).
 *
 * Only a shop price counts (`CatalogEntry.shopPrice`). An item no shop sells adds nothing and is
 * counted as unpriced, so the totals always say what they leave out. Landmarks are the planet's own
 * and are neither priced nor unpriced.
 *
 * A purchase is paid once or once per object. What is bought once has a purchase key: a surface (a
 * road or a print) is one purchase however many cells it covers, and the entries of one set are one
 * purchase between them. Anything else is bought once per object placed.
 */
import type { GridState } from '../../core/model/types';
import { isLandmarkItem } from '../../core/model/planet/landmarks';
import { isCoatingItem } from '../../core/model/catalog/traits';
import type { CatalogEntry } from '../../config/catalog/catalog-entry';
import { SHOP_CURRENCIES, type ShopCurrency } from '../../config/catalog/shop-currencies';
import { getCatalogItem } from '../catalog/catalog';
import { getObjectIndex } from '../objects/object-index';

/** An amount of one shop currency. */
export interface Price {
  amount: number;
  currency: ShopCurrency;
}

export interface Cost {
  /** The shop prices of everything priced, summed per currency, in `SHOP_CURRENCIES` order; a
   *  currency nothing is paid in is left out. */
  totals: Price[];
  /** The distinct items no shop prices; they add nothing to `totals`. */
  unpriced: number;
}

/** The purchase an item bought once belongs to: its set's, else its own for a surface; undefined
 *  for an item bought once per object. */
function purchaseKey(item: CatalogEntry): string | undefined {
  if (item.shopPrice?.set !== undefined) return `set:${item.shopPrice.set}`;
  return isCoatingItem(item) ? `item:${item.id}` : undefined;
}

/** What `count` placed of `item` cost: its shop price each, or its price once for a purchase bought
 *  once. Undefined for an item no shop prices. */
export function itemCost(item: CatalogEntry, count: number): Price | undefined {
  const price = item.shopPrice;
  if (price === undefined || count <= 0) return undefined;
  return { amount: purchaseKey(item) === undefined ? price.amount * count : price.amount, currency: price.currency };
}

/** The cost of `counts`, the placed count of each catalog id; an id the catalog does not know and a
 *  landmark are passed over, and a purchase several of the ids share is paid once. */
export function costOf(counts: Iterable<readonly [catalogId: string, count: number]>): Cost {
  const sums = new Map<ShopCurrency, number>();
  const bought = new Set<string>();
  let unpriced = 0;
  for (const [id, count] of counts) {
    const item = getCatalogItem(id);
    if (!item || count <= 0 || isLandmarkItem(id)) continue;
    const price = itemCost(item, count);
    if (price === undefined) { unpriced++; continue; }
    const key = purchaseKey(item);
    if (key !== undefined) {
      if (bought.has(key)) continue;
      bought.add(key);
    }
    sums.set(price.currency, (sums.get(price.currency) ?? 0) + price.amount);
  }
  const totals = SHOP_CURRENCIES.flatMap(({ id }) => (sums.has(id) ? [{ amount: sums.get(id)!, currency: id }] : []));
  return { totals, unpriced };
}

/** What everything standing on the map costs. */
export function mapCost(state: GridState): Cost {
  return costOf(getObjectIndex(state).countByCatalog);
}
