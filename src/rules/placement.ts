/**
 * V-PLACE-TRAIT: Trait-based object placement validation (pre-command).
 *
 * Its resolve step snaps an item whose trait decides its own footprint (`TRAIT_RESOLVERS`: the
 * bridge's span, the ramp's cliff) onto a copy of the command. Validation then runs each trait's
 * validator from `TRAIT_VALIDATORS`, which names every trait type with its own description, against
 * the command as it lands.
 */
import {
  CommandType,
  TerrainType,
  type GridState,
  type MacroCoord,
  type CatalogItem,
  type PlaceObjectCommand,
  type PlacedObject,
  type PlacementTrait,
  type StandingSurface,
  type ValidationError,
} from '../core/model/types';
import { getCell } from '../core/model/grid-model';
import { footprintCells, terrainCellsUnder } from '../core/grid/footprint';
import { realSurface, standingSurfaceOf, surfaceElevation } from '../core/domain/terrain/terrain-surface';
import { getAllItems, getCatalogItem, itemRole } from '../state/catalog';
import { getPlacedObjectSize, objectRect, onItemGrid } from '../state/object-geometry';
import { entriesNear, getObjectIndex } from '../state/object-index';
import { bridgeSpanHolds, detectBridgeSpan } from '../core/domain/terrain/bridge-span';
import { detectRampSpan, rampSpanHolds } from '../core/domain/terrain/ramp-span';
import { BASE_SUPPORT, PLACEMENT_GRID, TERRAIN_GRID } from '../core/game/profile';
import { BUILDABLE_ZONES, SAND_ZONE, zoneName } from '../core/game/zones';
import { evidenceOn } from '../core/grid/grids';
import { findTrait, isSelfSnappingTrait, RAMP_UPPER_RUN, ridesTables, standsOn, terrainSurfacesOf, type SelfSnappingTrait } from '../core/model/traits';
import { tableStanding, tableUnder } from '../state/table-top';
import { rectGap, type Rect } from '../core/grid/rect';
import type { RuleMessageKey } from './messages';
import { definePreRule, type Fail } from './define';

/** What every trait validator reads: the placement being judged and the cells it covers. */
interface TraitCheck {
  item: CatalogItem;
  cmd: PlaceObjectCommand;
  state: GridState;
  footprint: MacroCoord[];
  pos: MacroCoord;
  fail: Fail;
}

type TraitValidator<K extends PlacementTrait['type']> =
  (trait: Extract<PlacementTrait, { type: K }>, at: TraitCheck) => ValidationError[];

/** The fields a trait that decides its own footprint snaps; null when `object` already stands as
 *  the trait resolves it, or when nothing near it resolves (validation then refuses it). */
type TraitResolver<K extends PlacementTrait['type']> = (
  trait: Extract<PlacementTrait, { type: K }>, item: CatalogItem, object: PlacedObject, state: GridState,
) => Partial<PlacedObject> | null;

/** The traits that resolve a placement before it is judged, one per `SELF_SNAPPING_TRAITS` entry. A resolved object already stands, so
 *  resolving the command a placement landed as lands it again unchanged. */
const TRAIT_RESOLVERS: { [K in SelfSnappingTrait]: TraitResolver<K> } = {
  // A bridge spans two flat ends of equal height across a gap within [min, max]; detection reads
  // the gap cell it is handed and snaps position, rotation, span length and deck elevation.
  waterSpan(trait, item, object, state) {
    if (bridgeSpanHolds(state, object, item.width, trait.min, trait.max)) return null;
    const span = detectBridgeSpan(state, object.position, item.width, trait.min, trait.max);
    return span && { rotation: span.rotation, position: span.position, spanLength: span.spanLength, elevation: span.elevation };
  },
  // A ramp climbs a cliff exactly `layers` high beside the anchor; detection snaps position,
  // rotation and the high end's elevation.
  heightDrop(trait, item, object, state) {
    if (rampSpanHolds(state, object, item.width, item.height, trait.layers)) return null;
    const span = detectRampSpan(state, object.position, item.width, item.height, trait.layers);
    return span && { rotation: span.rotation, position: span.position, elevation: span.elevation };
  },
};

