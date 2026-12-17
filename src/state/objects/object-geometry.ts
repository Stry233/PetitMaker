import type { CatalogItem, CategoryId, GridState, MacroCoord, PlacedObject, Rotation } from '../../core/model/types';
import { getCell } from '../../core/model/grid-model';
import { cellKey, onHalfGrid, snapHalf, type Rect } from '../../core/grid/rect';
import { terrainCellAt } from '../../core/grid/grid-convert';
import { terrainCellsUnder, getFootprint, getRotatedSize, isQuarterTurn } from '../../core/grid/footprint';
import { standingSurfaceOf, surfaceElevation } from '../../core/domain/terrain/terrain-surface';
import { rampHighElevation, rampOrientation } from '../../core/domain/terrain/ramp-span';
import { findTrait, hasTrait, isSelfSnappingTrait, joinsSameItem, standsOn } from '../../core/model/catalog/traits';
import { CLEARANCE, DOOR } from '../../core/game/profile';
import { getCatalogItem, itemRole } from '../catalog/catalog';

/** A home large enough to have a door (smaller ones are street furniture). */
export const hasGate = (item: { category: CategoryId; width: number; height: number }): boolean =>
  itemRole(item) === 'home' && item.width * item.height >= CLEARANCE.gateMinArea;

/** A house's door: the cell at the centre of the footprint side that is its bottom at rotation 0,
 *  turned with the house (90 faces -x, 180 faces -y, 270 faces +x, as the sprite and mesh turn), and
 *  the unit step it faces. `r` is the turned footprint. */
export function doorOf(r: Rect, rotation: Rotation = 0): { gate: MacroCoord; facing: MacroCoord } {
  const x0 = Math.floor(r.x), y0 = Math.floor(r.y);
  const x1 = Math.ceil(r.x + r.w) - 1, y1 = Math.ceil(r.y + r.h) - 1;
  const midX = Math.floor(r.x + r.w / 2), midY = Math.floor(r.y + r.h / 2);
  if (rotation === 90) return { gate: { x: x0, y: midY }, facing: { x: -1, y: 0 } };
  if (rotation === 180) return { gate: { x: midX, y: y0 }, facing: { x: 0, y: -1 } };
  if (rotation === 270) return { gate: { x: x1, y: midY }, facing: { x: 1, y: 0 } };
  return { gate: { x: midX, y: y1 }, facing: { x: 0, y: 1 } };
}

/** The cells in front of a house's door side that lie on the house's centre line: the one before the
 *  door on an odd side, that and its neighbour before the other middle cell on an even side, where the
 *  centre line is a cell boundary. A path covering them all meets the house on its centre. `r` is the
 *  turned footprint. */
export function doorwayCells(r: Rect, rotation: Rotation = 0): MacroCoord[] {
  const { gate, facing } = doorOf(r, rotation);
  const front = { x: gate.x + facing.x, y: gate.y + facing.y };
  const side = Math.ceil(facing.x !== 0 ? r.h : r.w);
  if (side % 2 !== 0) return [front];
  return facing.x !== 0 ? [{ x: front.x, y: front.y - 1 }, front] : [{ x: front.x - 1, y: front.y }, front];
}

/** The ground in front of a house's door side on the object grid: the whole footprint side that
 *  carries the door, and `depth` out from it. */
export function doorGroundRect(r: Rect, rotation: Rotation, depth: number): Rect {
  const { facing } = doorOf(r, rotation);
  if (facing.x !== 0) return { x: facing.x > 0 ? r.x + r.w : r.x - depth, y: r.y, w: depth, h: r.h };
  return { x: r.x, y: facing.y > 0 ? r.y + r.h : r.y - depth, w: r.w, h: depth };
}

/** The terrain cells in front of a house's door side that V-PLACE-DOOR reads, to the deeper of its two
 *  depths; empty for an object without a door. A terrain planner keeps them as they are. */
export function doorstepTerrain(obj: PlacedObject, item = getCatalogItem(obj.catalogId)): MacroCoord[] {
  if (!item || !hasGate(item)) return [];
  return terrainCellsUnder(doorGroundRect(objectRect(obj, item), obj.rotation, Math.max(DOOR.dropDepth, DOOR.riseDepth)));
}

/** Whether an item may anchor on the half-cell grid in both axes, the exception to whole-cell
 *  placement (see the `halfStep` trait). */
