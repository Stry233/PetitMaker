/** What a file says of its content's cost at the game's shops: derived as it is written, never read back. */
import { SHOP_CURRENCIES } from '../../../config/catalog/shop-currencies';
import type { ShopPrice } from '../../../config/catalog/catalog-entry';
import type { Cost, Price } from '../../../state/map/map-cost';

/** An amount with its currency under the game's English name, as a file names its items. */
export interface WrittenPrice {
  amount: number;
  currency: string;
}

export interface CostSection {
  /** One total per currency the content pays in: the shop prices of what the shops sell, summed; a
   *  purchase bought once (a road surface, a set) counts once. */
  totals: WrittenPrice[];
  /** The distinct items no shop prices, which add nothing to `totals`. */
  unpriced: number;
}

const NAMES = new Map<string, string>(SHOP_CURRENCIES.map((c) => [c.id, c.name]));

const written = ({ amount, currency }: Price): WrittenPrice => ({ amount, currency: NAMES.get(currency) ?? currency });

export function costSection(cost: Cost): CostSection {
  return { totals: cost.totals.map(written), unpriced: cost.unpriced };
}

/** An item's shop price as a file states it, with the set it is sold in when entries share a purchase. */
export function writtenShopPrice(price: ShopPrice): WrittenPrice & { set?: string } {
  return { ...written(price), ...(price.set === undefined ? {} : { set: price.set }) };
}
