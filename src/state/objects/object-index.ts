/**
 * Memoized spatial index over GridState.objects, shared by every consumer that
 * asks "which objects are here?". Without it each question is a full scan of the objects Map (with a
 * catalog lookup per entry), and generation/agent strokes ask it millions of
 * times on a decorated map.
 *
 * Keyed by the objects Map rather than the GridState holding it, since the index reads nothing but
 * the objects: a scratch copy of a map (`scratchGrid`), which shares its source's Map with cells of
 * its own, reads the source's index instead of indexing every object again. A copy with a Map of its
 * own (`cloneGridState`) has an index of its own, except a probe with a few objects taken off
 * (`state/objects/view-without.ts:viewWithout`), whose index is its source's with those entries dropped.
 *
 * Freshness: keyed on `state.objectsVersion`, bumped at every object mutation
 * site (command-apply and the placer's temporary self-removal). The size check
 * is a backstop for a missed bump on an add/remove path. A copy that shares the Map but was taken
 * before the Map changed asks with an older version than the cache's, which has no deltas to fold,
 * so it rebuilds from what the Map holds.
 *
 * Incremental: when every mutation since this cache's version left an `objectsDelta`, the changed
 * entries are patched in, step by step. Anything unexpected (no delta, a step without one, an
 * unindexed removal, a post-patch count that disagrees with `state.objects`) falls back to a full
 * rebuild, so the index can be slow but never stale.
 *
 * Determinism: entries carry their insertion order (`ord`); every query returns
 * candidates in that order, so consumers see the same object order a full insertion-
 * order scan produced.
 */
import { cellOverlapsRect, chunkKey, cellKey, type Rect } from '../../core/grid/rect';
import { bucketOf } from '../../core/grid/buckets';
import { TERRAIN_GRID_OFFSET } from '../../core/grid/grid-convert';
import { PLACEMENT_GRID } from '../../core/game/profile';
import type { GridState, MacroCoord, PlacedObject, CatalogItem } from '../../core/model/types';
import { objectDeltasSince } from '../../core/model/grid-model';
import { OverlayMap } from '../../core/base/overlay-map';
import type { RoadLookup } from '../../core/domain/edge-cut/road-lookup';
import type { MapPoint } from '../../core/grid/grids';
import { getCatalogItem } from '../catalog/catalog';
import { isCoating, isCoatingItem, isRug, isSurfacePrint, isTable, coatingLayer, staysUncut } from '../../core/model/catalog/traits';
import { objectRect } from './object-geometry';

export interface ObjectIndexEntry {
  obj: PlacedObject;
  rect: Rect;
  item: CatalogItem | undefined;
  coating: boolean;
  ord: number;
}

export interface ObjectIndex {
  /** All objects, insertion order. */
  entries: ObjectIndexEntry[];
  /** Non-patch coating (road) object by its "x,y" position. */
  roadByCell: Map<string, PlacedObject>;
  /** Placed count per catalogId. */
  countByCatalog: Map<string, number>;
  /** Entries bucketed by every chunk their rect (padded by the −0.5 terrain
   *  shift) overlaps — the spatial query surface. */
  byChunk: Map<string, ObjectIndexEntry[]>;
  /** Entries bucketed by every macro cell their rect touches — the same surface
   *  one step finer, for the questions that name a footprint rather than a
   *  neighbourhood (`entriesCovering`). A chunk bucket holds BUCKET_SIZE² entries
   *  on a paved map, so answering "what is under this one cell" out of one makes
   *  a road fill quadratic in its own density. */
  byCell: Map<string, ObjectIndexEntry[]>;
  /** Entry by object id — the handle an incremental patch needs to find what a
   *  delta refers to without scanning. */
  byId: Map<string, ObjectIndexEntry>;
}

/** `from`: the entry this index was derived from (`indexWithout`) at that entry's version. The two
 *  share buckets, so this one is never patched, and it serves only while that entry stands unpatched. */
interface Cached { version: number; size: number; index: ObjectIndex; nextOrd: number; from?: { objects: GridState['objects']; cached: Cached; version: number } }
const cache = new WeakMap<GridState['objects'], Cached>();

/** A probe's objects as its source's with some taken off (`noteObjectsWithout`), read on a miss. */
interface Derivation { base: GridState; baseVersion: number; version: number; size: number; off: readonly PlacedObject[] }
const derivations = new WeakMap<GridState['objects'], Derivation>();

/** Every chunk key an object's rect touches, padded by the terrain grid's offset so a terrain
 *  cell's overlap query never needs to look past its own chunk range. */
