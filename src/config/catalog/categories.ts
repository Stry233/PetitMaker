import type { CategoryRole } from '../../core/model/catalog/traits';
import type { CategoryId } from '../../core/model/types';
import type { CatalogEntry } from './catalog-entry';
import { facility } from './facility';
import { building } from './building';
import { tree } from './tree';
import { flora } from './flora';
import { road } from './road';
import { bridge } from './bridge';
import { ramp } from './ramp';
import { decoration } from './decoration';
import { furniture } from './furniture';
import { utility } from './utility';
import { greenery } from './greenery';
import { outdoor } from './outdoor';
import { fixture } from './fixture';
import { other } from './other';
import { crop } from './crop';
import type { I18nKey } from '../../i18n/keys';

/** The game's item categories. Only game data and its presentation name a member; shared code asks
 *  the category's `role` or an item's traits. A role may span several categories, as the build
 *  menu's furniture tabs all play `decor`. */
export enum ItemCategory {
  Building = 'building',
  Tree = 'tree',
  Flora = 'flora',
  Road = 'road',
  Bridge = 'bridge',
  Ramp = 'ramp',
  Facility = 'facility',
  Decoration = 'decoration',
  Furniture = 'furniture',
  Utility = 'utility',
  Greenery = 'greenery',
  Outdoor = 'outdoor',
  Fixture = 'fixture',
  Other = 'other',
  Crop = 'crop',
}

/** How a category is offered for placing one item at a time. Its shelf tab is `SHELF_TABS`'. */
interface CategoryPlacement {
  /** i18n key of the category's name: the build checklist's card header, and the shelf tab's where
   *  the category's tab holds it alone. */
  readonly tabKey: I18nKey;
  /** i18n key of the category's name as a placing verb ("Place building" in Chinese), a word catalog search matches. */
  readonly placeKey: I18nKey;
  /** Position in the build checklist, the order a player rebuilding the map needs. */
  readonly checklistRank: number;
}

/** The generic 3D stand-in an item draws as when it has no model of its own: a trunk under a cone,
 *  a low bush, a roofed box, a capped kiosk, a deck on posts, a wedge the instance sizes, or a flat
 *  surface slab. */
export type StandInShape = 'tree' | 'bush' | 'house' | 'kiosk' | 'deck' | 'wedge' | 'slab';

export interface CategoryEntry {
  readonly id: ItemCategory;
  /** The category's items in authored order. */
  readonly items: readonly CatalogEntry[];
  /** i18n key listing the words a search may use for the category, separated by commas or ideographic commas. */
  readonly searchKey: I18nKey;
  /** Tint of the category's place and remove effects and of its 3D stand-in when the item has no colour. */
  readonly tint: number;
  /** The flat colour of the category's footprints on a top-down picture of the map. */
  readonly markColor: string;
  /** What the category's items are to the engines; absent where their traits say it. */
  readonly role?: CategoryRole;
  /** The 3D stand-in shape of the category's items. */
  readonly archetype: StandInShape;
  /** The stylize prompt's word for the category, where it names one. */
  readonly stylizeLabel?: 'building' | 'road' | 'plant';
  /** Absent for a surface laid by a brush rather than set down item by item. */
  readonly placement?: CategoryPlacement;
}

/**
 * Every item category, in catalog order. Generation determinism depends on catalog iteration
 * order, so this order never changes casually; each surface orders itself by its own rank.
 */
