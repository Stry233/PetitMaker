import { isCoatingItem, isFarmland, isSurfacePrint, isPlantRole, isYoungPlant, type CategoryRole } from '../../core/model/catalog/traits';
import type { CategoryId } from '../../core/model/types';
import type { CatalogEntry } from '../../config/catalog/catalog-entry';
import { CATEGORIES, CATEGORY_BY_ID } from '../../config/catalog/categories';
import { LANDMARK_ITEMS as LANDMARK_BODIES } from '../../config/catalog/landmarks';
import { ANCHOR_LANDMARK, LANDMARKS } from '../../core/game/profile';
import { currentCatalogId } from '../../config/catalog/retired-ids';
import { WILD_PLANTING } from '../../config/catalog/wild-planting';

// Assembled in the category registry's order, which generation determinism depends on.
const catalogData = CATEGORIES.flatMap((c) => c.items);

// byId knows every item a save or renderer may meet; byCategory offers only what may still be placed.
const byId = new Map<string, CatalogEntry>();
const byCategory = new Map<string, CatalogEntry[]>();
const known: CatalogEntry[] = [];

/** The offered items in authored order, rebuilt whenever the catalog changes; a cache of what the
 *  catalog offers keys on this array's identity. */
let offered: readonly CatalogEntry[] = [];
let offeredSet: ReadonlySet<CatalogEntry> = new Set();

function reoffer(): void {
  offered = [...byCategory.values()].flat();
  offeredSet = new Set(offered);
}

/** Puts `item` where `held`, the entry of its id it replaces, stood in `list`, else at the end; an
 *  item is in a list only through its id's entry, so a new one is in none. */
function place(list: CatalogEntry[], held: CatalogEntry | undefined, item: CatalogEntry): void {
  const at = held ? list.indexOf(held) : -1;
  if (at >= 0) list[at] = item;
  else list.push(item);
}

function index(item: CatalogEntry): void {
  const held = byId.get(item.id);
  byId.set(item.id, item);
  place(known, held, item);
  // A replacement that is disabled or moves category leaves the list its predecessor was offered in.
  const left = held && (item.disabled || held.category !== item.category) ? byCategory.get(held.category) : undefined;
  if (left?.includes(held!)) left.splice(left.indexOf(held!), 1);
  if (!item.disabled) {
    const list = byCategory.get(item.category) ?? [];
    place(list, held, item);
    byCategory.set(item.category, list);
  }
}

for (const item of catalogData) index(item);
reoffer();

// Every landmark's item (`config/catalog/landmarks.ts`) takes its footprint from the game profile, and
// the profile's icon where it names one. It is known, so saves and renderers meet it, but listed in no
// category, so no placement list offers it; it is locked on every map outside the planet session.
const LANDMARK_ITEMS: CatalogEntry[] = LANDMARKS.map((spec) => {
  const body = LANDMARK_BODIES.find((i) => i.id === spec.id);
  if (!body) throw new Error(`catalog: no item for landmark ${spec.id}`);
  const item = { ...body, width: spec.width, height: spec.height, ...(spec.icon ? { icon: spec.icon } : {}) } as CatalogEntry;
  byId.set(item.id, item);
  known.push(item);
  return item;
});

/** The anchor landmark's item; a game without an anchor (`ANCHOR_LANDMARK` undefined) has none to give. */
export function landmarkItem(): CatalogEntry {
  const item = ANCHOR_LANDMARK && LANDMARK_ITEMS.find((i) => i.id === ANCHOR_LANDMARK!.id);
  if (!item) throw new Error('catalog: the game has no anchor landmark');
  return item;
}

/** Every landmark's item, in profile order. */
export function landmarkItems(): readonly CatalogEntry[] {
  return LANDMARK_ITEMS;
}

export function getCatalogItem(id: string): CatalogEntry | undefined {
  return byId.get(id);
}

/** The item an id kept as text names now, a retired id's replacement included: for reading back a
 *  record, such as the assistant's past tool calls, that no file admission maps. */
export function getRecordedItem(id: string): CatalogEntry | undefined {
  return byId.get(currentCatalogId(id));
}

/** The item only if it may still be placed: known, enabled and not a landmark. */
export function getOfferedItem(id: string): CatalogEntry | undefined {
  const item = byId.get(id);
  return item && offeredSet.has(item) ? item : undefined;
}

