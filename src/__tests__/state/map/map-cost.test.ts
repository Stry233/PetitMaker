/**
 * What a map costs at the game's shops: a player budgets from the totals, so they count only what a
 * shop prices, one total per currency, say how many items they leave out, and count a purchase
 * bought once (a surface however far it is laid, a set whatever of it is used) once.
 */
import { describe, it, expect } from 'vitest';
import type { GridState } from '../../../core/model/types';
import { bumpObjectsVersion } from '../../../core/model/grid-model';
import type { CatalogEntry } from '../../../config/catalog/catalog-entry';
import { SHOP_CURRENCIES, type ShopCurrency } from '../../../config/catalog/shop-currencies';
import { landmarkItem } from '../../../state/catalog/catalog';
import { soldItem, soldSets, unpricedItem } from '../../_support/shop-items';
import { buildChecklist } from '../../../state/map/build-checklist';
import { buildChecklistText, costTotalText, priceText } from '../../../i18n/terms/checklist-text';
import { itemCost, mapCost } from '../../../state/map/map-cost';
import { translatorFor } from '../../../i18n/context';
import { makeState } from '../../_support/map-state';

const [main, second] = SHOP_CURRENCIES.map((c) => c.id) as [ShopCurrency, ShopCurrency];
const [priced, pricedSecond] = [soldItem(main), soldItem(second)];
const [unpriced, pricedRoad, unpricedRoad] = [unpricedItem(), soldItem(main, true), unpricedItem(true)];
const [setMates, otherSets] = soldSets() as [CatalogEntry[], CatalogEntry[]];
const [setMember, otherSet] = [setMates[0]!, otherSets[0]!];

/** A map holding `count` of each item, one cell apart. */
function mapOf(...placed: [CatalogEntry, number][]): GridState {
  const state = makeState(60, 60);
  let n = 0;
  for (const [item, count] of placed) {
    for (let i = 0; i < count; i++, n++) {
      const obj = { id: `o${n}`, catalogId: item.id, position: { x: n % 60, y: Math.floor(n / 60) }, rotation: 0 as const, elevation: 0 };
      state.objects.set(obj.id, obj);
      bumpObjectsVersion(state, { added: [obj] });
    }
  }
  return state;
}
const price = (item: CatalogEntry, times = 1) => ({ amount: item.shopPrice!.amount * times, currency: item.shopPrice!.currency });

describe('the cost of a map at the shops', () => {
  it('[FILE-40] counts a priced item once per one placed', () => {
    expect(mapCost(mapOf([priced, 3]))).toEqual({ totals: [price(priced, 3)], unpriced: 0 });
  });

  it('[FILE-40] adds nothing for an item no shop prices and counts it as unpriced, once per item', () => {
    expect(mapCost(mapOf([priced, 1], [unpriced, 4]))).toEqual({ totals: [price(priced)], unpriced: 1 });
    expect(itemCost(unpriced, 4)).toBeUndefined();
  });

  it('[FILE-40] counts a priced road once however many cells it covers', () => {
    expect(mapCost(mapOf([pricedRoad, 1]))).toEqual({ totals: [price(pricedRoad)], unpriced: 0 });
    expect(mapCost(mapOf([pricedRoad, 40]))).toEqual({ totals: [price(pricedRoad)], unpriced: 0 });
  });

  it('counts an unpriced road as one unpriced item', () => {
    expect(mapCost(mapOf([unpricedRoad, 25]))).toEqual({ totals: [], unpriced: 1 });
  });

  it('[FILE-40] keeps one total per currency, in the currencies\' order, leaving out a currency nothing is paid in', () => {
    const sold = SHOP_CURRENCIES.map(({ id }) => soldItem(id));
    expect(sold.length).toBeGreaterThan(2);
    const cost = mapCost(mapOf(...sold.map((item, n): [CatalogEntry, number] => [item, n + 1]).reverse()));
    expect(cost).toEqual({ totals: sold.map((item, n) => price(item, n + 1)), unpriced: 0 });
    const last = sold.at(-1)!;
    expect(mapCost(mapOf([last, 1])).totals).toEqual([price(last)]);
  });

  it('[FILE-40] pays a set once however many of its items the map uses, and each set on its own', () => {
    expect(setMates.length).toBeGreaterThan(1);
    expect(mapCost(mapOf([setMates[0]!, 7]))).toEqual({ totals: [price(setMember)], unpriced: 0 });
    expect(mapCost(mapOf(...setMates.map((i): [CatalogEntry, number] => [i, 3])))).toEqual({ totals: [price(setMember)], unpriced: 0 });
    const both = mapCost(mapOf([setMates[0]!, 2], [setMates[1]!, 2], [otherSet, 5]));
    const sum = otherSet.shopPrice!.currency === setMember.shopPrice!.currency
      ? [{ amount: setMember.shopPrice!.amount + otherSet.shopPrice!.amount, currency: setMember.shopPrice!.currency }]
      : [price(setMember), price(otherSet)];
    expect(both.totals).toEqual(expect.arrayContaining(sum));
    expect(both.totals).toHaveLength(sum.length);
  });

  it('leaves the planet\'s landmark out of both figures', () => {
    expect(mapCost(mapOf([landmarkItem(), 1], [priced, 2]))).toEqual({ totals: [price(priced, 2)], unpriced: 0 });
  });

  it('is nothing on an empty map', () => {
    expect(mapCost(makeState())).toEqual({ totals: [], unpriced: 0 });
  });
});

