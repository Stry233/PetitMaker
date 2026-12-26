/**
 * Every whole-map count the editor reads, derived once: per-layer cell/object counts and per-chunk
 * object load. Per-catalogId tallies live in `state/objects/object-index.ts:countByCatalog` instead, so this
 * module keeps no second, differently-scoped count of the same fact.
 *
 * Memoized per GridState and patched from the object deltas since (`objectDeltasSince`) rather than rebuilt, because a
 * rebuild costs one catalog lookup, one rect and one chunk bucketing per object and a stroke
 * mutates objects once per cell. The terrain half rebuilds on `cellsVersion`, which is one grid
 * walk per frame in which cells moved: consumers coalesce, and a stroke changes cells for only as
 * long as it lasts.
 *
 * Anything the cache cannot trust falls back to a rebuild, so it can be slow but never stale.
 */
import { OverlayMap } from '../../core/base/overlay-map';
import { roundLoad } from '../../core/model/load';
import { chunkKey } from '../../core/grid/rect';
import { isBuildableZone } from '../../core/game/zones';
import { chunkName, mapChunkAt, mapChunkAxes, mapChunkOrigin } from '../../core/grid/map-chunks';
import { objectDeltasSince } from '../../core/model/grid-model';
import { TerrainType, type GridState, type MapTemplate, type ObjectsDelta, type PlacedObject } from '../../core/model/types';
import { catalogLoadValue, getCatalogItem } from '../catalog/catalog';
import { getPlacedObjectSize, objectElevation } from '../objects/object-geometry';
import { CHUNK_SIZE, ELEVATION_MAX } from '../../core/game/profile';

interface ChunkStat { objects: number; load: number; unknownLoads: number }

/** A live view, not a snapshot: `getMapStats`'s cached instance is mutated in place by the
 *  object-delta patch path (`applyObject`), so a held reference keeps reading current values
 *  rather than the map state at the moment it was returned. Memoize on its field values, never on
 *  its identity. */
interface MapStats {
  /** cellsByLayer[n] = cells whose terrain reaches at least layer n. Fixed length
   *  ELEVATION_MAX + 1; index 0 is unused (terrain never occupies layer 0). */
  cellsByLayer: number[];
  /** waterByLayer[n] = cells whose surface is water at exactly layer n, index 0 included: a
   *  ground-level river occupies no layer at all in `cellsByLayer`, so it is invisible there.
   *  A water cell at elevation n is counted at n only — the n-1 layers under it are the mass it
   *  sits on, which `cellsByLayer` already carries. Fixed length ELEVATION_MAX + 1. */
  waterByLayer: number[];
  /** objectsByLayer[n] = unlocked objects standing at elevation n (`objectElevation`, recounted
   *  whenever cells change), patchOnly included: the layer panel's question, which does not care
   *  how a road's corners got cut. Fixed length ELEVATION_MAX + 1. */
  objectsByLayer: number[];
  /** cellsAtElevation[n] = cells whose surface stands at exactly elevation n, clamped to
   *  ELEVATION_MAX; a cell with no terrain counts at 0. Fixed length ELEVATION_MAX + 1. */
  cellsAtElevation: number[];
  /** Cells by terrain type, a cell with no terrain counted as `TerrainType.None`. */
  cellsByTerrain: Record<TerrainType, number>;
  /** The highest elevation any terrain reaches, clamped to ELEVATION_MAX; objects excluded. */
  terrainTop: number;
  /** Cells on buildable ground, at least one, the denominator every floor's share of the map reads. */
  buildableCells: number;
  maxElevation: number;
  /** Per-chunk object count + load. Locked objects (landmarks) do occupy chunk capacity;
   *  patchOnly ones are excluded — a cosmetic corner-cut re-index of a road already on the
   *  map, not new load. */
  chunks: Map<string, ChunkStat>;
}

/** What patching folds against: every object currently counted, by id, as the exact snapshot
 *  it was counted under and the layer it was counted at. Never the live object reference:
 *  command-apply.ts mutates a road's object in place for a corner-cut re-index (same id, same
 *  identity, new corners/rotation/patchOnly), so a stored live reference would drift to describe
 *  the new state and folding it back out would cancel the wrong counts. */