/**
 * The `flat` trait's own test: every terrain cell the footprint `body` rests on
 * (`core/grid/footprint.ts:terrainCellsUnder`) whose surface is off `base`, or is water unless
 * `onWater` lets the body stand there. On whole cells that is the covered footprint plus one cell past
 * the last on each axis (the dual-grid margin); a half-cell anchor or side rests on fewer. Off-map
 * cells report nothing.
 */
function unlevelCells(state: GridState, body: Rect, base: number, onWater: boolean): MacroCoord[] {
  const offenders: MacroCoord[] = [];
  for (const c of terrainCellsUnder(body)) {
    const cell = getCell(state.cells, c.x, c.y);
    if (!cell) continue;
    const surf = realSurface(cell.terrain);
    if ((!onWater && surf?.type === TerrainType.Water) || (surf?.elevation ?? 0) !== base) offenders.push(c);
  }
  return offenders;
}

/** `unlevelCells` for a `w` x `h` body anchored at `pos` that stands on ground only: what a
 *  generator that must foresee the flat refusal asks. */
export function flatSweepOffenders(state: GridState, pos: MacroCoord, w: number, h: number, base: number): MacroCoord[] {
  return unlevelCells(state, { x: pos.x, y: pos.y, w, h }, base, false);
}

/** The refusal of an item that may stand on one surface alone and finds another under it. */
const ONE_SURFACE_ONLY: Record<StandingSurface, RuleMessageKey> = {
  ground: 'error.placement_not_flat',
  water: 'error.needs_water',
  table: 'error.needs_table',
};

/**
 * The `surfaces` test on terrain: the terrain cells the footprint `body` of `item` rests on that keep it
 * from standing wholly on one terrain surface it allows, none when it does. Cells of a surface it
 * may not stand on come first, every cell for an item that stands on tables alone; a footprint across
 * two surfaces it allows names the cells of the one fewer of them lie on. Off-map cells report nothing.
 */
function surfaceOffenders(state: GridState, item: CatalogItem, body: Rect): MacroCoord[] {
  const allowed = terrainSurfacesOf(item);
  const bySurface = new Map<StandingSurface, MacroCoord[]>();
  for (const c of terrainCellsUnder(body)) {
    const cell = getCell(state.cells, c.x, c.y);
    if (!cell) continue;
    const surface = standingSurfaceOf(cell.terrain);
    const list = bySurface.get(surface);
    if (list) list.push(c); else bySurface.set(surface, [c]);
  }
  const refused = [...bySurface].filter(([surface]) => !allowed.includes(surface)).flatMap(([, cells]) => cells);
  if (refused.length > 0 || bySurface.size < 2) return refused;
  return [...bySurface.values()].reduce((fewest, cells) => (cells.length < fewest.length ? cells : fewest));
}

let widest: { items: readonly CatalogItem[]; radius: number } | undefined;

/** The largest `exclusionRadius` the catalog holds: how far a neighbour's own spacing reaches. */
export function widestExclusion(): number {
  const items = getAllItems();
  if (widest?.items !== items) {
    let radius = 0;
    for (const i of items) radius = Math.max(radius, findTrait(i, 'exclusionRadius')?.radius ?? 0);
    widest = { items, radius };
  }
  return widest.radius;
}

/**
 * The `exclusionRadius` test: the standing objects (other than `selfId`) that also carry the trait
 * and stand nearer `rect` than the larger radius of the pair, their footprints, and the first pair's
 * message and spacing; null when `item` carries no radius or nothing is too close. A generator that
 * must foresee the refusal asks this.
 */
export function spacingClash(
  state: GridState, item: CatalogItem, rect: Rect, selfId?: string,
): { offenders: MacroCoord[]; message: RuleMessageKey; n: number } | null {
  const own = findTrait(item, 'exclusionRadius');
  if (!own) return null;
  const reach = Math.max(own.radius, widestExclusion());
  const near = entriesNear(getObjectIndex(state), { x: rect.x - reach, y: rect.y - reach, w: rect.w + 2 * reach, h: rect.h + 2 * reach });
  const offenders: MacroCoord[] = [];
  let first: { message: RuleMessageKey; n: number } | null = null;
  for (const e of near) {
    if (!e.item || e.obj.id === selfId) continue;
    const theirs = findTrait(e.item, 'exclusionRadius');
    const need = Math.max(own.radius, theirs?.radius ?? 0);
    if (!theirs || rectGap(rect, e.rect) >= need) continue;
    offenders.push(...footprintCells(e.rect.x, e.rect.y, e.rect.w, e.rect.h));
    first ??= { message: spacingMessage(item, e.item), n: need };
  }
  return first && { offenders, ...first };
}

