/**
 * Pure decision for the grey hover-preview box, in the modes where a click selects (Hand, or
 * ObjectPlacer with nothing armed to place — the same predicate as the pointer machine's
 * block-selection path): over an object, the footprint a click selects; over open ground, the
 * placement cell under the pointer, which a click picks as the paste's top-left (EDIT-54); over
 * mountain or water, a 1×1 box that slides under the pointer in half-cell steps, a click selecting
 * the terrain cell holding its centre (the selection ring then marks that whole cell). The overlay draws the returned rect; null means
 * no preview (wrong mode, off the map, or region selection active). A selected target
 * previews too, so the pointer always shows what it is over.
 * The target is `press/pointer-target.ts:pointerTarget`'s, the answer the press reads too.
 */
import type { GridState, MacroCoord } from '../../core/model/types';
import { getPlacedObjectSize } from '../../state/objects/object-geometry';
import { GRIDS, PLACEMENT_GRID } from '../../core/game/profile';
import type { GridId } from '../../core/grid/grids';
import type { PointerTarget } from './press/pointer-target';
import type { Rect } from '../../core/grid/rect';
import { groupUnder, type GroupProbe } from '../../state/selection/placed-groups';
import type { HoverBody } from '../../tools/pointer/runtime';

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