interface FoldedObject { obj: PlacedObject; layer: number }
type Folded = Map<string, FoldedObject>;

/** `derived`: the stats were folded out of another map's (`statsWithout`) and their chunks and folded
 *  snapshots read through to its, so they are never patched (a change rebuilds them) and serve, a
 *  further derivation included, only while that map stands at the versions in `from`. */
interface Cached {
  stats: MapStats; folded: Folded; objectsVersion: number; cellsVersion: number;
  derived?: true; from?: { state: GridState; objectsVersion: number; cellsVersion: number };
}

const cache = new WeakMap<GridState, Cached>();

/** Whether derived stats' source still stands as they were derived from; their chunks read through to it. */
const sourceStands = ({ derived, from }: Cached): boolean =>
  !derived || !from || (from.state.objectsVersion === from.objectsVersion && from.state.cellsVersion === from.cellsVersion);

/** A probe's objects as its source's with some taken off (`noteStatsWithout`), read on a miss. */
interface Derivation { base: GridState; objectsVersion: number; cellsVersion: number; version: number; off: readonly PlacedObject[] }
const derivations = new WeakMap<GridState, Derivation>();

/** The load a placed object adds to the map: a patch-only object is a cosmetic corner-cut re-index
 *  of a road already on the map and adds none. */
export function placedLoad(obj: Pick<PlacedObject, 'catalogId' | 'patchOnly'>): number {
  return obj.patchOnly ? 0 : catalogLoadValue(obj.catalogId);
}

/** Every chunk key an object's footprint touches. Exported for rules/placement/chunk-load.ts, which
 *  needs the same footprint-to-chunk-keys computation for a candidate that has not been
 *  placed yet (so cannot be read back out of `chunks` itself). */
export function chunksOf(obj: PlacedObject, template: Pick<MapTemplate, 'chunkGrid'>): string[] {
  const { w, h } = getPlacedObjectSize(obj);
  const x0 = Math.floor(obj.position.x), x1 = Math.ceil(obj.position.x + w) - 1;
  const y0 = Math.floor(obj.position.y), y1 = Math.ceil(obj.position.y + h) - 1;
  if (x0 > x1 || y0 > y1) return [];
  const keys: string[] = [];
  const first = mapChunkAt(template, x0, y0), last = mapChunkAt(template, x1, y1);
  // Floor/ceil includes every partially covered macro cell at a half-step footprint's edges.
  for (let y = first.cy; y <= last.cy; y++) {
    for (let x = first.cx; x <= last.cx; x++) {
      keys.push(chunkKey(x, y));
    }
  }
  return keys;
}

/** One chunk an object's footprint stands in and the share of the footprint's area inside it. */
interface ChunkShare { key: string; share: number }

/** Each chunk an object's footprint touches, in `chunksOf`'s order, with the share of its area that
 *  stands there: the game splits an object's load among the regions it stands in by that share.
 *  Exported for rules/placement/chunk-load.ts and the generator's load budget, which judge a
 *  candidate not yet placed. */
export function chunkShares(obj: PlacedObject, template: Pick<MapTemplate, 'chunkGrid'>): ChunkShare[] {
  const { w, h } = getPlacedObjectSize(obj);
  if (!(w > 0 && h > 0)) return [];
  const { x, y } = obj.position;
  const origin = mapChunkOrigin(template);
  const first = mapChunkAt(template, x, y), last = mapChunkAt(template, Math.ceil(x + w) - 1, Math.ceil(y + h) - 1);
  const shares: ChunkShare[] = [];
  for (let cy = first.cy; cy <= last.cy; cy++) {
    const top = origin.y + cy * CHUNK_SIZE;
    const across = Math.min(y + h, top + CHUNK_SIZE) - Math.max(y, top);
    if (across <= 0) continue;
    for (let cx = first.cx; cx <= last.cx; cx++) {
      const left = origin.x + cx * CHUNK_SIZE;
      const along = Math.min(x + w, left + CHUNK_SIZE) - Math.max(x, left);
      if (along > 0) shares.push({ key: chunkKey(cx, cy), share: (along * across) / (w * h) });
    }
  }
  return shares;
}

