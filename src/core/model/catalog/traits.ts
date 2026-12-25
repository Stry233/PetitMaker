import type { CatalogItem, PlacementTrait, StandingSurface } from '../types';
import type { JoinReach } from './fence-joins';
import { TERRAIN_GRID_OFFSET } from '../../grid/grid-convert';

/** Whether a catalog item carries a placement trait of the given type. The one shared
 *  predicate for `item.traits.some(t => t.type === ...)` (re-implemented across rules,
 *  tools, edge-cut, renderer) — keep the open-coded form out of higher layers. */
export const hasTrait = (item: CatalogItem, type: PlacementTrait['type']): boolean =>
  item.traits.some(t => t.type === type);

/** Whether an item is a surface coating (a road/path) — coated over terrain, never a blocker. */
export const isCoating = (item: CatalogItem): boolean => hasTrait(item, 'surfaceCoating');

/** The trait variant of the given type. */
type TraitOf<T extends PlacementTrait['type']> = Extract<PlacementTrait, { type: T }>;

/** The item's trait of the given type, typed to that variant, or undefined. */
export function findTrait<T extends PlacementTrait['type']>(
  item: { readonly traits: readonly PlacementTrait[] } | undefined | null, type: T,
): TraitOf<T> | undefined {
  return item?.traits.find((t): t is TraitOf<T> => t.type === type);
}

// Behaviour asks these predicates and the category roles below; a category id remains the shelf grouping
// and the item pools drawn from it.

/**
 * What a category's items are to the engines, which ask the role and never the category id: a tall
 * plant that forms a canopy, a low one that covers the ground, a structure people live in, one that
 * serves them, or a decoration or piece of furniture, which no generator places. A crossing or a
 * surface coating says what it is through its placement traits instead. The game's data maps each
 * category to at most one role; a role may span several categories.
 */
export type CategoryRole = 'canopy' | 'groundcover' | 'home' | 'amenity' | 'decor' | 'crop';

/** Whether generators may place a role's items: decorations and crops are placed by hand only. */
export const generatorPlaces = (role: CategoryRole | undefined): boolean => role !== 'decor' && role !== 'crop';

/** Whether a role's items are plants. */
export const isPlantRole = (role: CategoryRole | undefined): boolean => role === 'canopy' || role === 'groundcover';

/** Whether a role's items are structures, lived in or serving. */
export const isStructureRole = (role: CategoryRole | undefined): boolean => role === 'home' || role === 'amenity';

/** Whether the item is a plant's young stage (`plant.stage`): a person places it, and no pool an
 *  engine draws from on its own holds it, so a generator, a planting or a set never lays one where it
 *  means a tree. False for a missing item. */
export const isYoungPlant = (item: CatalogItem | undefined | null): boolean => !!item?.plant?.stage;

/** Whether the item is a surface coating; false for a missing item. */
export const isCoatingItem = (item: CatalogItem | undefined | null): boolean => !!item && isCoating(item);

/** Whether an item carrying the spacing trait `spacing` keeps its open ground from an item of `role`:
 *  from every carrier, unless the trait names the roles it spaces from (`from`). */
export const spacesFrom = (spacing: Extract<PlacementTrait, { type: 'exclusionRadius' }>, role: CategoryRole | undefined): boolean =>
  !spacing.from || (role !== undefined && spacing.from.includes(role));

/** Whether the item spans water between two flat ends (`waterSpan`). */
export const isBridge = (item: CatalogItem | undefined | null): boolean => !!item && hasTrait(item, 'waterSpan');

/** The longest footprint a span trait lays along its axis: the widest gap plus the near end the
 *  deck rests on. */
export const spanFootprintLength = (span: { max: number }): number => span.max + 1;

/** The longest side any placement of `item` can take, in cells, a bridge at its widest span included. */
export function longestFootprintSide(item: CatalogItem): number {
  const span = findTrait(item, 'waterSpan');
  return Math.max(item.width, item.height, span ? spanFootprintLength(span) : 0);
}