describe('the build checklist\'s cost', () => {
  const state = mapOf([priced, 2], [pricedSecond, 1], [unpriced, 1], [pricedRoad, 9], [unpricedRoad, 5], [setMates[0]!, 4], [setMates[1]!, 2]);
  const list = buildChecklist(state);
  const rows = [...list.groups.flatMap((g) => g.items), ...list.roads];
  const rowOf = (item: CatalogEntry) => rows.find((r) => r.catalogId === item.id)!;
  const t = translatorFor('en');

  it('gives each row what its count costs in its own currency, and none where no shop has a price', () => {
    expect(rowOf(priced).cost).toEqual(price(priced, 2));
    expect(rowOf(pricedSecond).cost).toEqual(price(pricedSecond));
    expect(rowOf(pricedRoad).cost).toEqual(price(pricedRoad));
    expect(rowOf(setMates[0]!).cost).toEqual(price(setMember));
    expect(rowOf(setMates[1]!).cost).toEqual(price(setMember));
    expect(rowOf(unpriced).cost).toBeUndefined();
    expect(rowOf(unpricedRoad).cost).toBeUndefined();
  });

  it('[FILE-40] totals per currency, the set once, and counts the rows without a price', () => {
    const sums = new Map<string, number>();
    const add = (p: { amount: number; currency: string }) => sums.set(p.currency, (sums.get(p.currency) ?? 0) + p.amount);
    for (const p of [price(priced, 2), price(pricedSecond), price(pricedRoad), price(setMember)]) add(p);
    expect(list.cost.totals).toEqual(SHOP_CURRENCIES.flatMap(({ id }) => (sums.has(id) ? [{ amount: sums.get(id)!, currency: id }] : [])));
    expect(list.cost.unpriced).toBe(rows.filter((r) => r.cost === undefined).length);
    expect(list.cost.unpriced).toBe(2);
  });

  it('[FILE-40] states the totals, the count left out and each priced row\'s cost in the copied text', () => {
    const lines = buildChecklistText(list, 'en', t).split('\n');
    expect(lines).toContain(costTotalText(t, list.cost));
    for (const total of list.cost.totals) expect(costTotalText(t, list.cost)).toContain(priceText(t, total));
    expect(lines).toContain(t('checklist.cost_unpriced', { n: 2 }));
    expect(lines.find((l) => l.includes(priced.name.en))).toContain(priceText(t, price(priced, 2)));
    expect(lines.find((l) => l.includes(pricedSecond.name.en))).toContain(priceText(t, price(pricedSecond)));
    expect(lines.find((l) => l.includes(pricedRoad.name.en))).toContain(priceText(t, price(pricedRoad)));
    expect(lines.find((l) => l.includes(unpriced.name.en))).not.toContain('(');
  });

  it('names every shop currency in its own words', () => {
    const texts = SHOP_CURRENCIES.map(({ id }) => priceText(t, { amount: 5, currency: id }));
    expect(new Set(texts).size).toBe(SHOP_CURRENCIES.length);
    for (const text of texts) expect(text).toContain('5');
  });

  it('says nothing of cost for a map with nothing to buy', () => {
    const bare = buildChecklist(makeState());
    expect(costTotalText(t, bare.cost)).toBeUndefined();
    expect(buildChecklistText(bare, 'en', t)).not.toContain(t('checklist.cost_unpriced', { n: 0 }));
  });
});