/** The refusal two spaced items too close give: two homes, a home and a tree, a facility and a home
 *  or facility, a facility and a tree, or two of one kind. */
function spacingMessage(a: CatalogItem, b: CatalogItem): RuleMessageKey {
  const roles = new Set([itemRole(a), itemRole(b)]);
  if (roles.has('amenity')) return roles.has('canopy') ? 'error.building_tree_too_close' : 'error.building_too_close';
  if (roles.size === 1 && roles.has('home')) return 'error.house_too_close';
  if (roles.has('home') && roles.has('canopy')) return 'error.house_tree_too_close';
  return 'error.too_close_same_kind';
}

/** A marker trait read elsewhere, with no placement constraint of its own. */
const passive = (): ValidationError[] => [];

/** A trait's registration: what it means, stated for any reader in plain English with its numbers
 *  read from the profile and its fields by name, and how a placement carrying it is judged. Every
 *  reader of the trait derives from `description`, so it changes with the trait. */
interface TraitEntry<K extends PlacementTrait['type']> {
  description: string;
  validate: TraitValidator<K>;
}

const SAND = zoneName(SAND_ZONE);

const TRAIT_VALIDATORS: { [K in PlacementTrait['type']]: TraitEntry<K> } = {
  flat: {
    description: 'Every terrain cell its footprint rests on (on whole cells, the footprint and one more cell to its right and below) stands at one elevation, with no water unless its `surfaces` include water. An item standing on a table stands on its top and asks nothing of the terrain.',
    validate(_trait, { item, cmd, state, footprint, pos, fail }) {
      if (footprint.length === 0 || tableUnder(state, cmd.object, item)) return [];
      // Use the rotated footprint so the flat check covers the cells the object
      // actually occupies (matching V-ZONE-01 / V-PLACE-OVERLAP). A raw item.width/
      // height read tests a transposed region for a rotated non-square item, letting
      // part of the real footprint sit off a flat surface.
      const body = { ...pos, ...getPlacedObjectSize(cmd.object) };
      const first = terrainCellsUnder(body)[0]!;
      const baseElev = surfaceElevation(getCell(state.cells, first.x, first.y)?.terrain);
      // The offenders may sit outside the footprint: the sweep reaches one cell past it.
      const offenders = unlevelCells(state, body, baseElev, standsOn(item, 'water'));
      if (offenders.length > 0) return [fail('error.placement_not_flat', evidenceOn(TERRAIN_GRID, offenders))];
      return [];
    },
  },

  // The resolve step has snapped a bridge or ramp that can stand; one that still does not stands
  // where nothing resolves it.
  waterSpan: {
    description: 'A bridge: it needs two flat ends of equal height with a gap of `min` to `max` cells (water, void or lower ground) between them. Its position, rotation, span and elevation snap to the site, found from the gap cell the placement names.',
    validate(trait, { item, cmd, state, pos, fail }) {
      if (bridgeSpanHolds(state, cmd.object, item.width, trait.min, trait.max)) return [];
      return [fail('error.bridge_invalid', evidenceOn(PLACEMENT_GRID, [pos]))];
    },
  },

  heightDrop: {
    description: `A ramp: it needs an adjacent cliff exactly \`layers\` layers high, and snaps onto it. Its footprint covers ${RAMP_UPPER_RUN} cell of the upper tier; the rest of its length lies on the lower tier.`,
    validate(trait, { item, cmd, state, pos, fail }) {
      if (rampSpanHolds(state, cmd.object, item.width, item.height, trait.layers)) return [];
      return [fail('error.ramp_wrong_height', evidenceOn(PLACEMENT_GRID, [pos]), { messageParams: { n: trait.layers } })];
    },
  },

  surfaceCoating: {
    description: 'A coating laid over the ground: pavement on layer 0, the default, or a transparent surface print on a layer above it. Coatings on different layers coexist, and each cell holds one per layer. Its footprint needs terrain that is not water.',
    validate(_trait, { state, footprint, fail }) {
      const offenders = footprint.filter((coord) => {
        const cell = getCell(state.cells, coord.x, coord.y);
        return !cell || realSurface(cell.terrain)?.type === TerrainType.Water;
      });
      if (offenders.length > 0) return [fail('error.road_needs_terrain', evidenceOn(TERRAIN_GRID, offenders))];
      return [];
    },
  },

  // Support markers consumed by overlap and finished-stroke validation.
  coatingSupport: {
    description: 'A structure that may stand on coatings and keeps them; a coating may also be laid beneath it where it stands.',
    validate: passive,
  },
  plantable: {
    description: 'A coating that an item with growsOnPlantable may stand on.',
    validate: passive,
  },
  growsOnPlantable: {
    description: 'A plant that may stand on a plantable coating and keeps it.',
    validate: passive,
  },

  // Evidence = the footprints of the objects too close.
  exclusionRadius: {
    description: 'Keeps `radius` open cells between its footprint and that of every other item carrying the trait, diagonals included; of two such items the larger radius applies.',
    validate(_trait, { item, cmd, state, fail }) {
      const clash = spacingClash(state, item, objectRect(cmd.object, item), cmd.object.id);
      if (!clash) return [];
      return [fail(clash.message, evidenceOn(PLACEMENT_GRID, clash.offenders), { messageParams: { n: clash.n } })];
    },
  },

  terrainBase: {
    description: `Its footprint counts as part of the ${BASE_SUPPORT.window}x${BASE_SUPPORT.window} base a mountain needs (V-MTN-03), at the layer it stands at; it asks nothing of its own placement.`,
    validate: passive,
  },
  groundZones: {
    description: `The ground its footprint may stand on, which V-ZONE-01 judges: wholly on ${BUILDABLE_ZONES} (\`onGrass\`), wholly on ${SAND} (\`onSand\`), or across the two (\`acrossBoundary\`). An item without the trait stands wholly on ${BUILDABLE_ZONES}.`,
    validate: passive,
  },
  // Read by `state/object-geometry:hasHalfStep`; an item without it is what the fractional-position
  // guard in the rule refuses.
  halfStep: {
    description: 'May anchor on half cells on both axes, so a footprint with a half-cell side, or a deck aligning with the terrain, sits flush against whole-cell neighbours; an item without the trait anchors on whole cells.',
    validate: passive,
  },
  surfaces: {
    description: 'The surfaces it may stand on, `on`: `ground` (bare ground or a mountain top), `water` (where it stands at the water\'s own layer) or `table` (the top of an item carrying `tableTop`). Every terrain cell its footprint rests on is of one surface it allows, never part on one and part on another; on a table its footprint lies wholly within the table\'s, never partly. An item without the trait stands on ground only.',
    validate(_trait, { item, cmd, state, footprint, pos, fail }) {
      const terrain = terrainSurfacesOf(item);
      if (ridesTables(item)) {
        const standing = tableStanding(state, cmd.object, item);
        if (standing === 'on') return [];
        if (standing === 'across') {
          return [fail(terrain.length === 0 ? ONE_SURFACE_ONLY.table : 'error.across_table', evidenceOn(PLACEMENT_GRID, footprint))];
        }
      }
      const offenders = surfaceOffenders(state, item, { ...pos, ...getPlacedObjectSize(cmd.object, item) });
      if (offenders.length === 0) return [];
      const message = terrain.length === 0 ? ONE_SURFACE_ONLY.table
        : terrain.length === 1 ? ONE_SURFACE_ONLY[terrain[0]!] : 'error.across_surfaces';
      return [fail(message, evidenceOn(TERRAIN_GRID, offenders))];
    },
  },
  // Read by `state/table-top.ts`, which finds what stands on a table from footprints alone.
  tableTop: {
    description: 'A table: an item whose `surfaces` include `table` stands on its top, `height` cells above the ground the table stands on, wherever its footprint lies wholly within the table\'s. It shares cells with that table alone, never with another item on it, and moves, turns, flips, copies and deletes with the table.',
    validate: passive,
  },
  // Read by V-PLACE-OVERLAP, the object index's pick order and the 2D object layer.
  rug: {
    description: 'A rug: it lies flat on the ground and adds no height. Any solid but another rug or a landmark may share its cells, standing on the ground under it as if the rug were not there, and a rug may be laid under such solids; it draws and is picked beneath them. Moving or deleting a rug leaves what stands on it, and moving or deleting what stands on it leaves the rug.',
    validate: passive,
  },
  // Read by `state/fence-joins.ts`, which the 3D view's fence shapes follow.
  joinsSameItem: {
    description: 'Joins fences of the same item on its eight neighbouring cells on the same layer, drawn as one continuous fence in 3D; never stored. With `sidesOnly` it joins only the four cells along its sides, never a diagonal one.',
    validate: passive,
  },
  // Read by `state/fence-joins.ts`, beside `joinsSameItem`.
  joinsAtEnds: {
    description: 'A fixed piece of the run of `item`\'s fences, such as a gate set in a wall. It is a member of that fence\'s join family and joins at the two ends of its length alone: a member in line just past an end, on the same layer, joins it there, and in 3D both run on to meet. Never stored.',
    validate: passive,
  },
  // Read by the planet session (editor/operations/planet-session).
  footprintTurn: {
    description: 'Turns as a whole footprint about its centre, width and height swapping, while the map it stands on is being shaped as a planet.',
    validate: passive,
  },
};