/** Whether the item climbs between two levels (`heightDrop`). */
export const isRamp = (item: CatalogItem | undefined | null): boolean => !!item && hasTrait(item, 'heightDrop');

/** The placement traits that decide their own footprint: a placement carrying one is snapped onto
 *  the site the trait detects as its command resolves (`rules/placement/placement.ts:TRAIT_RESOLVERS`, keyed by
 *  exactly this set), so the position a command carries is a probe anchor, not the footprint. */
const SELF_SNAPPING_TRAITS = ['waterSpan', 'heightDrop'] as const satisfies readonly PlacementTrait['type'][];
export type SelfSnappingTrait = typeof SELF_SNAPPING_TRAITS[number];

/** Whether a trait type is one of `SELF_SNAPPING_TRAITS`. */
export const isSelfSnappingTrait = (type: PlacementTrait['type']): type is SelfSnappingTrait =>
  (SELF_SNAPPING_TRAITS as readonly string[]).includes(type);

/** The ground zones an item's footprint may stand on: its `groundZones` trait, or wholly on buildable
 *  ground for an item without one. */
export function groundZonesOf(item: CatalogItem): Omit<Extract<PlacementTrait, { type: 'groundZones' }>, 'type'> {
  const own = findTrait(item, 'groundZones');
  return own
    ? { onGrass: own.onGrass, onSand: own.onSand, acrossBoundary: own.acrossBoundary }
    : { onGrass: true, onSand: false, acrossBoundary: false };
}

/** The surfaces an item stands on without a `surfaces` trait. */
const GROUND_ONLY: readonly StandingSurface[] = ['ground'];

/** The surfaces an item's footprint may stand on, wholly on one of them: its `surfaces` trait, or
 *  ground alone for an item without one. */
export const surfacesOf = (item: CatalogItem): readonly StandingSurface[] => findTrait(item, 'surfaces')?.on ?? GROUND_ONLY;

/** The surfaces of `surfacesOf` that terrain provides, a table's top left out. */
export const terrainSurfacesOf = (item: CatalogItem): readonly StandingSurface[] => surfacesOf(item).filter((s) => s !== 'table');

/** Whether the item may stand on `surface`; false for a missing item. */
export const standsOn = (item: CatalogItem | undefined | null, surface: StandingSurface): boolean =>
  !!item && surfacesOf(item).includes(surface);

/** The height of a table's top above the ground the table stands on, in cells (`tableTop`);
 *  undefined for an item that is no table. */
export const tableTopHeight = (item: CatalogItem | undefined | null): number | undefined => findTrait(item, 'tableTop')?.height;

/** The part of a table's footprint that is its top where the top is not all of it (`tableTop.over`), in
 *  cells from the footprint's top-left corner at rotation 0; undefined for a top over the whole footprint
 *  and for an item that is no table. */
export const tableTopPart = (item: CatalogItem | undefined | null): { x: number; y: number; w: number; h: number } | undefined =>
  findTrait(item, 'tableTop')?.over;

/** Whether the item is a table, whose top other items may stand on; false for a missing item. */
export const isTable = (item: CatalogItem | undefined | null): boolean => !!item && hasTrait(item, 'tableTop');

/** Whether the item may stand on a table's top: it allows the `table` surface and is no table itself. */
export const ridesTables = (item: CatalogItem | undefined | null): boolean => standsOn(item, 'table') && !isTable(item);

/** Whether the item is a rug (`rug`), which other objects may stand on; false for a missing item. */
export const isRug = (item: CatalogItem | undefined | null): boolean => !!item && hasTrait(item, 'rug');

/** Whether the item is a fence that joins the same item's fences around it (`joinsSameItem`); false
 *  for a missing item. */
export const joinsSameItem = (item: CatalogItem | undefined | null): boolean => !!item && hasTrait(item, 'joinsSameItem');

/** Whether a joining fence joins its four side neighbours alone, never a diagonal one (`joinsSameItem`'s
 *  `sidesOnly`); false for any other item. */
