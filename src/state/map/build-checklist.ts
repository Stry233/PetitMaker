/**
 * The build checklist: everything standing on the map, counted, in the order someone rebuilding it
 * by hand in the game would need it.
 *
 * It derives, never counts: the per-item tallies come from `objects/object-index.ts:countByCatalog` and the
 * per-layer cell counts from `map-stats.ts`, both memoized per GridState. A second walk over
 * `state.objects` here would be a second answer to a question those two already answer.
 *
 * Completeness is the point — someone builds from this, so an item silently missing is worse than
 * no list at all. Every entry of `countByCatalog` therefore lands somewhere: in its category's
 * list, the roads, the landmarks or `unresolved`, and `objectTotal` is the sum of the four. The
 * catalog's authored order fixes the order within a category (the same order the item shelf shows),
 * and anything placed that the authored list does not carry is appended rather than dropped.
 *
 * Each row an item of a shop's stands in carries what it costs there, and the list its total per
 * shop currency (`map-cost.ts`, the one rule of both).
 */
import type { GridState, CategoryId } from '../../core/model/types';
import { isCoatingItem, isFarmland } from '../../core/model/catalog/traits';
import type { LocalizedName } from '../../core/model/locale';
import type { I18nKey } from '../../i18n/keys';
import type { CatalogEntry } from '../../config/catalog/catalog-entry';
import { getAllItems, getCatalogByCategory, getCatalogItem, landmarkItems } from '../catalog/catalog';
import { itemCost, mapCost, type Cost, type Price } from './map-cost';
import { getMapStats } from './map-stats';
import { getObjectIndex } from '../objects/object-index';
import { placedCategories } from '../../config/catalog/categories';

const CHECKLIST = placedCategories();

/** The categories a player places one by one, in the order the checklist reads them. Roads are kept
 *  apart: they are a surface laid by the brush, not a thing set down. */
const CHECKLIST_CATEGORIES: readonly CategoryId[] = CHECKLIST.map((c) => c.id);

/** The i18n key each category's card header reads under: the category's name, which its shelf tab
 *  shows where the tab holds it alone, so a category is called the same thing wherever the app names it. */
export const CATEGORY_LABEL: Readonly<Record<string, I18nKey>> = Object.fromEntries(CHECKLIST.map((c) => [c.id, c.placement.tabKey]));

export interface ChecklistItem {
  catalogId: string;
  /** The item's own name map, so the list speaks the reader's language without a per-item key. */
  name: LocalizedName;
  count: number;
  /** Icon PNG basename (resolved via `assets/icon-urls.ts:iconUrl`), carried from the catalog item
   *  so a reader of the list never looks the id back up. Absent for a road tile, which carries
   *  `color` instead. */
  icon?: string;
  /** A road tile's swatch fill, in place of an icon. */
  color?: string;
  /** What the row's count costs at the game's shop that sells it (`map-cost.ts:itemCost`); absent
   *  on an item no shop prices and on a landmark. A row of a set carries the set's price, which the
   *  list's totals count once for the set. */
  cost?: Price;
}

export interface ChecklistGroup {
  category: CategoryId;
  items: ChecklistItem[];
  /** Objects in this group, summed. */
  total: number;
}

export interface ChecklistLayer {
  /** 0 is the ground: it holds no blocks, only the water dug into it. */
  layer: number;
  /** Blocks to place at this layer. A cell of height N takes one at every layer up to N. */
  blocks: number;
  /** Of the map's cells, those whose surface is water at exactly this layer. */
  water: number;
}

