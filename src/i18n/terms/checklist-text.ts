/**
 * The build checklist and its prices as text: a price in its currency's words, a list's total line,
 * and the whole list as the flat sheet the copy button puts on the clipboard.
 */
import type { Locale, LocalizedName } from '../../core/model/locale';
import { CATEGORY_LABEL, hasCost, type BuildChecklist, type ChecklistItem } from '../../state/map/build-checklist';
import type { Cost, Price } from '../../state/map/map-cost';
import type { Translate } from '../keys';
import { layerName } from './layer-name';

/** How a cost's figures are written for the reader: a number as the locale groups it, and a run of
 *  prices as the locale joins a list. */
export interface CostWriting {
  number: (n: number) => string;
  join: (prices: readonly string[]) => string;
}
const PLAIN_WRITING: CostWriting = { number: String, join: (prices) => prices.join(', ') };

/** What `price` reads as, in its currency's own words; a figure the writing leaves as it is stays a
 *  number, so the copy takes its plural form. */
export function priceText(t: Translate, price: Price, { number }: Pick<CostWriting, 'number'> = PLAIN_WRITING): string {
  const text = number(price.amount);
  return t(`price.${price.currency}`, { n: text === String(price.amount) ? price.amount : text });
}

/** The line stating a list's totals, one per currency it pays in; undefined for a list that pays nothing. */
export function costTotalText(t: Translate, cost: Cost, writing: CostWriting = PLAIN_WRITING): string | undefined {
  if (cost.totals.length === 0) return undefined;
  return t('checklist.cost_total', { price: writing.join(cost.totals.map((total) => priceText(t, total, writing))) });
}

/**
 * The checklist as a flat text sheet, for the "copy as text" button: a header line, `heading` (the map
 * stats tab's name, or a blueprint's), with the total,
 * what the list costs at the game's shops per currency and how many items that leaves out,
 * the landmarks, one section per category card with its items as `  {count}x {name}` and what each row costs, roads with cell counts, and
 * terrain as one indented line per layer. Sections with nothing are omitted, same as the panel. `writing`
 * writes a cost's figures for the reader's locale.
 *
 * Pure: everything it prints comes from `list` + `locale` + `t`, so a fixed `BuildChecklist`
 * fixture reproduces an exact string, which is what pins its shape in tests.
 */
export function buildChecklistText(
  list: BuildChecklist, locale: Locale, t: Translate, heading: string = t('share.tab_stats'), writing: CostWriting = PLAIN_WRITING,
): string {
  const nameOf = (name: LocalizedName): string => name[locale] ?? name.en;
  const costOf = (item: ChecklistItem): string => (item.cost === undefined ? '' : ` (${priceText(t, item.cost, writing)})`);
  const groupsWithItems = list.groups.filter((g) => g.items.length > 0);
  const { placedTotal } = list;
  const nothing = groupsWithItems.length === 0 && list.roads.length === 0 && list.layers.length === 0;

  const lines: string[] = [`${heading}: ${t('checklist.total', { n: placedTotal })}`];
  if (hasCost(list)) {
    const total = costTotalText(t, list.cost, writing);
    if (total !== undefined) lines.push(total);
    if (list.cost.unpriced > 0) lines.push(t('checklist.cost_unpriced', { n: list.cost.unpriced }));
  }

  if (list.landmarks.length > 0) {
    lines.push('', `${t('checklist.sec_landmarks')} (${list.landmarkTotal})`);
    for (const item of list.landmarks) lines.push(`  ${item.count}x ${nameOf(item.name)}`);
  }

  if (groupsWithItems.length > 0) {
    lines.push('', `${t('checklist.sec_objects')} (${placedTotal})`);
    for (const group of groupsWithItems) {
      const label = CATEGORY_LABEL[group.category];
      lines.push('', `${label ? t(label) : group.category} (${group.total})`);
      for (const item of group.items) lines.push(`  ${item.count}x ${nameOf(item.name)}${costOf(item)}`);
    }
  }

  if (list.roads.length > 0) {
    lines.push('', `${t('checklist.sec_roads')} (${t('units.cells', { n: list.roadTotal })})`);
    for (const item of list.roads) lines.push(`  ${nameOf(item.name)}: ${t('units.cells', { n: item.count })}${costOf(item)}`);
  }

  if (list.layers.length > 0) {
    lines.push('', `${t('checklist.sec_terrain')}:`);
    for (const layer of list.layers) {
      const label = layerName(t, layer.layer);
      const bits: string[] = [];
      if (layer.blocks > 0) bits.push(t('units.cells', { n: layer.blocks }));
      if (layer.water > 0) bits.push(t('checklist.water_part', { n: layer.water }));
      lines.push(`  ${label} ${bits.join(', ')}`);
    }
  }

  if (nothing) lines.push('', t('checklist.empty'));

  return lines.join('\n');
}
