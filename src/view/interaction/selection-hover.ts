/**
 * Pure decision for the grey hover-preview box, in the modes where a click selects (Hand, or
 * ObjectPlacer with nothing armed to place — the same predicate as the pointer machine's
 * block-selection path): over an object, the footprint a click selects; over open ground, the
 * placement cell under the pointer, which a click picks as the paste's top-left (EDIT-54); over
 * mountain or water, a 1×1 box that slides under the pointer in half-cell steps, a click selecting
 * the terrain cell holding its centre (the selection ring then marks that whole cell). The overlay draws the returned rect; null means
 * no preview (wrong mode, off the map, or region selection active). A selected target
 * previews too, so the pointer always shows what it is over.
 *
 * Also home to `pointerTarget` (what a press lands on: the one answer the hover preview, the press,
 * the right-tap and the cursor share) and `isDraggableObject` (whether that object can be picked up).
 */
import type { GridState, MacroCoord, PlacedObject } from '../../core/model/types';
import { getCatalogItem } from '../../state/catalog';
import { isRug } from '../../core/model/traits';
import { getPlacedObjectSize } from '../../state/object-geometry';
import { getObjectIndex, objectAtPoint } from '../../state/object-index';
import type { BlockRef } from '../../state/selection';
import { GRIDS, PLACEMENT_GRID, TERRAIN_GRID } from '../../core/game/profile';
import { gridCell, mapPoint, type GridCell, type GridId, type MapPoint } from '../../core/grid/grids';
import { anchorCell } from './press/press-plan';
import { cellAtPoint, halfPoint } from '../../core/grid/pointer';
import { getCell } from '../../core/model/grid-model';
import type { Rect } from '../../core/grid/rect';
import { groupUnder, type GroupProbe } from '../../state/placed-groups';
import type { HoverBody } from '../../tools/pointer/runtime';

/** What a press with nothing armed lands on at a map point. */
export interface PointerTarget {
  /** The object under the pointer: the view's mesh-precise pick when it landed on one (a tree's
   *  canopy picks the tree) other than a rug, else the object whose footprint holds the point, which
   *  answers a rug only where nothing stands on it there. */
  hit: PlacedObject | null;
  /** The half-cell lattice point nearest the pointer: the centre of the 1×1 box that slides under
   *  the pointer in half-cell steps over ground. */
  centre: MacroCoord;
  /** The terrain cell holding `centre`, the one the box overlaps most: what a press selects where it
   *  hits no object. Terrain selections name terrain cells, so this is read on the terrain grid. */
  terrain: GridCell<typeof TERRAIN_GRID>;
  /** The placement cell under the pointer when the press hits no object and `terrain` is open
   *  ground on the map, no mountain or water: a press there picks this cell instead of selecting
   *  terrain. Null elsewhere, and on a map that limits presses (`GridState.unsettled`). */
  pick: GridCell<typeof PLACEMENT_GRID> | null;
}

const onMap = (gs: GridState, c: MacroCoord): boolean => c.x >= 0 && c.y >= 0 && c.x < gs.template.width && c.y < gs.template.height;

/** The placement cell a press with nothing hit picks at `point`, or null where the terrain cell it
 *  would select is off the map or holds mountain or water. */
function pickAt(gs: GridState, point: MapPoint, terrain: MacroCoord): GridCell<typeof PLACEMENT_GRID> | null {
  if (gs.unsettled || !onMap(gs, terrain) || getCell(gs.cells, terrain.x, terrain.y)?.terrain) return null;
  return gridCell(PLACEMENT_GRID, anchorCell(cellAtPoint(point, PLACEMENT_GRID)));
}

/** What a press with nothing armed lands on at `point`; `shown` passes what stands on a shown floor
 *  (`state/selection.ts:shownOn`), so an object on a hidden one is never hit. */
export function pointerTarget(gs: GridState, point: MapPoint, meshHitId?: string, shown?: (ref: BlockRef) => boolean): PointerTarget {
  const admits = shown && ((obj: PlacedObject) => shown({ kind: 'object', id: obj.id }));
  const mesh = meshHitId && (!gs.unsettled || gs.unsettled.has(meshHitId)) ? gs.objects.get(meshHitId) : undefined;
  const meshHit = mesh && (!admits || admits(mesh)) ? mesh : undefined;
  // A ray reaching a rug passed beside what stands on it there, whose footprint may still hold the point.
  const hit = meshHit && !isRug(getCatalogItem(meshHit.catalogId))
    ? meshHit
    : objectAtPoint(getObjectIndex(gs), point, gs.unsettled, admits) ?? meshHit ?? null;
  const centre = halfPoint(point);
  const terrain = cellAtPoint(mapPoint(centre), TERRAIN_GRID);
  const pick = hit ? null : pickAt(gs, point, terrain);
  return { hit, centre, terrain, pick };
}