function forEachChunk(rect: Rect, fn: (key: string) => void): void {
  const lo = bucketOf(rect.x + TERRAIN_GRID_OFFSET.x, rect.y + TERRAIN_GRID_OFFSET.y);
  const hi = bucketOf(rect.x + rect.w - TERRAIN_GRID_OFFSET.x, rect.y + rect.h - TERRAIN_GRID_OFFSET.y);
  for (let cy = lo.cy; cy <= hi.cy; cy++) {
    for (let cx = lo.cx; cx <= hi.cx; cx++) fn(chunkKey(cx, cy));
  }
}

/**
 * Every macro cell a rect touches — the whole cells its area intersects, so a half-anchored
 * footprint counts both of the cells it straddles.
 *
 * That definition is what makes a cell bucket exact for overlap: two rects that overlap at all share
 * a point, and the cell holding that point is touched by both. A cell-share test can therefore
 * replace a chunk scan without changing an answer.
 */
function forEachCell(rect: Rect, fn: (key: string) => void): void {
  const x0 = Math.floor(rect.x), x1 = Math.ceil(rect.x + rect.w) - 1;
  const y0 = Math.floor(rect.y), y1 = Math.ceil(rect.y + rect.h) - 1;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) fn(cellKey(x, y));
  }
}

function makeEntry(obj: PlacedObject, ord: number): ObjectIndexEntry {
  const item = getCatalogItem(obj.catalogId);
  return { obj, rect: objectRect(obj, item), item, coating: !!item && isCoating(item), ord };
}

/** First position in the ord-ascending `entries` whose ord is >= `ord`. Both the
 *  insert and the drop locate their slot this way — a linear scan here would put
 *  the per-object cost back in step with the map's total object count. */