export const CATEGORIES: readonly CategoryEntry[] = [
  {
    id: ItemCategory.Facility, items: facility as CatalogEntry[], searchKey: 'catalog.terms_facility', tint: 0xfb923c, markColor: '#74b0d4', archetype: 'kiosk', role: 'amenity',
    placement: { tabKey: 'shelf.tab_facility', placeKey: 'menu.place_facility', checklistRank: 4 },
  },
  {
    id: ItemCategory.Building, items: building as CatalogEntry[], searchKey: 'catalog.terms_building', tint: 0xe6c48a, markColor: '#e8a857', archetype: 'house', role: 'home', stylizeLabel: 'building',
    placement: { tabKey: 'shelf.tab_building', placeKey: 'menu.place_building', checklistRank: 0 },
  },
  {
    id: ItemCategory.Tree, items: tree as CatalogEntry[], searchKey: 'catalog.terms_tree', tint: 0x7cc24a, markColor: '#5cb837', archetype: 'tree', role: 'canopy', stylizeLabel: 'plant',
    placement: { tabKey: 'shelf.tab_tree', placeKey: 'menu.place_tree', checklistRank: 1 },
  },
  {
    id: ItemCategory.Flora, items: flora as CatalogEntry[], searchKey: 'catalog.terms_flora', tint: 0xf2a8c8, markColor: '#7dba53', archetype: 'bush', role: 'groundcover', stylizeLabel: 'plant',
    placement: { tabKey: 'shelf.tab_flora', placeKey: 'menu.place_flower', checklistRank: 2 },
  },
  { id: ItemCategory.Road, items: road as CatalogEntry[], searchKey: 'catalog.terms_road', tint: 0xc4a882, markColor: '#d4c9b0', archetype: 'slab', stylizeLabel: 'road' },
  {
    id: ItemCategory.Bridge, items: bridge as CatalogEntry[], searchKey: 'catalog.terms_bridge', tint: 0xc7a06a, markColor: '#c4a06a', archetype: 'deck',
    placement: { tabKey: 'shelf.tab_bridge', placeKey: 'menu.place_bridge', checklistRank: 5 },
  },
  {
    id: ItemCategory.Ramp, items: ramp as CatalogEntry[], searchKey: 'catalog.terms_ramp', tint: 0xb8aeb0, markColor: '#b88c50', archetype: 'wedge',
    placement: { tabKey: 'shelf.tab_ramp', placeKey: 'menu.place_ramp', checklistRank: 6 },
  },
  {
    id: ItemCategory.Decoration, items: decoration as CatalogEntry[], searchKey: 'catalog.terms_decoration', tint: 0xd9a5e0, markColor: '#c79bd6', archetype: 'kiosk', role: 'decor',
    placement: { tabKey: 'shelf.tab_decoration', placeKey: 'menu.place_decoration', checklistRank: 7 },
  },
  {
    id: ItemCategory.Furniture, items: furniture as CatalogEntry[], searchKey: 'catalog.terms_furniture', tint: 0xd8b48a, markColor: '#c49a6c', archetype: 'kiosk', role: 'decor',
    placement: { tabKey: 'shelf.tab_furniture', placeKey: 'menu.place_furniture', checklistRank: 8 },
  },
  {
    id: ItemCategory.Utility, items: utility as CatalogEntry[], searchKey: 'catalog.terms_utility', tint: 0xf2d16b, markColor: '#d9b84a', archetype: 'kiosk', role: 'decor',
    placement: { tabKey: 'shelf.tab_utility', placeKey: 'menu.place_utility', checklistRank: 9 },
  },
  {
    id: ItemCategory.Greenery, items: greenery as CatalogEntry[], searchKey: 'catalog.terms_greenery', tint: 0x74c69d, markColor: '#4f9a6e', archetype: 'bush', role: 'decor',
    placement: { tabKey: 'shelf.tab_greenery', placeKey: 'menu.place_greenery', checklistRank: 10 },
  },
  {
    id: ItemCategory.Outdoor, items: outdoor as CatalogEntry[], searchKey: 'catalog.terms_outdoor', tint: 0xa7b4c9, markColor: '#9a9fb5', archetype: 'kiosk', role: 'decor',
    placement: { tabKey: 'shelf.tab_outdoor', placeKey: 'menu.place_outdoor', checklistRank: 11 },
  },
  {
    id: ItemCategory.Fixture, items: fixture as CatalogEntry[], searchKey: 'catalog.terms_fixture', tint: 0xc8b6a6, markColor: '#a8927e', archetype: 'kiosk', role: 'decor',
    placement: { tabKey: 'shelf.tab_fixture', placeKey: 'menu.place_fixture', checklistRank: 12 },
  },
  {
    id: ItemCategory.Other, items: other as CatalogEntry[], searchKey: 'catalog.terms_other', tint: 0xe0b8a0, markColor: '#c99a80', archetype: 'kiosk', role: 'decor',
    placement: { tabKey: 'shelf.tab_other', placeKey: 'menu.place_other', checklistRank: 13 },
  },
  // Last, so adding the crops moved no generated map.
  {
    id: ItemCategory.Crop, items: crop as CatalogEntry[], searchKey: 'catalog.terms_crop', tint: 0xe0a64a, markColor: '#8a5a34', archetype: 'bush', role: 'crop', stylizeLabel: 'plant',
    placement: { tabKey: 'shelf.tab_crop', placeKey: 'menu.place_crop', checklistRank: 3 },
  },
];