/** A placed blueprint as the hover reads it: its id and its frame. */
type HoveredGroup = { readonly id: string; readonly frame: Rect };

interface HoverBox {
  x: number;
  y: number;
  w: number;
  h: number;
  /** The grid the box's coordinates are on: an object's footprint and the sliding ground box are
   *  both drawn on the placement grid. */
  grid: GridId;
  /** The object or placed blueprint the box is the footprint of; null over ground. */
  body: HoverBody | null;
}

/** The box a press's target shows: the object's footprint, the cell it picks, else the 1×1 box
 *  centred on the half-cell point nearest the pointer, its corner on the half-cell lattice. Null
 *  when the terrain cell it selects is off the map. */
function targetBox(gs: GridState, target: PointerTarget): HoverBox | null {
  if (target.hit) {
    const size = getPlacedObjectSize(target.hit);
    return { x: target.hit.position.x, y: target.hit.position.y, w: size.w, h: size.h, grid: PLACEMENT_GRID, body: { kind: 'object', id: target.hit.id } };
  }
  if (target.pick) return { x: target.pick.x, y: target.pick.y, w: 1, h: 1, grid: PLACEMENT_GRID, body: null };
  const { x, y } = target.terrain;
  if (gs.unsettled) return null;
  if (x < 0 || y < 0 || x >= gs.template.width || y >= gs.template.height) return null;
  const offset = GRIDS[PLACEMENT_GRID].offset;
  return { x: target.centre.x - 0.5 - offset.x, y: target.centre.y - 0.5 - offset.y, w: 1, h: 1, grid: PLACEMENT_GRID, body: null };
}

/** Where a press on `target` at object-grid cell `at` asks for a placed blueprint. */
export const groupProbeOf = (target: PointerTarget, at: MacroCoord): GroupProbe =>
  (target.hit ? { object: target.hit.id, at } : { cell: target.terrain, at });

/** The placed blueprint the pointer is over at object-grid cell `at`, which Blueprint mode selects
 *  whole: the group a press there selects, the same answer the press reads. Null outside Blueprint
 *  mode. */
export function hoveredGroup(store: Parameters<typeof groupUnder>[0], target: PointerTarget, at: MacroCoord): HoveredGroup | null {
  return groupUnder(store, groupProbeOf(target, at))?.group ?? null;
}

/** The frame of `hoveredGroup`. */
export function groupHoverFrame(store: Parameters<typeof groupUnder>[0], target: PointerTarget, at: MacroCoord): Rect | null {
  return hoveredGroup(store, target, at)?.frame ?? null;
}

/** `group`, the placement the pointer is over, takes the box over any one member with its frame. */
export function selectionHoverBox(
  gs: GridState,
  target: PointerTarget,
  selectMode: boolean,
  selectingRegion: boolean,
  group: HoveredGroup | null = null,
): HoverBox | null {
  if (!selectMode || selectingRegion) return null;
  if (!group) return targetBox(gs, target);
  const { x, y, w, h } = group.frame;
  return { x, y, w, h, grid: PLACEMENT_GRID, body: { kind: 'group', id: group.id } };
}

/**
 * Can this object be picked up and dropped on an arbitrary cell? Locked objects (landmarks) must
 * be refused here: a move is a self-overlap-excluded PlaceObject, which the locked-object rule does not gate,
 * so waiting for a rejection would silently relocate it.
 *
 * Bridges (waterSpan) and ramps (heightDrop) can move: their drop goes through the same
 * trait-validated plan as a fresh placement, which snaps the command onto the nearest legal span
 * at the drop point — a drop with no span to snap to is refused and the object stays put. What
 * they cannot do is rotate (the span decides the facing), which is the rotate path's own gate.
 *
 * One owner of the fact: the press that arms a drag and the cursor that promises one must agree.
 */
export function isDraggableObject(obj: PlacedObject): boolean {
  if (obj.locked) return false;
  return !!getCatalogItem(obj.catalogId);
}