export function hasHalfStep(item: CatalogItem): boolean {
  return hasTrait(item, 'halfStep');
}

/** Whether coordinate `v` lies on `item`'s own anchor grid: the half grid for a halfStep item,
 *  whole cells for everything else. */
export function onItemGrid(item: CatalogItem, v: number): boolean {
  return hasHalfStep(item) ? onHalfGrid(v) : Number.isInteger(v);
}

/** Crossings follow their rotation even when the reserved footprint is square. */
export function crossingRunsAlongX(obj: PlacedObject): boolean {
  const item = getCatalogItem(obj.catalogId);
  const quarterTurn = isQuarterTurn(obj.rotation);
  return !!item && hasTrait(item, 'heightDrop') ? quarterTurn : !quarterTurn;
}

/**
 * Whether the item's own trait decides where it lands (`core/model/catalog/traits.ts:SELF_SNAPPING_TRAITS`):
 * the bridge (waterSpan) and the ramp (heightDrop) detect a gap/cliff near the position they are
 * handed and snap position, rotation and elevation onto it as the command resolves
 * (`RuleDispatcher.resolve`).
 *
 * So for these the `position` on an incoming command is a probe anchor — "look for a span
 * from here" — while the `position` an already-placed one carries is the snapped footprint's
 * top-left, and the two are a whole span apart wherever the trait subtracts one (a ramp facing
 * −x/−y: `px = highX − spanLen`). Anything that hands the trait an existing object's position as
 * if it were an anchor is off by that much.
 */
export function snapsOwnPlacement(item: CatalogItem | undefined | null): boolean {
  return !!item && item.traits.some((t) => isSelfSnappingTrait(t.type));
}

/** Whether `item` is placed one at a time (EDIT-69): an item the map may hold only so many of, one
 *  that aims at a gap or cliff, or one that stands on half cells and joins no fence. Paint and
 *  several picked cards never take it. */
export function placesOneAtATime(item: CatalogItem | undefined | null): boolean {
  return !item || item.placementMode !== 'point' || item.maxCount !== undefined || snapsOwnPlacement(item)
    || (hasHalfStep(item) && !paintsJoined(item));
}

/** Whether Paint lays `item` as one joined run (EDIT-69): a fence that joins its neighbours
 *  (`joinsSameItem`), laid one per cell along the shape's trace with no spacing. */
export const paintsJoined = (item: CatalogItem | undefined | null): boolean => joinsSameItem(item);

/** Whether `item` is armed alone (EDIT-70): one placed one at a time, or a joining fence, since
 *  fences of different items never join. */
export const armsAlone = (item: CatalogItem | undefined | null): boolean => placesOneAtATime(item) || paintsJoined(item);

/**
 * The standable surface an object anchored at (x, y), whole or half, stands on: that of the terrain
 * cell holding the anchor, 0 where it is off the map.
 *
 * The anchor is the footprint's top-left corner and the terrain grid lies half a cell off the object
 * grid, so that cell is the first the footprint rests on, the one `flat` levels the rest to. A half
 * anchor lies on the corner of four terrain cells, and the three above and left of it are outside the
 * footprint: ground there, a cliff beside the item included, never lifts it.
 */
export function surfaceElevationAt(state: GridState, x: number, y: number): number {
  const c = terrainCellAt(x, y);
  return surfaceElevation(getCell(state.cells, c.x, c.y)?.terrain);
}

/**
 * The elevation an object is at.
 *
 * `PlacedObject.elevation` is a placement-time cache, stale wherever the ground has moved since. An
 * object that sits on the surface, a landmark included, takes the surface's height; the share codec
 * derives it the same way and does not transmit the field. A spanning object (a bridge, a ramp)
 * keeps what it stored: the high end it reaches, which no cell beneath it holds.
 */
export function objectElevation(state: GridState, obj: PlacedObject): number {
  const item = getCatalogItem(obj.catalogId);
  if (!item || snapsOwnPlacement(item)) return obj.elevation;
  return surfaceElevationAt(state, obj.position.x, obj.position.y);
}

/**
 * Whether `obj` stands on water: its item may (`surfaces`) and every terrain cell its footprint rests
 * on that the map holds is water. Its elevation is then the water's layer, and it is drawn on the
 * water's surface, as water itself is.
 */