export const CATEGORY_BY_ID: ReadonlyMap<CategoryId, CategoryEntry> = new Map(CATEGORIES.map((c) => [c.id, c]));

type PlacedCategory = CategoryEntry & { readonly placement: CategoryPlacement };

/** The categories placed item by item, in the build checklist's order. */
export function placedCategories(): PlacedCategory[] {
  return CATEGORIES.filter((c): c is PlacedCategory => !!c.placement).sort((a, b) => a.placement.checklistRank - b.placement.checklistRank);
}

/** A tab of the object shelf: `all`, or the first category its row holds. */
export type ShelfTabId = ItemCategory | 'all';

export interface ShelfTabEntry {
  readonly id: ShelfTabId;
  readonly labelKey: I18nKey;
  /** The categories whose items its row holds, in the row's order. */
  readonly categories: readonly ItemCategory[];
  /** Where a tab holds several categories, its row's order by item id, as the game lists them; an
   *  item missing from it follows these in its category's order. */
  readonly order?: readonly string[];
}

/** The game's Facilities list (facilities, houses and self-built houses), by game item number, then
 *  the house it lacks. */
const FACILITY_TAB_ORDER = [
  'building-peach-cabin', // 27002
  'facility-pavilion', // 80007
  'building-bamboo-cabin', // 80022
  'building-forest-cabin', // 80024
  'building-boat-cabin', // 80025
  'building-plush-cabin', // 80027
  'facility-shop', // 80039
  'building-sunset-cabin', // 80045
  'building-starbay-cabin', // 80054
  'building-wave-cabin', // 80056
  'building-fluorite-cabin', // 80058
  'building-orchard-cabin', // 80072
  'building-myhouse', // 80073
  'building-pine-cabin',
] as const;

/** A tab holding the one category `id`, under its name. */
function own(id: ItemCategory): ShelfTabEntry {
  return { id, labelKey: CATEGORY_BY_ID.get(id)!.placement!.tabKey, categories: [id] };
}

/** The tabs after All: the game's Facilities, holding the houses with the facilities, then the plants,
 *  crops, bridges and ramps; then the build menu's decorative tabs in the menu's order; then Other. All reads
 *  them in this order, so its row shows the houses, facilities, plants, bridges and ramps first. */
const CATEGORY_TABS: readonly ShelfTabEntry[] = [
  { ...own(ItemCategory.Facility), categories: [ItemCategory.Facility, ItemCategory.Building], order: FACILITY_TAB_ORDER },
  own(ItemCategory.Tree), own(ItemCategory.Flora), own(ItemCategory.Crop), own(ItemCategory.Bridge), own(ItemCategory.Ramp),
  own(ItemCategory.Furniture), own(ItemCategory.Utility), own(ItemCategory.Fixture), own(ItemCategory.Decoration),
  own(ItemCategory.Greenery), own(ItemCategory.Outdoor),
  own(ItemCategory.Other),
];

/** The object shelf's tabs, left to right; All holds every other tab's row, one after another. */
export const SHELF_TABS: readonly ShelfTabEntry[] = [
  { id: 'all', labelKey: 'shelf.tab_all', categories: CATEGORY_TABS.flatMap((tab) => tab.categories) },
  ...CATEGORY_TABS,
];