/** Folds one object into (sign 1) or out of (sign -1) every derived structure except
 *  `maxElevation`, which is a function of the two by-layer arrays and is re-derived once per
 *  call to getMapStats (see deriveMaxElevation) rather than tracked incrementally here — an
 *  incremental high-water mark can only ever rise, so removing the tallest object would leave
 *  it stale.
 *
 *  `locked` and `patchOnly` gate two different questions and must not share a guard: `locked`
 *  (a landmark) is excluded from what the user placed — the layer panel's per-layer counts;
 *  `patchOnly` is excluded from chunk load only — a road's cosmetic corner-cut re-index, still
 *  standing on the map and still in its layer row. */
function applyObject(stats: MapStats, { obj, layer }: FoldedObject, sign: 1 | -1, template: MapTemplate): void {
  if (!obj.locked) {
    stats.objectsByLayer[layer] = (stats.objectsByLayer[layer] ?? 0) + sign;
  }
  if (!obj.patchOnly) {
    const load = placedLoad(obj);
    const unknown = getCatalogItem(obj.catalogId)?.loadUnknown ? sign : 0;
    for (const { key, share } of chunkShares(obj, template)) {
      const was = stats.chunks.get(key);
      // A new record each time: a probe's chunks read through to its source's (`statsWithout`).
      const entry: ChunkStat = {
        objects: (was?.objects ?? 0) + sign,
        load: roundLoad((was?.load ?? 0) + roundLoad(load * share) * sign),
        unknownLoads: (was?.unknownLoads ?? 0) + unknown,
      };
      if (entry.objects <= 0 && entry.load <= 0) stats.chunks.delete(key);
      else stats.chunks.set(key, entry);
    }
  }
}

/** Fold `obj` in as `folded`'s current entry for its id. An id already present is an in-place
 *  edit (command-apply.ts's road corner-cut re-index publishes `{ added: [obj] }` for an
 *  object already in `state.objects`, mirroring state/objects/object-index's re-add-in-place contract)
 *  — idempotent only because the stored snapshot, not the live object, is folded out first. */
function foldIn(folded: Folded, stats: MapStats, obj: PlacedObject, state: GridState): void {
  const prior = folded.get(obj.id);
  if (prior) applyObject(stats, prior, -1, state.template);
  const entry = { obj: { ...obj }, layer: objectElevation(state, obj) };
  applyObject(stats, entry, 1, state.template);
  folded.set(obj.id, entry);
}

/** Re-buckets every folded object at the elevation the current terrain gives it. */
function recountObjectLayers(state: GridState, stats: MapStats, folded: Folded): void {
  stats.objectsByLayer = freshLayerArray();
  for (const entry of folded.values()) {
    entry.layer = objectElevation(state, entry.obj);
    if (!entry.obj.locked) stats.objectsByLayer[entry.layer] = (stats.objectsByLayer[entry.layer] ?? 0) + 1;
  }
}

/** Whether each removal in `deltas`, taken in order, takes an object the fold holds by then. */
function deltasAreFoldable(folded: Folded, deltas: readonly ObjectsDelta[]): boolean {
  const present = new Map<string, boolean>();
  for (const delta of deltas) {
    for (const obj of delta.removed ?? []) {
      if (!(present.get(obj.id) ?? folded.has(obj.id))) return false;
      present.set(obj.id, false);
    }
    for (const obj of delta.added ?? []) present.set(obj.id, true);
  }
  return true;
}

/** Fresh fixed-length by-layer array: every index 0..ELEVATION_MAX reads as a real 0, so a
 *  consumer indexing above the map's actual high point (e.g. the layer panel probing one
 *  layer past what is occupied) never sees `undefined`. */
const freshLayerArray = (): number[] => new Array<number>(ELEVATION_MAX + 1).fill(0);

const freshTerrainTally = (): Record<TerrainType, number> => ({ [TerrainType.None]: 0, [TerrainType.Mountain]: 0, [TerrainType.Water]: 0 });