export interface BuildChecklist {
  /** The six placeable categories, always present, in `CHECKLIST_CATEGORIES` order. An empty
   *  group is kept so the reader can see that a category has nothing rather than wonder. */
  groups: ChecklistGroup[];
  /** Road surfaces by material, in catalog order, each counted in placed tiles. */
  roads: ChecklistItem[];
  roadTotal: number;
  /** Lowest layer first, which is the order the game requires: nothing stands on nothing. Only
   *  layers that carry something appear. */
  layers: ChecklistLayer[];
  /** The objects of `groups`, summed: what a player places by hand, roads and landmarks apart. */
  placedTotal: number;
  /** Every object counted, the landmarks and the unresolved included. */
  objectTotal: number;
  /** The map's landmarks, in profile order: structures the game lays on the planet rather than
   *  items a player puts down. */
  landmarks: ChecklistItem[];
  landmarkTotal: number;
  /** Objects no section lists. Zero on every map, since each way an object arrives (a file, a code,
   *  a paste, a blueprint) leaves out an item this build does not know, so nothing shows it. */
  unresolved: number;
  /** What `groups` and `roads` cost at the game's shops, with the items among them no shop prices. */
  cost: Cost;
}

/** Each item's placed count, farmland a crop laid counted with the farmland the brush lays, since a
 *  player lays the two the same way. */
function countsByItem(state: GridState): ReadonlyMap<string, number> {
  const counts = new Map(getObjectIndex(state).countByCatalog);
  const offered = getAllItems().find(isFarmland);
  if (!offered) return counts;
  for (const [id, n] of [...counts]) {
    if (id === offered.id || !isFarmland(getCatalogItem(id))) continue;
    counts.set(offered.id, (counts.get(offered.id) ?? 0) + n);
    counts.delete(id);
  }
  return counts;
}

export function buildChecklist(state: GridState): BuildChecklist {
  const counts = countsByItem(state);
  const consumed = new Set<string>();
  let objectTotal = 0;
  for (const n of counts.values()) objectTotal += n;

  const row = (item: CatalogEntry, count: number, priced = true): ChecklistItem => {
    const cost = priced ? itemCost(item, count) : undefined;
    return { catalogId: item.id, name: item.name, count, icon: item.icon, color: item.color, ...(cost === undefined ? {} : { cost }) };
  };
  const listOf = (catalog: Iterable<CatalogEntry>, priced = true): ChecklistItem[] => {
    const items: ChecklistItem[] = [];
    for (const item of catalog) {
      const count = counts.get(item.id) ?? 0;
      if (count === 0 || consumed.has(item.id)) continue;
      consumed.add(item.id);
      items.push(row(item, count, priced));
    }
    return items;
  };
  const listFor = (category: CategoryId): ChecklistItem[] => listOf(getCatalogByCategory(category));

  const landmarks = listOf(landmarkItems(), false);

  const groups: ChecklistGroup[] = CHECKLIST_CATEGORIES.map((category) => ({
    category, items: listFor(category), total: 0,
  }));
  const roads = listOf(getAllItems().filter(isCoatingItem));

  let unresolved = 0;
  for (const [id, count] of counts) {
    if (consumed.has(id)) continue;
    const item = getCatalogItem(id);
    const group = item ? groups.find((g) => g.category === item.category) : undefined;
    if (item && isCoatingItem(item)) {
      roads.push(row(item, count));
    } else if (item && group) {
      group.items.push(row(item, count));
    } else {
      unresolved += count;
    }
  }

  for (const group of groups) group.total = group.items.reduce((n, i) => n + i.count, 0);
  const placedTotal = groups.reduce((n, g) => n + g.total, 0);
  const roadTotal = roads.reduce((n, i) => n + i.count, 0);
  const landmarkTotal = landmarks.reduce((n, i) => n + i.count, 0);

  const stats = getMapStats(state);
  const layers: ChecklistLayer[] = [];
  for (let layer = 0; layer < stats.cellsByLayer.length; layer++) {
    const blocks = stats.cellsByLayer[layer] ?? 0;
    const water = stats.waterByLayer[layer] ?? 0;
    if (blocks > 0 || water > 0) layers.push({ layer, blocks, water });
  }

  return { groups, roads, roadTotal, layers, placedTotal, objectTotal, landmarks, landmarkTotal, unresolved, cost: mapCost(state) };
}

/** Whether a list has a cost to state: something priced, or something no shop prices. */
export const hasCost = (list: Pick<BuildChecklist, 'cost'>): boolean => list.cost.totals.length > 0 || list.cost.unpriced > 0;