/** What each placement trait means, in its own words, in the order the traits are registered. */
export const TRAIT_DESCRIPTIONS: ReadonlyMap<PlacementTrait['type'], string> = new Map(
  (Object.keys(TRAIT_VALIDATORS) as PlacementTrait['type'][]).map((type) => [type, TRAIT_VALIDATORS[type].description]),
);

/**
 * The half-cell grid is a trait-granted exception (halfStep): a fractional
 * position on any other item is refused before any trait runs, since an item without the trait
 * never reaches a 'halfStep' validator of its own to catch this itself. The exception is half cells
 * and nothing finer: an anchor off both grids would otherwise reach detection, which reads it as
 * the nearest half and would place somewhere the caller never asked for.
 */
function anchorOnItemGrid(item: CatalogItem, pos: MacroCoord): boolean {
  return onItemGrid(item, pos.x) && onItemGrid(item, pos.y);
}

export const traitPlacementRule = definePreRule({
  id: 'V-PLACE-TRAIT',
  description: 'A placed object must satisfy each placement trait its item carries.',
  appliesTo: [CommandType.PlaceObject],

  resolve(cmd, state) {
    const item = getCatalogItem(cmd.object.catalogId);
    if (!item || !anchorOnItemGrid(item, cmd.object.position)) return cmd;
    let object = cmd.object;
    for (const trait of item.traits) {
      if (!isSelfSnappingTrait(trait.type)) continue;
      const resolver = TRAIT_RESOLVERS[trait.type] as TraitResolver<PlacementTrait['type']>;
      const snap = resolver(trait, item, object, state);
      if (snap) object = { ...object, ...snap };
    }
    return object === cmd.object ? cmd : { ...cmd, object };
  },

  validate(cmd, state, fail) {
    const item = getCatalogItem(cmd.object.catalogId);
    if (!item) return [];

    const pos = cmd.object.position;
    if (!anchorOnItemGrid(item, pos)) return [fail('error.placement_off_grid', evidenceOn(PLACEMENT_GRID, [pos]))];
    const { w, h } = getPlacedObjectSize(cmd.object, item);
    const check: TraitCheck = { item, cmd, state, footprint: footprintCells(pos.x, pos.y, w, h), pos, fail };
    const errors: ValidationError[] = [];
    for (const trait of item.traits) {
      const validate = TRAIT_VALIDATORS[trait.type].validate as (t: PlacementTrait, at: TraitCheck) => ValidationError[];
      errors.push(...validate(trait, check));
    }
    return errors;
  },
});
