/**
 * What the object shelf shows, both shapes alike: its tabs, the tab it opens on, the items a search
 * or a tab offers, the planting card, and whether the brush button stands and can paint. A planet
 * session's row offers the landmarks the planet editor places instead, with no tabs or search. The
 * planting card a category plants is the macros' answer, handed in as `patchOf`.
 */
import type { CatalogItem } from '../../core/model/types';
import type { Locale } from '../../core/model/locale';
import { landmarkSpec } from '../../core/game/profile';
import { CATEGORY_BY_ID, SHELF_TABS, type ItemCategory, type ShelfTabEntry, type ShelfTabId } from '../../config/catalog/categories';
import { getCatalogByCategory, getCatalogItem, landmarkItems } from './catalog';
import { searchCatalog, type SearchTerms } from './catalog-search';
import { armedMacroOf, armedPicksOf, type EditModeInputs } from '../editing/edit-mode';
import { paintsJoined, placesOneAtATime } from '../objects/object-geometry';

/** A tab: its id, the short name a tab has room for and the categories its row holds. `menu.place_*`
 *  names a category as a placing verb ("Place building" in Chinese), a sentence where this is a label. */
type ShelfTab = ShelfTabEntry;

/** The tabs left to right: All, then the tabs of the categories placed item by item (roads are a brush
 *  surface of their own). */
export const OBJECT_SHELF_TABS: readonly ShelfTab[] = SHELF_TABS;

const TAB_BY_ID: ReadonlyMap<ShelfTabId, ShelfTab> = new Map(OBJECT_SHELF_TABS.map((tab) => [tab.id, tab]));

function tabOf(id: ShelfTabId): ShelfTab {
  return TAB_BY_ID.get(id) ?? OBJECT_SHELF_TABS[0]!;
}

/** The row of tab `id`: All's is every other tab's row in turn, another's its categories' items in its
 *  `order` where it gives one. */
export function tabItems(id: ShelfTabId): CatalogItem[] {
  const tab = tabOf(id);
  if (tab.id === 'all') return OBJECT_SHELF_TABS.filter((t) => t.id !== 'all').flatMap((t) => tabItems(t.id));
  const items = tab.categories.flatMap((category) => getCatalogByCategory(category));
  const order = tab.order;
  if (!order) return items;
  const rank = (item: CatalogItem): number => { const i = order.indexOf(item.id); return i < 0 ? order.length : i; };
  return items.map((item, i) => ({ item, i })).sort((a, b) => rank(a.item) - rank(b.item) || a.i - b.i).map(({ item }) => item);
}

/** Whether tab `id`'s row holds item `itemId`. */
export function tabHolds(id: ShelfTabId, itemId: string): boolean {
  const category = getCatalogItem(itemId)?.category;
  return category !== undefined && tabOf(id).categories.some((c) => c === category);
}

/** The tab of the item's own kind, never All; null for an item no tab holds. */
function ownTab(itemId: string): ShelfTabId | null {
  return OBJECT_SHELF_TABS.find((tab) => tab.id !== 'all' && tabHolds(tab.id, itemId))?.id ?? null;
}

/** The planting card a category plants, or null. */
type PatchOf<M extends string = string> = (category: ItemCategory) => M | null;

/** The planting card tab `id` offers: its category's where it holds one, none where it holds several. */
export function tabPatch<M extends string>(id: ShelfTabId, patchOf: PatchOf<M>): M | null {
  const { categories } = tabOf(id);
  return categories.length === 1 ? patchOf(categories[0]!) : null;
}

/** The tab the shelf opens on: the tab `left` names where it holds the armed item or planting card,
 *  else the armed item's own tab or the planting card's, so returning reopens where the visitor was;
 *  with nothing armed the tab `left` names, else the first. */
export function openingTab(
  armed: { itemId: string | null; macro: string | null }, patchOf: PatchOf<string>, left: ShelfTabId | null = null,
): ShelfTabId {
  const kept = left !== null && TAB_BY_ID.has(left) ? left : null;
  const first = OBJECT_SHELF_TABS[0]!.id;
  if (armed.itemId) {
    if (kept !== null && tabHolds(kept, armed.itemId)) return kept;
    return ownTab(armed.itemId) ?? kept ?? first;
  }
  if (armed.macro) {
    if (kept !== null && tabPatch(kept, patchOf) === armed.macro) return kept;
    return OBJECT_SHELF_TABS.find((tab) => tabPatch(tab.id, patchOf) === armed.macro)?.id ?? kept ?? first;
  }
  return kept ?? first;
}

