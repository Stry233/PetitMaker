/**
 * What stands on a table's top, read from footprints and never stored: an item that may stand on a
 * table (`core/model/catalog/traits.ts:ridesTables`) stands on the table whose top wholly holds its footprint.
 * No file records the link, so a save, a share, a copy and a blueprint carry a rider as a plain
 * object and find it on its table again wherever the two land together.
 */
import { turnRotation, type CatalogItem, type GridState, type MacroCoord, type PlacedObject, type Rotation } from '../../core/model/types';
import { rectsOverlap, rectWithin, snapHalf, type Rect } from '../../core/grid/rect';
import { isTable, ridesTables, tableTopHeight, tableTopPart } from '../../core/model/catalog/traits';
import { getCatalogItem } from '../catalog/catalog';
import { hasHalfStep, objectRect } from './object-geometry';
import { entriesCovering, getObjectIndex, type ObjectIndexEntry } from './object-index';

/** A placed object, or as much of one as its footprint depends on. */
type Footed = Pick<PlacedObject, 'id' | 'catalogId' | 'position' | 'rotation'> & Partial<PlacedObject>;

/**
 * The top of a table standing as `table`, as a rectangle of the map: its whole footprint (`rect`), or
 * the part its item names (`tableTop.over`) turned as the table is turned, a clockwise quarter taking
 * the part at (x, y) of a W by H footprint to (H - y - h, x) of the H by W one.
 */
export function tableTopRect(table: Footed, item: CatalogItem | undefined = getCatalogItem(table.catalogId), rect: Rect = objectRect(table, item)): Rect {
  const part = tableTopPart(item);
  // A footprint an object carries itself is not its item's turned one, so no part of it can be named.
  if (!part || !item || table.width !== undefined) return rect;
  let { x, y, w, h } = part, width = item.width, height = item.height;
  for (let quarters = table.rotation / 90; quarters > 0; quarters--) [x, y, w, h, width, height] = [height - y - h, x, h, w, height, width];
  return { x: rect.x + x, y: rect.y + y, w, h };
}

/**
 * Where `rider`, standing on a table's top, stands once the table's footprint has gone from `before`
 * to `after` through `quarters` clockwise quarter turns: at the same place on the top, a quarter
 * taking (u, v) on a W by H footprint to (H - v, u), its facing turned with the table where its item turns.
 */
export function carriedOnTop(rider: Footed, before: Rect, after: Rect, quarters: number): { position: MacroCoord; rotation: Rotation } {
  const item = getCatalogItem(rider.catalogId);
  const r = objectRect(rider, item);
  let u = r.x + r.w / 2 - before.x, v = r.y + r.h / 2 - before.y, w = before.w, h = before.h;
  for (let i = 0; i < quarters; i++) [u, v, w, h] = [h - v, u, h, w];
  const rotation = item?.rotatable ? turnRotation(rider.rotation, quarters) : rider.rotation;
  const size = objectRect({ ...rider, rotation }, item);
  const snap = (c: number): number => (item && hasHalfStep(item) ? snapHalf(c) : Math.round(c));
  return { rotation, position: { x: snap(after.x + u - size.w / 2), y: snap(after.y + v - size.h / 2) } };
}

/**
 * Among `objects` carried together, the table each one stands on where that table's top is part of its
 * footprint, by the rider's id. A mirror keeps such a rider at its place on the top: the game never
 * mirrors an item's art, so the top lies where the table's own facing puts it, not at its mirror.
 */
export function seatsOnPartTops<T extends Footed>(objects: readonly T[]): Map<string, T> {
  const tables = objects.flatMap((o) => {
    const item = getCatalogItem(o.catalogId);
    return tableTopPart(item) ? [{ table: o, top: tableTopRect(o, item) }] : [];
  });
  const seats = new Map<string, T>();
  if (tables.length === 0) return seats;
  for (const o of objects) {
    const item = getCatalogItem(o.catalogId);
    if (!ridesTables(item)) continue;
    const rect = objectRect(o, item);
    const seat = tables.find((t) => t.table.id !== o.id && rectWithin(rect, t.top));
    if (seat) seats.set(o.id, seat.table);
  }
  return seats;
}

/** The standing table whose top wholly holds `obj`'s footprint, when `obj`'s item may stand on a table;
 *  null otherwise, and for an object standing on the ground. */
export function tableUnder(state: GridState, obj: Footed, item = getCatalogItem(obj.catalogId)): ObjectIndexEntry | null {
  if (!ridesTables(item)) return null;
  const rect = objectRect(obj, item);
  for (const e of entriesCovering(getObjectIndex(state), rect)) {
    if (e.obj.id !== obj.id && isTable(e.item) && rectWithin(rect, tableTopRect(e.obj, e.item, e.rect))) return e;
  }
  return null;
}

/** Where `obj`'s footprint meets the tops of the standing tables: wholly on one (`on`), partly over one
 *  without lying wholly on any (`across`, which no item stands as), or clear of every top (`off`). */
export function tableStanding(state: GridState, obj: Footed, item = getCatalogItem(obj.catalogId)): 'on' | 'across' | 'off' {
  const rect = objectRect(obj, item);
  let touches = false;
  for (const e of entriesCovering(getObjectIndex(state), rect)) {
    if (e.obj.id === obj.id || !isTable(e.item)) continue;
    const top = tableTopRect(e.obj, e.item, e.rect);
    if (!rectsOverlap(rect, top)) continue;
    if (rectWithin(rect, top)) return 'on';
    touches = true;
  }
  return touches ? 'across' : 'off';
}

/** The objects standing on the top of `table`, in the map's order; none for an object that is no table. */
export function ridersOn(state: GridState, table: PlacedObject): PlacedObject[] {
  const item = getCatalogItem(table.catalogId);
  if (!isTable(item)) return [];
  const top = tableTopRect(table, item);
  return entriesCovering(getObjectIndex(state), top)
    .filter((e) => e.obj.id !== table.id && ridesTables(e.item) && rectWithin(e.rect, top))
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
    return isTable(item) ? [{ id: o.id, rect: tableTopRect(o, item) }] : [];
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
