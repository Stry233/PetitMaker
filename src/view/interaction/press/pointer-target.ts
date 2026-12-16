/*
 * What a press with nothing armed lands on at a map point: the object under the pointer, the terrain
 * cell there, or the placement cell open ground picks. The press, the hover preview, the right-tap
 * and the cursor share this one answer.
 */
import type { GridState, MacroCoord, PlacedObject } from '../../../core/model/types';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { isRug } from '../../../core/model/catalog/traits';
import { getObjectIndex, objectAtPoint } from '../../../state/objects/object-index';
import type { BlockRef } from '../../../state/selection/selection';
import { PLACEMENT_GRID, TERRAIN_GRID } from '../../../core/game/profile';
import { gridCell, mapPoint, type GridCell, type MapPoint } from '../../../core/grid/grids';
import { anchorCell } from './press-plan';
import { cellAtPoint, halfPoint } from '../../../core/grid/pointer';
import { getCell } from '../../../core/model/grid-model';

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
 *  (`state/selection/selection.ts:shownOn`), so an object on a hidden one is never hit. */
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