/**
 * What the row shows: the search result while there is a query (active locale and English, the
 * kinds, colours and categories named by `terms`), the tab's row otherwise; items of a category with
 * no tab are never offered.
 */
export function shelfItems(query: string, tab: ShelfTabId, locale: Locale, terms: SearchTerms): CatalogItem[] {
  if (query.trim()) {
    return searchCatalog(query, locale, terms).filter((item) => !!CATEGORY_BY_ID.get(item.category)?.placement);
  }
  return tabItems(tab);
}

/** What the planet session's shelf offers: the landmarks the planet editor places, in profile order.
 *  The placer lays each at its profile footprint, unturned. */
export function planetShelfItems(): CatalogItem[] {
  return landmarkItems().filter((item) => landmarkSpec(item.id)?.editorPlaceable);
}

/** Whether the shelf offers `itemId` as a card: one of the planet session's landmarks while a planet
 *  is being edited, else an item a tab's row holds. */
export function shelfOffers(itemId: string, planetSession: boolean): boolean {
  if (planetSession) return planetShelfItems().some((item) => item.id === itemId);
  const tab = ownTab(itemId);
  return tab !== null && tabItems(tab).some((item) => item.id === itemId);
}

/** What one shelf's row reads. */
interface ShelfViewInputs<M extends string = string> {
  query: string;
  tab: ShelfTabId;
  /** The catalog row (`shelfItems`) or, in a planet session, its own. */
  all: readonly CatalogItem[];
  /** Narrows the row to the items a caller can use. */
  only?: (item: CatalogItem) => boolean;
  /** A chooser reports an item and arms nothing. */
  chooser: boolean;
  /** A planet session's row, which has no categories and no search. */
  sourced: boolean;
  patchOf: PatchOf<M>;
}

export interface ShelfView<M extends string = string> {
  items: readonly CatalogItem[];
  /** The tabs that still hold something under `only`; a sourced row has none. */
  tabs: readonly ShelfTab[];
  searching: boolean;
  /** The planting card the row offers first: only on the tab of a category it plants and never in a
   *  search; a narrowed or sourced row offers none, since a patch is not an item a caller can use. */
  patchId: M | null;
  /** Whether the brush button stands in the names' row: on the live shelf rather than a chooser's or a planet session's. */
  brushes: boolean;
  /** Whether some item the row shows can be painted (`placesOneAtATime`); where none can, the button is unavailable. */
  paints: boolean;
}

export function objectShelfView<M extends string>({ query, tab, all, only, chooser, sourced, patchOf }: ShelfViewInputs<M>): ShelfView<M> {
  const items = only ? all.filter(only) : all;
  const searching = !sourced && query.trim().length > 0;
  const patchId = tabPatch(tab, patchOf);
  return {
    items,
    tabs: sourced ? [] : only ? OBJECT_SHELF_TABS.filter((t) => tabItems(t.id).some(only)) : OBJECT_SHELF_TABS,
    searching,
    patchId: !searching && !only && !sourced ? patchId : null,
    brushes: !chooser && !sourced,
    paints: items.some((item) => !placesOneAtATime(item)),
  };
}

/** Why the brush bar is refused: a planting card is armed, which lays its own planting; an armed item
 *  is placed one at a time; or the row shows no item a stroke can lay (EDIT-69). */
export type BrushBarRefusal = 'planting' | 'one-at-a-time' | 'row';

/** Why the object shelf's brush bar may not open over what `s` has armed and a row that `paints`
 *  (`ShelfView.paints`; a caller that sees no row passes none), or null where it may. The brush button
 *  says it and `slices/edit.ts:setObjectBrushBar` refuses by it. */
export function brushBarRefusal(s: { editMode: EditModeInputs }, paints = true): BrushBarRefusal | null {
  if (armedMacroOf(s) !== null) return 'planting';
  if (armedPicksOf(s).some((id) => placesOneAtATime(getCatalogItem(id)))) return 'one-at-a-time';
  return paints ? null : 'row';
}

/** Whether the brush bar's spacing applies to what `s` has armed (EDIT-66): not to a joining fence,
 *  which Paint lays on every cell of its shape so each piece joins the next (EDIT-69). */
export function spacingApplies(s: { editMode: EditModeInputs }): boolean {
  return !armedPicksOf(s).some((id) => paintsJoined(getCatalogItem(id)));
}

/** The card a reveal asked for, once the row it stands in is the one showing: a tab holding it, with
 *  no query. */
export function revealingCard(pending: string | null, query: string, tab: ShelfTabId): string | null {
  return pending && !query && tabHolds(tab, pending) ? pending : null;
}