export function standsOnWater(state: GridState, obj: SizedObject & Pick<PlacedObject, 'position'>, item = getCatalogItem(obj.catalogId)): boolean {
  if (!standsOn(item, 'water')) return false;
  let any = false;
  for (const c of terrainCellsUnder(objectRect(obj, item))) {
    const cell = getCell(state.cells, c.x, c.y);
    if (!cell) continue;
    if (standingSurfaceOf(cell.terrain) !== 'water') return false;
    any = true;
  }
  return any;
}

/**
 * The elevation `obj` takes laid exactly as it is, footprint and turn unchanged, on the ground now
 * under it: a ramp the high end of the cliff its footprint lies against, anything else the surface
 * under its position (a bridge's position rests on its near bank). A rigid move hands the rules
 * this, so a ramp that still fits where it is carried is judged where it lies, never detected
 * again from its corner as if that were an anchor (`snapsOwnPlacement`).
 */
export function laidElevation(state: GridState, obj: PlacedObject): number {
  const item = getCatalogItem(obj.catalogId);
  if (item && findTrait(item, 'heightDrop')) return rampHighElevation(state, obj, item.width, item.height);
  return surfaceElevationAt(state, obj.position.x, obj.position.y);
}

/** Where a click/drop anchor snaps to: the half-cell grid for a halfStep item, the whole-cell
 *  grid otherwise. */
function snapAnchor(item: CatalogItem, x: number, y: number): MacroCoord {
  return hasHalfStep(item)
    ? { x: snapHalf(x), y: snapHalf(y) }
    : { x: Math.round(x), y: Math.round(y) };
}

/**
 * The anchor seam: where the pointer puts `item`'s anchor, given the pointer already read at
 * both grid resolutions — `whole` (the tool's placement cell, always a floored int) and `half`
 * (`core/grid/pointer.ts:halfPoint` of the map point, undefined without one). Picks the item's own
 * granularity (half for a halfStep item, whole otherwise), adds `offset` in that same unit, and
 * snaps once through `snapAnchor`. A fresh placement's `offset` is `placementGrab`; a drag captures its
 * grab offset through this same function (`view/interaction/pointer/object-drag.ts`), so the
 * press, the live ghost and the drop resolve one anchor for one pointer read.
 *
 * It takes resolved readings, not a `ViewProjection`, so `tools/` and `view/interaction/` share it.
 */
export function resolveAnchor(
  item: CatalogItem, whole: MacroCoord, half: MacroCoord | undefined, offset: MacroCoord = { x: 0, y: 0 },
): MacroCoord {
  const raw = hasHalfStep(item) ? (half ?? whole) : whole;
  return snapAnchor(item, raw.x + offset.x, raw.y + offset.y);
}

/**
 * The offset from the pointer to a fresh placement's anchor that holds `item`, laid at `rotation`,
 * by its footprint's centre: the centre cell for a whole-cell item (left of and above the middle on
 * an even side), the centre point for a halfStep one. {0,0} for a bridge or ramp, which probes the gap
 * or cliff under the pointer. `resolveAnchor`'s `offset`, so the ghost, the badge and the press agree.
 */
export function placementGrab(item: CatalogItem, rotation: Rotation): MacroCoord {
  if (snapsOwnPlacement(item)) return { x: 0, y: 0 };
  const { w, h } = getRotatedSize(item, rotation);
  return hasHalfStep(item)
    ? { x: -w / 2, y: -h / 2 }
    : { x: Math.ceil((1 - w) / 2), y: Math.ceil((1 - h) / 2) };
}

/** The placement-grid cells `obj`'s drawn footprint names (`getFootprint` at its placed size). */
export function placedFootprint(obj: PlacedObject): MacroCoord[] {
  const { w, h } = getPlacedObjectSize(obj);
  return getFootprint(obj.position.x, obj.position.y, w, h);
}

/** Whether the object carries its own footprint (an off-catalog object such as a landmark). */
export function isSelfSized<T extends Pick<PlacedObject, 'width' | 'height'>>(obj: T): obj is T & { width: number; height: number } {
  return obj.width !== undefined && obj.height !== undefined;
}

/** A placed object, or as much of one as its drawn size depends on. */
type SizedObject = Partial<PlacedObject> & Pick<PlacedObject, 'catalogId' | 'rotation'>;