/** An item's regional load, 0 off-catalog: the one price every load check and display reads. */
export function catalogLoadValue(catalogId: string): number {
  return byId.get(catalogId)?.loadValue ?? 0;
}

/** A placed object's category, read from its catalog item since a PlacedObject carries none of its
 *  own. Undefined for a catalogId the catalog does not know, which json-codec drops on load. */
export function categoryOf(obj: { catalogId: string }): CategoryId | undefined {
  return byId.get(obj.catalogId)?.category;
}

/** The role an item's category plays, or undefined for a category with none or a missing item. */
export function itemRole(item: { category: CategoryId } | undefined | null): CategoryRole | undefined {
  return item ? CATEGORY_BY_ID.get(item.category)?.role : undefined;
}

/** Whether a person walks through the item as though nothing stood there: ground cover. The walking
 *  views and the readings of where a person can stand ask this one answer. False for a missing item. */
export function isWalkedThrough(item: { category: CategoryId } | undefined | null): boolean {
  return itemRole(item) === 'groundcover';
}

/** The role a placed object's category plays, read through its catalog item like `categoryOf`. */
export function roleOf(obj: { catalogId: string }): CategoryRole | undefined {
  return itemRole(byId.get(obj.catalogId));
}

/** The categories that play `role`, in catalog order; empty for a game without one. */
export function categoriesWithRole(role: CategoryRole): readonly CategoryId[] {
  return CATEGORIES.filter((c) => c.role === role).map((c) => c.id);
}

/** Whether a placed object is a decoration, a plant: the vegetation that generation sweeps out of
 *  gate strips, crossing clearances and paved cells. */
/** Whether an item is planting that reads as untended ground. */
export function isWildPlanting(catalogId: string): boolean {
  return WILD_PLANTING.includes(catalogId);
}

export function isDecoration(obj: { catalogId: string }): boolean {
  return isPlantRole(roleOf(obj));
}

/**
 * Test-support: register a catalog item at runtime so rule unit tests can use
 * fixtures with controlled footprints (e.g. a 2x2 house) independent of the
 * shipped catalog. Not used in production code.
 */
export function __setCatalogItem(item: CatalogEntry): void {
  index(item);
  reoffer();
}

export function getCatalogByCategory(category: CategoryId): readonly CatalogEntry[] {
  return byCategory.get(category) ?? [];
}

/** Every offered item of the categories that play `role`, in catalog order. */
export function getCatalogByRole(role: CategoryRole): CatalogEntry[] {
  return categoriesWithRole(role).flatMap(getCatalogByCategory);
}

/** Every road surface a tile brush can lay, in authored order. */
export function getRoadMaterials(prints = false): CatalogEntry[] {
  return getAllItems().filter(item => isCoatingItem(item) && isSurfacePrint(item) === prints);
}

/** The road materials a path is paved with: every one but farmland, which only crops stand on. */
export function getPavingMaterials(): CatalogEntry[] {
  return getRoadMaterials().filter((item) => !isFarmland(item));
}

/** Whether automatic placement may choose the item: not one with unimplemented rules, a print, which
 *  needs an explicit decoration choice, or a plant's young stage, which only a person places. */
const chosenAutomatically = (i: CatalogEntry): boolean => !i.ruleTBD && !isSurfacePrint(i) && !isYoungPlant(i);

/** The category's items automatic placement may choose. */
export function getPlaceableByCategory(category: CategoryId): CatalogEntry[] {
  return getCatalogByCategory(category).filter(chosenAutomatically);
}

/** `getPlaceableByCategory` for every category that plays `role`, in catalog order. */
export function getPlaceableByRole(role: CategoryRole): CatalogEntry[] {
  return categoriesWithRole(role).flatMap(getPlaceableByCategory);
}

/** Every item `keep` accepts, in authored order, under the same exclusions as `getPlaceableByCategory`:
 *  a pool chosen by trait rather than by category. */
export function getPlaceableWhere(keep: (item: CatalogEntry) => boolean): CatalogEntry[] {
  return getAllItems().filter((i) => chosenAutomatically(i) && keep(i));
}

/** Every item still offered, in authored order: each barrel folder holds one category, so the
 *  flattened byCategory keeps the authored sequence. The same array until the catalog changes. */
export function getAllItems(): readonly CatalogEntry[] {
  return offered;
}

/** Every item a save may name, disabled ones included, in authored order. */
export function getKnownItems(): readonly CatalogEntry[] {
  return known;
}