export const joinsSidesOnly = (item: CatalogItem | undefined | null): boolean => findTrait(item, 'joinsSameItem')?.sidesOnly === true;

/** The join family an item belongs to, named by the fence whose run it is part of: its own id for a
 *  joining fence (`joinsSameItem`), the fence a fixed piece names (`joinsAtEnds`); undefined for an
 *  item that takes no part in joins. Members of one family join where they meet. */
export const joinFamily = (item: CatalogItem | undefined | null): string | undefined =>
  !item ? undefined : joinsSameItem(item) ? item.id : findTrait(item, 'joinsAtEnds')?.item;

/** Where a member of a join family joins (`core/model/catalog/fence-joins.ts:JoinReach`); undefined for an
 *  item that takes no part in joins. */
export const joinReach = (item: CatalogItem | undefined | null): JoinReach | undefined =>
  !item ? undefined
    : joinsSameItem(item) ? (joinsSidesOnly(item) ? 'sides' : 'around')
      : hasTrait(item, 'joinsAtEnds') ? 'ends' : undefined;

/** Whether the item is a crossing: a bridge or a ramp, which detects its own site and may stand over coatings. */
export const isCrossing = (item: CatalogItem | undefined | null): boolean => isBridge(item) || isRamp(item);

/** The layers a ramp climbs (its `heightDrop`), 1 for an item without one. */
export const rampDropLayers = (item: CatalogItem | undefined | null): number => findTrait(item, 'heightDrop')?.layers ?? 1;

/** How far a ramp's run reaches onto its upper tier, in cells: its footprint covers the part of the
 *  terrain cell at its high end that the terrain grid's offset leaves inside it. */
export const RAMP_UPPER_RUN = -TERRAIN_GRID_OFFSET.x;

/** Whether the item is farmland, a coating only crops stand on; false for a missing item. */
export const isFarmland = (item: CatalogItem | undefined | null): boolean => !!item && hasTrait(item, 'farmland');

/** Whether the item is a crop; false for a missing item. */
export const isCrop = (item: CatalogItem | undefined | null): boolean => !!item && hasTrait(item, 'crop');

/** The farmland a crop lays where it lands without any (`crop.lays`); undefined for an item that is no crop. */
export const cropLays = (item: CatalogItem | undefined | null): string | undefined => findTrait(item, 'crop')?.lays;

/** Placement, overlap validation and coating removal share this support relation. A crop stands on
 *  farmland and nothing else stands there. */
export const standsOnCoating = (item: CatalogItem | undefined | null, coating: CatalogItem): boolean => {
  if (!item) return false;
  if (isFarmland(coating)) return isCrop(item);
  return hasTrait(item, 'coatingSupport') || (hasTrait(item, 'growsOnPlantable') && hasTrait(coating, 'plantable'));
};

/** Coatings replace only their own layer; omitted layer is ordinary pavement. */
export const coatingLayer = (item: CatalogItem | undefined | null): number => findTrait(item, 'surfaceCoating')?.layer ?? 0;
export const isSurfacePrint = (item: CatalogItem | undefined | null): boolean => isCoatingItem(item) && coatingLayer(item) > 0;

/** Whether tiles of the coating hold no corner cut, since the surface draws every tile whole
 *  (`surfaceCoating.uncut`); false for a missing item. */
export const staysUncut = (item: CatalogItem | undefined | null): boolean => findTrait(item, 'surfaceCoating')?.uncut === true;

/** Repainting replaces its own layer; compatible solids preserve the coatings beneath them. Farmland
 *  gives way only to another coating: any other solid is refused on it (V-FARM-01), never laid over it. */
export const replacesCoating = (item: CatalogItem | undefined | null, coating: CatalogItem): boolean =>
  !isCrossing(item) && !standsOnCoating(item, coating) && (!isCoatingItem(item) || coatingLayer(item) === coatingLayer(coating))
  && (isCoatingItem(item) || !isFarmland(coating));