function walkTerrain(state: GridState, stats: MapStats): void {
  stats.cellsByLayer = freshLayerArray();
  stats.waterByLayer = freshLayerArray();
  stats.cellsAtElevation = freshLayerArray();
  stats.cellsByTerrain = freshTerrainTally();
  let buildable = 0;
  let top = 0;
  for (let y = 0; y < state.template.height; y++) {
    const row = state.cells[y];
    if (!row) continue;
    for (let x = 0; x < row.length; x++) {
      if (row[x] && isBuildableZone(row[x]!.zone)) buildable++;
      const terrain = row[x]?.terrain;
      const elevation = terrain ? Math.min(Math.max(terrain.elevation, 0), ELEVATION_MAX) : 0;
      stats.cellsAtElevation[elevation]!++;
      stats.cellsByTerrain[terrain?.type ?? TerrainType.None]++;
      if (!terrain || terrain.type === TerrainType.None) continue;
      if (elevation > top) top = elevation;
      if (terrain.type === TerrainType.Water) {
        stats.waterByLayer[terrain.elevation] = (stats.waterByLayer[terrain.elevation] ?? 0) + 1;
      }
      for (let layer = 1; layer <= terrain.elevation; layer++) {
        stats.cellsByLayer[layer] = (stats.cellsByLayer[layer] ?? 0) + 1;
      }
    }
  }
  stats.buildableCells = Math.max(1, buildable);
  stats.terrainTop = top;
}

/** The highest layer either half of the map actually occupies. Recomputed from the two
 *  arrays (at most ELEVATION_MAX + 1 entries each) rather than tracked as a running maximum,
 *  so it agrees with the arrays after any combination of a terrain rebuild and an object
 *  patch — including one that just removed the tallest thing on the map. */
function deriveMaxElevation(stats: MapStats): number {
  let max = 0;
  for (let l = 0; l < stats.cellsByLayer.length; l++) if ((stats.cellsByLayer[l] ?? 0) > 0) max = Math.max(max, l);
  for (let l = 0; l < stats.objectsByLayer.length; l++) if ((stats.objectsByLayer[l] ?? 0) > 0) max = Math.max(max, l);
  return max;
}

function rebuild(state: GridState): { stats: MapStats; folded: Folded } {
  const stats: MapStats = {
    cellsByLayer: freshLayerArray(), waterByLayer: freshLayerArray(),
    cellsAtElevation: freshLayerArray(), cellsByTerrain: freshTerrainTally(), terrainTop: 0,
    objectsByLayer: freshLayerArray(), buildableCells: 1, maxElevation: 0, chunks: new Map(),
  };
  const folded: Folded = new Map();
  walkTerrain(state, stats);
  for (const obj of state.objects.values()) foldIn(folded, stats, obj, state);
  stats.maxElevation = deriveMaxElevation(stats);
  return { stats, folded };
}

/** The stats of a probe noted by `noteStatsWithout`, folded out of its source's while neither changed;
 *  null when one of `off` is not counted there. */
function statsWithout(state: GridState, d: Derivation): Cached | null {
  if (state.objectsVersion !== d.version || state.cellsVersion !== d.cellsVersion) return null;
  if (d.base.objectsVersion !== d.objectsVersion || d.base.cellsVersion !== d.cellsVersion) return null;
  const base = getMapStats(d.base);
  const source = cache.get(d.base)!;
  const { from } = source;
  if (from && (from.state.objectsVersion !== from.objectsVersion || from.state.cellsVersion !== from.cellsVersion)) return null;
  const folded = new OverlayMap(source.folded);
  const stats: MapStats = {
    ...base,
    cellsByLayer: [...base.cellsByLayer], waterByLayer: [...base.waterByLayer], cellsAtElevation: [...base.cellsAtElevation],
    cellsByTerrain: { ...base.cellsByTerrain }, objectsByLayer: [...base.objectsByLayer],
    // Read through to the source's: folding `off` out costs the regions it stands in, not every region.
    chunks: new OverlayMap(base.chunks),
  };
  for (const o of d.off) {
    const entry = folded.get(o.id);
    if (!entry) return null;
    applyObject(stats, entry, -1, state.template);
    folded.delete(o.id);
  }
  stats.maxElevation = deriveMaxElevation(stats);
  return {
    stats, folded, objectsVersion: state.objectsVersion, cellsVersion: state.cellsVersion, derived: true,
    from: { state: d.base, objectsVersion: d.base.objectsVersion, cellsVersion: d.base.cellsVersion },
  };
}