function lowerBound(entries: ObjectIndexEntry[], ord: number): number {
  let lo = 0, hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((entries[mid] as ObjectIndexEntry).ord < ord) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/** Inserts `entry` keeping `list` ord-ascending: a re-add (a rotate, a corner edit) reuses its old
 *  ord, so it can land mid-list. */
function insertByOrd(list: ObjectIndexEntry[], entry: ObjectIndexEntry): void {
  const last = list[list.length - 1];
  if (!last || last.ord < entry.ord) list.push(entry);
  else list.splice(lowerBound(list, entry.ord), 0, entry);
}

/** Whether `entry` is a road `roadByCell` holds: a coating that is no print and no corner re-index. */
const isRoadEntry = (entry: ObjectIndexEntry): boolean => entry.coating && !isSurfacePrint(entry.item) && !entry.obj.patchOnly;

/** Insert `entry` into every derived structure. */
function insertEntry(index: ObjectIndex, entry: ObjectIndexEntry): void {
  insertByOrd(index.entries, entry);
  index.byId.set(entry.obj.id, entry);
  const id = entry.obj.catalogId;
  index.countByCatalog.set(id, (index.countByCatalog.get(id) ?? 0) + 1);
  if (isRoadEntry(entry)) index.roadByCell.set(cellKey(entry.obj.position.x, entry.obj.position.y), entry.obj);
  forEachChunk(entry.rect, k => {
    const bucket = index.byChunk.get(k);
    // Ord-ascending like `entries`, so a query can merge its buckets instead of sorting them.
    if (!bucket) index.byChunk.set(k, [entry]);
    else insertByOrd(bucket, entry);
  });
  forEachCell(entry.rect, k => {
    const bucket = index.byCell.get(k);
    if (!bucket) { index.byCell.set(k, [entry]); return; }
    const last = bucket[bucket.length - 1];
    if (!last || last.ord < entry.ord) bucket.push(entry);
    else bucket.splice(lowerBound(bucket, entry.ord), 0, entry);
  });
}

/** Drop the entry for `id` from every derived structure. Returns its ord, or
 *  undefined when nothing was indexed under that id (a delta we cannot trust). */
function dropEntry(index: ObjectIndex, id: string): number | undefined {
  const entry = index.byId.get(id);
  if (!entry) return undefined;
  const at = lowerBound(index.entries, entry.ord);
  if (index.entries[at] === entry) index.entries.splice(at, 1);
  unindexEntry(index, entry);
  return entry.ord;
}

/** Drop `entry` from every derived structure but `entries`. */
function unindexEntry(index: Omit<ObjectIndex, 'entries'>, entry: ObjectIndexEntry): void {
  index.byId.delete(entry.obj.id);
  const catalogId = entry.obj.catalogId;
  const count = index.countByCatalog.get(catalogId) ?? 0;
  if (count > 1) index.countByCatalog.set(catalogId, count - 1); else index.countByCatalog.delete(catalogId);
  const roadKey = cellKey(entry.obj.position.x, entry.obj.position.y);
  if (index.roadByCell.get(roadKey) === entry.obj) index.roadByCell.delete(roadKey);
  const unbucket = (map: Map<string, ObjectIndexEntry[]>, k: string): void => {
    const bucket = map.get(k);
    if (!bucket) return;
    const i = bucket.indexOf(entry);
    if (i >= 0) bucket.splice(i, 1);
    if (bucket.length === 0) map.delete(k);
  };
  forEachChunk(entry.rect, k => unbucket(index.byChunk, k));
  forEachCell(entry.rect, k => unbucket(index.byCell, k));
  // A map the rules did not build (an older save before its repair) can hold two roads on one cell;
  // the later one left standing holds it, as a rebuild would have it.
  if (!index.roadByCell.has(roadKey)) {
    const bucket = index.byCell.get(roadKey) ?? [];
    for (let i = bucket.length - 1; i >= 0; i--) {
      const e = bucket[i]!;
      if (isRoadEntry(e) && cellKey(e.obj.position.x, e.obj.position.y) === roadKey) { index.roadByCell.set(roadKey, e.obj); break; }
    }
  }
}

function buildIndex(state: GridState): ObjectIndex {
  const index: ObjectIndex = {
    entries: [], roadByCell: new Map(), countByCatalog: new Map(),
    byChunk: new Map(), byCell: new Map(), byId: new Map(),
  };
  let ord = 0;
  for (const [, obj] of state.objects) insertEntry(index, makeEntry(obj, ord++));
  return index;
}

/**
 * Fold the deltas since the cache's version into it. Returns false when
 * the delta cannot be trusted to describe the whole change, leaving the caller
 * to rebuild.
 *
 * Re-adding an id that is still indexed reuses its ord, matching `Map.set` on an
 * existing key (which keeps the object's insertion position) — so a rotate or
 * corner edit does not silently reorder what consumers iterate.
 */
function patchCached(state: GridState, cached: Cached, version: number): boolean {
  const deltas = objectDeltasSince(state, cached.version);
  if (!deltas) return false;
  const { index } = cached;
  for (const delta of deltas) {
    for (const obj of delta.removed ?? []) {
      if (dropEntry(index, obj.id) === undefined) return false;
    }
    for (const obj of delta.added ?? []) {
      const reused = dropEntry(index, obj.id);
      insertEntry(index, makeEntry(obj, reused ?? cached.nextOrd++));
    }
  }
  if (index.entries.length !== state.objects.size) return false;
  cached.version = version;
  cached.size = state.objects.size;
  return true;
}

/**
 * `base` as the index of a map without `off`, sharing every bucket `off` does not touch; null when
 * one of `off` is not indexed there.
 */
function indexWithout(base: ObjectIndex, off: readonly PlacedObject[]): ObjectIndex | null {
  // The large maps read through to `base`'s, so deriving costs what `off` touches, not the map. Most
  // probes never read the ordered list, so it is filtered from `base`'s on its first read.
  const index: Omit<ObjectIndex, 'entries'> = {
    roadByCell: new OverlayMap(base.roadByCell), countByCatalog: new OverlayMap(base.countByCatalog),
    byChunk: new OverlayMap(base.byChunk), byCell: new OverlayMap(base.byCell), byId: new OverlayMap(base.byId),
  };
  const dropped = new Set<ObjectIndexEntry>();
  const own = (map: Map<string, ObjectIndexEntry[]>, from: Map<string, ObjectIndexEntry[]>, k: string): void => {
    const bucket = map.get(k);
    if (bucket && bucket === from.get(k)) map.set(k, bucket.slice());
  };
  for (const o of off) {
    const entry = index.byId.get(o.id);
    if (!entry) return null;
    forEachChunk(entry.rect, (k) => own(index.byChunk, base.byChunk, k));
    forEachCell(entry.rect, (k) => own(index.byCell, base.byCell, k));
    unindexEntry(index, entry);
    dropped.add(entry);
  }
  let entries: ObjectIndexEntry[] | null = null;
  return Object.defineProperty(index, 'entries', {
    get: () => (entries ??= base.entries.filter((e) => !dropped.has(e))), enumerable: true,
  }) as ObjectIndex;
}

/** The index a probe noted by `noteObjectsWithout` derives from its source's, while neither changed. */
function derivedIndex(state: GridState): Cached | null {
  const d = derivations.get(state.objects);
  if (!d || d.version !== state.objectsVersion || d.size !== state.objects.size || d.base.objectsVersion !== d.baseVersion) return null;
  const base = getObjectIndex(d.base);
  const from = cache.get(d.base.objects)!;
  if (from.version !== d.baseVersion || from.size !== d.size + d.off.length) return null;
  const index = indexWithout(base, d.off);
  if (!index) return null;
  return { version: d.version, size: d.size, index, nextOrd: from.nextOrd, from: { objects: d.base.objects, cached: from, version: from.version } };
}

/** Whether a derived entry's source still stands as it was derived from. */
const sourceStands = ({ from }: Cached): boolean =>
  !from || (cache.get(from.objects) === from.cached && from.cached.version === from.version);

/**
 * Notes `view`, a probe of `base` whose objects are `base`'s with `off` taken off and whose version
 * is already bumped past it, so its index derives from `base`'s instead of indexing every object again.
 */
export function noteObjectsWithout(view: GridState, base: GridState, off: readonly PlacedObject[]): void {
  derivations.set(view.objects, { base, baseVersion: base.objectsVersion, version: view.objectsVersion, size: view.objects.size, off });
}

export function getObjectIndex(state: GridState): ObjectIndex {
  const version = state.objectsVersion;
  const hit = cache.get(state.objects);
  if (hit) {
    if (hit.version === version && hit.size === state.objects.size && sourceStands(hit)) return hit.index;
    if (!hit.from && patchCached(state, hit, version)) return hit.index;
  } else {
    const derived = derivedIndex(state);
    if (derived) {
      cache.set(state.objects, derived);
      return derived.index;
    }
  }
  const index = buildIndex(state);
  cache.set(state.objects, { version, size: state.objects.size, index, nextOrd: index.entries.length });
  return index;
}

/**
 * The `RoadLookup` over `state` that `core`'s edge-cut geometry is handed. Bind it
 * once per operation, never per cell.
 *
 * It resolves the index per call: an untrusted delta replaces the whole `ObjectIndex`, so a
 * captured handle would go stale, and binding must stay free for the auto-trim preview, which
 * binds a lookup over a scratch grid per pointer move. The settled-path resolve is a WeakMap hit
 * plus two comparisons. An object a hand repair has yet to settle (`GridState.unsettled`) is no
 * surface here.
 */
export function roadLookup(state: GridState): RoadLookup {
  const settled = (o: PlacedObject): boolean => !state.unsettled?.has(o.id);
  const lookup: RoadLookup = (x, y) => {
    const road = getObjectIndex(state).roadByCell.get(cellKey(x, y));
    return road && settled(road) ? road : null;
  };
  lookup.coatingsAt = (x, y) => (getObjectIndex(state).byCell.get(cellKey(x, y)) ?? [])
    .filter(e => e.coating && !e.obj.patchOnly && settled(e.obj) && e.obj.position.x === x && e.obj.position.y === y)
    .map(e => e.obj);
  lookup.uncut = (road) => staysUncut(getCatalogItem(road.catalogId));
  return lookup;
}

/** Where a solid stands in the pick order over one spot: a rug lies under everything else, and over a
 *  table any other solid can only stand on its top. */
const solidRank = (e: ObjectIndexEntry): number => (isRug(e.item) ? 0 : isTable(e.item) ? 1 : 2);

/** Whether `e` outranks `picked` at one spot: a solid over any coating, a higher coating layer over a
 *  lower one, and among solids a higher `solidRank`. */
function outranks(e: ObjectIndexEntry, picked: ObjectIndexEntry | undefined): boolean {
  if (!picked) return true;
  if (picked.coating) return !e.coating || coatingLayer(e.item) > coatingLayer(picked.item);
  return !e.coating && solidRank(e) > solidRank(picked);
}

/**
 * The object whose footprint covers `coord`, or null. Tests cell overlap (the macro cell at
 * `coord` intersects the footprint rect), not whether the rect's origin lies inside the cell: a
 * half-anchored footprint (a halfStep ramp/bridge) has no integer origin, so an origin test reads
 * "nothing here" on the cell its own left half is drawn over, while the 3D view's mesh raycast
 * (which hit-tests the mesh itself, not a stored rect) reads that same click as a hit — one click
 * must not get two answers across the views. The two tests agree exactly for a whole-integer
 * footprint. Solids take priority over prints and pavement, what stands on a rug over the rug, and what
 * stands on a table over the table.
 * Insertion order breaks ties within a layer.
 *
 * Reports what is there, locked or not: whether a found object may change is V-LOCK-02's
 * question. An object whose catalogId is unknown has no footprint to test, so it is skipped.
 */
export function objectAt(index: ObjectIndex, coord: MacroCoord): PlacedObject | null {
  let picked: ObjectIndexEntry | undefined;
  for (const e of entriesCovering(index, { x: coord.x, y: coord.y, w: 1, h: 1 })) {
    if (!e.item || !cellOverlapsRect(e.rect, coord.x, coord.y, PLACEMENT_GRID)) continue;
    if (outranks(e, picked)) picked = e;
  }
  return picked?.obj ?? null;
}

/**
 * The object whose footprint holds map point `point`, or null: the point test the pointer needs,
 * where `objectAt`'s cell test also answers for a half-anchored footprint over the half of the cell
 * it does not cover. Footprints are half-open, [x, x + w) on each axis, and the priority is
 * `objectAt`'s. `among`, when given, is the only objects it may answer, and `admits` passes each.
 */
export function objectAtPoint(index: ObjectIndex, point: MapPoint, among?: ReadonlySet<string>, admits?: (obj: PlacedObject) => boolean): PlacedObject | null {
  let picked: ObjectIndexEntry | undefined;
  for (const e of entriesCovering(index, { x: Math.floor(point.x), y: Math.floor(point.y), w: 1, h: 1 })) {
    const r = e.rect;
    if ((among && !among.has(e.obj.id)) || (admits && !admits(e.obj))) continue;
    if (!e.item || point.x < r.x || point.x >= r.x + r.w || point.y < r.y || point.y >= r.y + r.h) continue;
    if (outranks(e, picked)) picked = e;
  }
  return picked?.obj ?? null;
}

/** The pavement a walker can step on at (x, y): the cell's road, unless a solid stands over it. */
export function exposedRoadAt(index: ObjectIndex, x: number, y: number): PlacedObject | null {
  const road = index.roadByCell.get(cellKey(x, y));
  if (!road) return null;
  const top = objectAt(index, { x, y });
  return !top || isCoatingItem(getCatalogItem(top.catalogId)) ? road : null;
}

/**
 * Entries whose own footprint touches `rect`, deduped, in insertion order — the question a
 * placement asks, as against `entriesNear`'s "what is in this neighbourhood".
 *
 * A caller looking for anything within a radius means the loose one; a caller testing a footprint
 * against the footprints already standing means this one, which reads cell buckets rather than a
 * whole chunk's population per question.
 *
 * Sorted rather than merged: a footprint touches a handful of cells and each cell holds a couple of
 * entries, so the list is short by construction.
 */
export function entriesCovering(index: ObjectIndex, rect: Rect): ObjectIndexEntry[] {
  const out: ObjectIndexEntry[] = [];
  const seen = new Set<number>();
  forEachCell(rect, k => {
    const bucket = index.byCell.get(k);
    if (!bucket) return;
    for (const e of bucket) {
      if (seen.has(e.ord)) continue;
      seen.add(e.ord);
      out.push(e);
    }
  });
  if (out.length > 1) out.sort((a, b) => a.ord - b.ord);
  return out;
}

/**
 * Entries whose padded chunk range overlaps `rect`, deduped, in insertion order.
 *
 * The buckets are already in order, so this merges them rather than sorting what it collected. The
 * distinction is the whole cost of the query on a dense map: a chunk of a fully paved region holds
 * BUCKET_SIZE² entries, a 1x1 rect touches up to four chunks through the half-cell padding, and
 * sorting a thousand candidates per cell makes a picture paved in roads quadratic in its own density.
 * A merge over at most four already-sorted runs is linear in what it returns.
 *
 * An entry spanning two of the buckets appears in both, so equal ords are consumed together.
 */
export function entriesNear(index: ObjectIndex, rect: Rect): ObjectIndexEntry[] {
  const buckets: ObjectIndexEntry[][] = [];
  forEachChunk(rect, k => {
    const bucket = index.byChunk.get(k);
    if (bucket && bucket.length > 0) buckets.push(bucket);
  });
  if (buckets.length === 0) return [];
  if (buckets.length === 1) return buckets[0]!.slice();
  const at = new Array<number>(buckets.length).fill(0);
  const out: ObjectIndexEntry[] = [];
  for (;;) {
    let pick: ObjectIndexEntry | null = null;
    for (let b = 0; b < buckets.length; b++) {
      const entry = buckets[b]![at[b]!];
      if (entry && (!pick || entry.ord < pick.ord)) pick = entry;
    }
    if (!pick) return out;
    for (let b = 0; b < buckets.length; b++) {
      const entry = buckets[b]![at[b]!];
      if (entry && entry.ord === pick.ord) at[b]!++;
    }
    out.push(pick);
  }
}