export function getPlacedObjectSize(obj: SizedObject, item = getCatalogItem(obj.catalogId)): { w: number; h: number } {
  // A self-sized object carries its own footprint, as in objectRect.
  if (isSelfSized(obj)) return { w: obj.width, h: obj.height };
  if (!item) return { w: 1, h: 1 };
  if (obj.spanLength) {
    const perpW = item.width;
    return (obj.rotation === 0 || obj.rotation === 180)
      ? { w: obj.spanLength, h: perpW }
      : { w: perpW, h: obj.spanLength };
  }
  return getRotatedSize(item, obj.rotation);
}

/** The object's footprint as a macro rect: position + size, where size is the
 *  object's own width/height (off-catalog or fractional objects such as a landmark) or
 *  the catalog/rotation-derived size. Used by the overlap rules so a fractional
 *  footprint and a normal integer one share one geometry path. */
export function objectRect(obj: SizedObject & Pick<PlacedObject, 'position'>, item?: CatalogItem): { x: number; y: number; w: number; h: number } {
  if (isSelfSized(obj)) {
    return { x: obj.position.x, y: obj.position.y, w: obj.width, h: obj.height };
  }
  const { w, h } = item ? getPlacedObjectSize(obj, item) : getPlacedObjectSize(obj);
  return { x: obj.position.x, y: obj.position.y, w, h };
}

/** Where `obj`, placed while its item's footprint was `was`, stands at the item's footprint now: a
 *  house keeps its door cell, a ramp the end against the cliff it climbs and its centre across, and
 *  anything else its centre, rounded onto the item's grid. */
export function resizedPosition(
  obj: SizedObject & Pick<PlacedObject, 'position'>, was: { width: number; height: number }, item = getCatalogItem(obj.catalogId),
): MacroCoord {
  if (!item || (item.width === was.width && item.height === was.height)) return obj.position;
  const earlier = { ...item, width: was.width, height: was.height };
  const before = objectRect(obj, earlier), now = objectRect(obj, item);
  if (hasGate(item) && hasGate(earlier)) {
    const from = doorOf(before, obj.rotation).gate, to = doorOf(now, obj.rotation).gate;
    return { x: obj.position.x + from.x - to.x, y: obj.position.y + from.y - to.y };
  }
  const snap = (v: number): number => (hasHalfStep(item) ? snapHalf(v) : Math.round(v)) + 0;
  const centred = { x: snap(before.x + (before.w - now.w) / 2), y: snap(before.y + (before.h - now.h) / 2) };
  if (!hasTrait(item, 'heightDrop')) return centred;
  const { spanAxis, highAtStart } = rampOrientation(obj.rotation);
  const len = spanAxis === 'x' ? 'w' : 'h';
  return { ...centred, [spanAxis]: highAtStart ? before[spanAxis] : snap(before[spanAxis] + before[len] - now[len]) };
}

/** Precompute the set of object-covered terrain cells ("x,y" keys) in one pass —
 *  generators / region-brush use `occ.has("x,y")` to skip ground covered by any
 *  object's footprint, landmarks included. Hoists the
 *  O(objects) scan out of per-cell loops where objects don't change during the pass. */
export function buildObjectOccupancy(state: GridState): Set<string> {
  const occ = new Set<string>();
  for (const [, obj] of state.objects) {
    for (const c of terrainCellsUnder(objectRect(obj))) occ.add(cellKey(c.x, c.y));
  }
  return occ;
}

/** `buildObjectOccupancy` as a mask over the template's cells, indexed y*width+x: 1 where an
 *  object's footprint covers the cell. A footprint search may omit one object; cells off the map
 *  are dropped. */
export function objectOccupancyMask(state: GridState, omit?: PlacedObject): Uint8Array {
  const { width: W, height: H } = state.template;
  const occ = new Uint8Array(W * H);
  for (const [, obj] of state.objects) {
    if (obj === omit) continue;
    for (const c of terrainCellsUnder(objectRect(obj))) {
      if (c.x >= 0 && c.y >= 0 && c.x < W && c.y < H) occ[c.y * W + c.x] = 1;
    }
  }
  return occ;
}

// "Which object is at this cell?" lives in state/objects/object-index (`objectAt`): the same question the
// index exists to answer without a scan, and this module is below it (the index builds on
// objectRect).