/**
 * Notes `view`, a probe of `base` sharing its cells whose objects are `base`'s with `off` taken off,
 * so its stats fold `off` out of `base`'s instead of counting the whole map again.
 */
export function noteStatsWithout(view: GridState, base: GridState, off: readonly PlacedObject[]): void {
  derivations.set(view, { base, objectsVersion: base.objectsVersion, cellsVersion: base.cellsVersion, version: view.objectsVersion, off });
}

export function getMapStats(state: GridState): MapStats {
  const objectsVersion = state.objectsVersion;
  const cellsVersion = state.cellsVersion;
  let cached = cache.get(state);

  if (cached && cached.objectsVersion === objectsVersion && cached.cellsVersion === cellsVersion && sourceStands(cached)) {
    return cached.stats;
  }
  const noted = cached ? undefined : derivations.get(state);
  if (noted) {
    derivations.delete(state);
    const derived = statsWithout(state, noted);
    if (derived) {
      cache.set(state, derived);
      return derived.stats;
    }
  }
  if (cached?.derived) cached = undefined;

  // Objects moving zero steps (only cells changed) needs no delta at all — the cached object
  // arrays are still exactly right. Otherwise a step since the cache without a delta, or a
  // removal the fold never saw, means the object half cannot be trusted to patch from what we hold.
  const objectsUnchanged = cached !== undefined && cached.objectsVersion === objectsVersion;
  const deltas = cached && !objectsUnchanged ? objectDeltasSince(state, cached.objectsVersion) : null;
  const canPatch = cached !== undefined && deltas !== null && deltasAreFoldable(cached.folded, deltas);

  let stats: MapStats;
  let folded: Folded;
  if (cached && (objectsUnchanged || canPatch)) {
    stats = cached.stats;
    folded = cached.folded;
    for (const delta of deltas ?? []) {
      for (const obj of delta.removed ?? []) {
        applyObject(stats, folded.get(obj.id)!, -1, state.template);
        folded.delete(obj.id);
      }
      for (const obj of delta.added ?? []) foldIn(folded, stats, obj, state);
    }
    if (cached.cellsVersion !== cellsVersion) {
      walkTerrain(state, stats);
      recountObjectLayers(state, stats, folded);
    }
    stats.maxElevation = deriveMaxElevation(stats);
  } else {
    ({ stats, folded } = rebuild(state));
  }

  cache.set(state, { stats, folded, objectsVersion, cellsVersion });
  return stats;
}

/** One region of the map: where it is, what it is called, and what it carries. */
interface ChunkLoad {
  cx: number;
  cy: number;
  /** "A1", "B4": the name the map itself draws at that row and column. */
  name: string;
  /** Load carried, in the same units the chunk-load rule holds a placement to. */
  value: number;
  /** How many objects stand there, which is what the value is derived from. */
  objects: number;
  unknownLoads: number;
}

/** What one region carries. A region with nothing in it is not in the stats at all, and reads as
 *  empty rather than as absent. */
export function chunkLoad(stats: MapStats, cx: number, cy: number): ChunkLoad {
  const stat = stats.chunks.get(chunkKey(cx, cy));
  return { cx, cy, name: chunkName(cx, cy), value: stat?.load ?? 0, objects: stat?.objects ?? 0, unknownLoads: stat?.unknownLoads ?? 0 };
}

/** Every region of a map this size in reading order, the empty ones included, so a reader can answer where there is room. */
export function allChunkLoads(stats: MapStats, template: MapTemplate): ChunkLoad[] {
  const rows: ChunkLoad[] = [];
  const axes = mapChunkAxes(template);
  for (let cy = 0; cy < axes.rows.length; cy++) {
    for (let cx = 0; cx < axes.columns.length; cx++) rows.push(chunkLoad(stats, cx, cy));
  }
  return rows;
}
