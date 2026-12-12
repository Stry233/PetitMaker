// @vitest-environment jsdom
/** Map stats states what the map costs at the game's shops: a total per currency, the items it leaves out, and
 *  each priced row's cost. */
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { BuildChecklist } from '../../../../../ui/chrome/modals/export/BuildChecklist';
import { I18nProvider, translateFor } from '../../../../../i18n/context';
import { SHOP_CURRENCIES, type ShopCurrency } from '../../../../../config/catalog/shop-currencies';
import { soldItem, soldSets, unpricedItem } from '../../../../_support/shop-items';
import { makeState } from '../../../../_support/map-state';
import { resetStore, setStoreState } from '../../../../_support/store';

beforeEach(() => { resetStore(); setStoreState({ locale: 'en' }); });

const [main, second] = SHOP_CURRENCIES;
const [priced, other, road, unpriced] = [soldItem(main.id), soldItem(second.id), soldItem(main.id, true), unpricedItem()];
const inSet = soldSets()[0]!.slice(0, 2);
const price = (n: number, currency: ShopCurrency = main.id) => translateFor('en', `price.${currency}`, { n });
const rowCost = (id: string) => within(screen.getByTestId(`checklist-item-${id}`)).queryByTestId('checklist-item-cost')?.textContent;

describe('Map stats cost', () => {
  it('[FILE-40] shows a total per currency with the unpriced count, and a cost on each priced row alone', () => {
    const state = makeState();
    const put = (id: string, catalogId: string, x: number, y: number) =>
      state.objects.set(id, { id, catalogId, position: { x, y }, rotation: 0, elevation: 0 });
    put('a', priced.id, 2, 2); put('b', priced.id, 6, 2); put('c', unpriced.id, 10, 2); put('d', other.id, 14, 2);
    for (let x = 0; x < 5; x++) put(`r${x}`, road.id, x, 10);
    render(<I18nProvider><BuildChecklist subject={state} /></I18nProvider>);

    const total = screen.getByTestId('checklist-cost');
    expect(total.textContent).toContain(price(2 * priced.shopPrice!.amount + road.shopPrice!.amount));
    expect(total.textContent).toContain(price(other.shopPrice!.amount, second.id));
    expect(total.textContent).toContain(translateFor('en', 'checklist.cost_unpriced', { n: 1 }));
    expect(rowCost(priced.id)).toBe(price(2 * priced.shopPrice!.amount));
    expect(rowCost(other.id)).toBe(price(other.shopPrice!.amount, second.id));
    expect(rowCost(road.id)).toBe(price(road.shopPrice!.amount));
    expect(rowCost(unpriced.id)).toBeUndefined();
  });

  it('[FILE-40] counts a set once in the total however many of its items the map uses', () => {
    const state = makeState();
    inSet.forEach((item, i) => {
      for (let n = 0; n < 3; n++) state.objects.set(`s${i}-${n}`, { id: `s${i}-${n}`, catalogId: item.id, position: { x: 2 + n * 2, y: 2 + i * 2 }, rotation: 0, elevation: 0 });
    });
    expect(inSet[0]!.shopPrice!.set).toBe(inSet[1]!.shopPrice!.set);
    render(<I18nProvider><BuildChecklist subject={state} /></I18nProvider>);
    const { amount, currency } = inSet[0]!.shopPrice!;
    expect(screen.getByTestId('checklist-cost').textContent).toContain(translateFor('en', 'checklist.cost_total', { price: price(amount, currency) }));
  });

  it('[FILE-40] shows no cost on a map with nothing to buy', () => {
    render(<I18nProvider><BuildChecklist subject={makeState()} /></I18nProvider>);
    expect(screen.queryByTestId('checklist-cost')).toBeNull();
  });
});
