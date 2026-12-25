import type { GridState, PlacedObject } from '../../../core/model/types';
import type { RoadLookup } from '../../../core/domain/edge-cut/road-lookup';
import { isCoatingItem, isSurfacePrint } from '../../../core/model/catalog/traits';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { roadLookup } from '../../../state/objects/object-index';
import { roadRegionsAsBuilt, updateRoadRegions, type RoadRegion } from './region';

/** The tiles that make up connected road surfaces: base-layer coatings, prints excluded. */
export function roadSurfaceTiles(state: GridState): PlacedObject[] {
  const out: PlacedObject[] = [];
  for (const obj of state.objects.values()) {
    const item = getCatalogItem(obj.catalogId);
    if (isCoatingItem(item) && !isSurfacePrint(item)) out.push(obj);
  }
  return out;
}

/** Whole cells on the map. */
interface Step { x: number; y: number }

/** The eight cells round a cell: a road's edge bands and corners are narrower than a cell, so these
 *  are every tile that shapes what a tile shows in its own cell. */
const AROUND: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];

/**
 * The frame a road ghost's surface is built in. A ghost that moved a whole number of cells keeps
 * each tile's frame cell, so everything keyed on a tile's cell (regions, band windows, a view's
 * drawings) serves it again, and only what its changed tiles shape is built anew.
 */
export class RoadGhostFrame {
  /** Each tile's frame cell in the last ghost, by id. */
  private homes = new Map<string, Step>();

  /**
   * A road ghost's surface: `tiles` on a copy of `live` holding them and the map's road tiles round
   * them, at their sides and corners, so each ghost tile's own cell is built as the placed tile's
   * would be (joined where it joins a road, an inner tile inside its own surface), the lookup it
   * reads (its own tiles first, then the map's roads, for the cuts of the tiles at its edge), and
   * those neighbours on the map. A view draws the surface in the ghost's own cells only: a
   * neighbour is an end of the copy where the map's road goes on, so its cell would show an edge
   * the map does not have. The copy and the lookup are in frame cells: a tile at frame cell `c`
   * lies on the map at `c + origin`.
   */
  ghost(
    live: GridState, tiles: readonly PlacedObject[], version: number,
  ): { state: GridState; roads: RoadLookup; beside: PlacedObject[]; origin: Step } {
    const map = roadLookup(live);
    const seen = new Set(tiles.map((t) => t.id));
    const beside: PlacedObject[] = [];
    for (const t of tiles) {
      for (const [dx, dy] of AROUND) {
        const near = map(t.position.x + dx, t.position.y + dy);
        if (near && !seen.has(near.id)) { seen.add(near.id); beside.push(near); }
      }
    }
    const origin = this.originOf(live, tiles, beside);
    const still = origin.x === 0 && origin.y === 0;
    const framed = (o: PlacedObject): PlacedObject =>
      (still ? o : { ...o, position: { x: o.position.x - origin.x, y: o.position.y - origin.y } });
    const objects = new Map<string, PlacedObject>();
    for (const t of tiles) objects.set(t.id, framed(t));
    for (const t of beside) objects.set(t.id, framed(t));
    this.homes = new Map(tiles.map((t) => [t.id, objects.get(t.id)!.position]));
    const state = { ...live, objects, objectsVersion: version };
    const own = roadLookup(state);
    // A road further out is read for its cuts and its own neighbours, so it too stands in frame cells.
    const far = new Map<PlacedObject, PlacedObject>();
    const roads: RoadLookup = (x, y) => {
      const hit = own(x, y);
      if (hit) return hit;
      const road = map(x + origin.x, y + origin.y);
      if (!road || still) return road;
      let copy = far.get(road);
      if (!copy) { copy = framed(road); far.set(road, copy); }
      return copy;
    };
    roads.uncut = map.uncut;
    return { state, roads, beside, origin };
  }

  /** Where the frame stands for this ghost: carried on while every tile the last ghost held lies the
   *  same step from its frame cell and every cell of the surface stays on the map's grid, which the
   *  region caches index by; the map's own origin otherwise. */
  private originOf(live: GridState, tiles: readonly PlacedObject[], beside: readonly PlacedObject[]): Step {
    let origin: Step | null = null;
    for (const t of tiles) {
      const home = this.homes.get(t.id);
      if (!home) continue;
      const x = t.position.x - home.x, y = t.position.y - home.y;
      if (!origin) origin = { x, y };
      else if (origin.x !== x || origin.y !== y) return { x: 0, y: 0 };
    }
    if (!origin) return { x: 0, y: 0 };
    const { width, height } = live.template;
    const inside = (o: PlacedObject): boolean => {
      const x = o.position.x - origin.x, y = o.position.y - origin.y;
      return x >= 0 && y >= 0 && x < width && y < height;
    };
    return tiles.every(inside) && beside.every(inside) ? origin : { x: 0, y: 0 };
  }
}

/** The road fields a region's outline reads. */
const roadPrint = (o: PlacedObject): string =>
  `${o.catalogId}|${o.position.x},${o.position.y}|${o.elevation}|${o.rotation}|${o.corners?.join('') ?? ''}|${o.patchOnly ? 1 : 0}`;

/**
 * The road regions a view last built, re-derived only near the road tiles whose outline fields
 * changed since: each tile's print is compared with the previous build's, so the cache needs no
 * edit events and serves any state of the same template. Regions kept from an earlier build come
 * first unless `asBuilt` asks for the order one build of the whole state gives, which is the order
 * overlapping fades blend in.
 */
export class RoadRegionCache {
  private regions: RoadRegion[] | null = null;
  private prints = new Map<string, { print: string; cell: number }>();
  private template: GridState['template'] | null = null;

  regionsFor(state: GridState, roadObjs: readonly PlacedObject[], roads: RoadLookup, asBuilt = false): RoadRegion[] {
    const width = state.template.width;
    const prints = new Map<string, { print: string; cell: number }>();
    for (const o of roadObjs) prints.set(o.id, { print: roadPrint(o), cell: o.position.y * width + o.position.x });
    let dirty: Set<number> | null = null;
    if (this.regions && this.template === state.template) {
      dirty = new Set();
      for (const [id, now] of prints) {
        const was = this.prints.get(id);
        if (was?.print === now.print) continue;
        dirty.add(now.cell);
        if (was) dirty.add(was.cell);
      }
      for (const [id, was] of this.prints) if (!prints.has(id)) dirty.add(was.cell);
    }
    const regions = updateRoadRegions(dirty ? this.regions : null, dirty, roadObjs, roads, width);
    this.regions = asBuilt && dirty ? roadRegionsAsBuilt(regions, roadObjs) : regions;
    this.prints = prints;
    this.template = state.template;
    return this.regions;
  }
}
