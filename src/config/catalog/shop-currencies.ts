/** The currencies the game's shops sell placeable items for, in the order a cost lists them; `name`
 *  is the game's English name of the currency, which a file states. The interface names an amount of
 *  one through its `price.<id>` copy. */
export const SHOP_CURRENCIES = [
  { id: 'dough', name: 'Dough' },
  { id: 'footprint', name: 'Footprint' },
  { id: 'bazaarJelly', name: 'Bazaar Jelly' },
  { id: 'omniVoucher', name: 'Omni-Voucher' },
] as const satisfies readonly { readonly id: string; readonly name: string }[];

export type ShopCurrency = (typeof SHOP_CURRENCIES)[number]['id'];
