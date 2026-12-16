/**
 * How far above the ground under it an object stands, read from what lies under its footprint and
 * never stored: the top of the table it stands on (`table-top.ts`), else the top of a raised
 * coating's mound (`roadMaterial.mound`) under it. The 3D view stands an object's body there; the
 * 2D map draws no lift.
 */
import type { GridState } from '../../core/model/types';
import type { RoadMound } from '../../config/catalog/road-material';
import { cropLays, isCoatingItem } from '../../core/model/catalog/traits';
import { cellKey } from '../../core/grid/rect';
import { getCatalogItem } from '../catalog/catalog';
import { objectRect } from './object-geometry';
import { getObjectIndex } from './object-index';
import { tableTopLift } from './table-top';

type Footed = Parameters<typeof tableTopLift>[1];

/** The mound a surface item stands raised as; undefined for a flat or missing one. */
export const moundOf = (item: { roadMaterial?: { mound?: RoadMound } } | undefined | null): RoadMound | undefined =>
  item?.roadMaterial?.mound;

/**
 * The height of the highest mound under `obj`'s footprint, in cells; 0 over flat ground. A crop with
 * no surface under it yet (a placement ghost, a move preview) is read as standing on the surface it
 * lays, which lands with it.
 */
export function moundLift(state: GridState, obj: Footed, item = getCatalogItem(obj.catalogId)): number {
  if (!item || isCoatingItem(item)) return 0;
  const roads = getObjectIndex(state).roadByCell;
  const r = objectRect(obj, item);
  let lift = 0, covered = false;
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const coating = roads.get(cellKey(x, y));
      if (!coating) continue;
      covered = true;
      lift = Math.max(lift, moundOf(getCatalogItem(coating.catalogId))?.height ?? 0);
    }
  }
  if (covered) return lift;
  const lays = cropLays(item);
  return lays ? moundOf(getCatalogItem(lays))?.height ?? 0 : 0;
}

/** How far above the ground under it `obj` stands, in cells: a table's top, else a mound's. */
export function standingLift(state: GridState, obj: Footed, item = getCatalogItem(obj.catalogId)): number {
  return tableTopLift(state, obj, item) || moundLift(state, obj, item);
}
