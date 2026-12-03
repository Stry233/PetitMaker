/**
 * What stands on a table's top, read from footprints and never stored: an item that may stand on a
 * table (`core/model/traits.ts:ridesTables`) stands on the table whose footprint wholly holds its own.
 * No file records the link, so a save, a share, a copy and a blueprint carry a rider as a plain
 * object and find it on its table again wherever the two land together.
 */
import type { GridState, PlacedObject } from '../core/model/types';
import type { Rect } from '../core/grid/rect';
import { rectsOverlap } from '../core/grid/rect';
import { isTable, ridesTables, tableTopHeight } from '../core/model/traits';
import { getCatalogItem } from './catalog';
import { objectRect } from './object-geometry';
import { entriesCovering, getObjectIndex, type ObjectIndexEntry } from './object-index';

/** Whether `inner` lies wholly within `outer`. */
export const rectWithin = (inner: Rect, outer: Rect): boolean =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

/** A placed object, or as much of one as its footprint depends on. */
type Footed = Pick<PlacedObject, 'id' | 'catalogId' | 'position' | 'rotation'> & Partial<PlacedObject>;

/** The standing table whose footprint wholly holds `obj`'s, when `obj`'s item may stand on a table;
 *  null otherwise, and for an object standing on the ground. */
export function tableUnder(state: GridState, obj: Footed, item = getCatalogItem(obj.catalogId)): ObjectIndexEntry | null {
  if (!ridesTables(item)) return null;
  const rect = objectRect(obj, item);
  for (const e of entriesCovering(getObjectIndex(state), rect)) {
    if (e.obj.id !== obj.id && isTable(e.item) && rectWithin(rect, e.rect)) return e;
  }
  return null;
}

/** Where `obj`'s footprint meets the standing tables: wholly on one (`on`), partly over one without
 *  lying wholly on any (`across`, which no item stands as), or clear of every table (`off`). */
export function tableStanding(state: GridState, obj: Footed, item = getCatalogItem(obj.catalogId)): 'on' | 'across' | 'off' {
  const rect = objectRect(obj, item);
  let touches = false;
  for (const e of entriesCovering(getObjectIndex(state), rect)) {
    if (e.obj.id === obj.id || !isTable(e.item) || !rectsOverlap(rect, e.rect)) continue;
    if (rectWithin(rect, e.rect)) return 'on';
    touches = true;
  }
  return touches ? 'across' : 'off';
}

/** The objects standing on the top of `table`, in the map's order; none for an object that is no table. */
export function ridersOn(state: GridState, table: PlacedObject): PlacedObject[] {
  const item = getCatalogItem(table.catalogId);
  if (!isTable(item)) return [];
  const rect = objectRect(table, item);
  return entriesCovering(getObjectIndex(state), rect)
    .filter((e) => e.obj.id !== table.id && ridesTables(e.item) && rectWithin(e.rect, rect))
    .map((e) => e.obj);
}

/** Whether `obj` is a table something stands on. */
export const holdsRiders = (state: GridState, obj: PlacedObject): boolean => ridersOn(state, obj).length > 0;

/** How far above the ground under it `obj` stands, in cells: the top of the table it stands on, 0
 *  for an object standing on the ground. */
export function tableTopLift(state: GridState, obj: Footed, item = getCatalogItem(obj.catalogId)): number {
  const table = tableUnder(state, obj, item);
  return table ? tableTopHeight(table.item) ?? 0 : 0;
}

/** The ids among `objects` that would stand on a table among them: what a set of objects about to land
 *  together (a copy, a blueprint) places after the tables it stands on. */
export function ridersAmong(objects: readonly PlacedObject[]): Set<string> {
  const tables = objects.flatMap((o) => {
    const item = getCatalogItem(o.catalogId);
    return isTable(item) ? [{ id: o.id, rect: objectRect(o, item) }] : [];
  });
  const riders = new Set<string>();
  if (tables.length === 0) return riders;
  for (const o of objects) {
    const item = getCatalogItem(o.catalogId);
    if (!ridesTables(item)) continue;
    const rect = objectRect(o, item);
    if (tables.some((t) => t.id !== o.id && rectWithin(rect, t.rect))) riders.add(o.id);
  }
  return riders;
}

/**
 * `members` with everything standing on a table among them, as one body that moves, turns, flips,
 * copies and deletes together: the members that stand on no table among them first, in their order,
 * then the riders, so a body laid in this order finds each table standing before what stands on it.
 */
export function withRiders(state: GridState, members: readonly PlacedObject[]): PlacedObject[] {
  const riders = new Map<string, PlacedObject>();
  for (const m of members) for (const r of ridersOn(state, m)) riders.set(r.id, r);
  if (riders.size === 0) return [...members];
  return [...members.filter((m) => !riders.has(m.id)), ...riders.values()];
}
