/**
 * Which fences a joining fence (`core/model/traits.ts:joinsSameItem`) joins, read from where the fences
 * stand and never stored: a placed object of the same item whose anchor lies exactly one whole cell
 * away along x, y or both (along x or y alone for a fence that joins along its sides only), on the
 * same layer. A save, a share, a copy and a blueprint carry plain
 * fences, which join again wherever they land together.
 */
import type { GridState, PlacedObject } from '../core/model/types';
import { joinsSameItem, joinsSidesOnly } from '../core/model/traits';
import { JOIN, SIDE_JOINS, fencePose, type FencePose, type JoinMask } from '../core/model/fence-joins';
import { getCatalogItem } from './catalog';
import { objectElevation } from './object-geometry';
import { entriesCovering, getObjectIndex } from './object-index';

/** An edit not yet made, as the map would read with it: `added` stands on the map, and the objects
 *  under `removedIds` are gone from where they stood (a moved object is both). */
export interface JoinPreview {
  readonly added: readonly PlacedObject[];
  readonly removedIds: ReadonlySet<string>;
}

/** The preview of `objs` landing: each one sharing an id with an object on the map moves it, the rest
 *  are new, and the objects under `taken` leave the map (a placed group laid again under new ids).
 *  Only joining fences count; null when none of `objs` or `taken` joins. */
export function joinPreviewOf(state: GridState, objs: readonly PlacedObject[], taken: readonly string[] = []): JoinPreview | null {
  const joins = (o: PlacedObject | undefined): o is PlacedObject => !!o && joinsSameItem(getCatalogItem(o.catalogId));
  const added = objs.filter(joins);
  const gone = taken.filter((id) => joins(state.objects.get(id)));
  if (added.length === 0 && gone.length === 0) return null;
  return { added, removedIds: new Set([...added.filter((o) => state.objects.has(o.id)).map((o) => o.id), ...gone]) };
}

/** The join bit of each neighbour offset, indexed by (dy + 1) * 3 + (dx + 1); 0 at the fence itself. */
const OFFSET_BITS: readonly JoinMask[] = [
  JOIN.NW, JOIN.N, JOIN.NE,
  JOIN.W, 0, JOIN.E,
  JOIN.SW, JOIN.S, JOIN.SE,
];

/** The join bit of the anchor offset (dx, dy), 0 unless both are -1, 0 or 1 and not both 0. */
function offsetBit(dx: number, dy: number): JoinMask {
  if (!Number.isInteger(dx) || !Number.isInteger(dy) || Math.abs(dx) > 1 || Math.abs(dy) > 1) return 0;
  return OFFSET_BITS[(dy + 1) * 3 + (dx + 1)]!;
}

/** The join directions `catalogId`'s fences can make: the sides alone, or every direction. */
const reachOf = (catalogId: string): JoinMask => (joinsSidesOnly(getCatalogItem(catalogId)) ? SIDE_JOINS : ~0);

/** Each preview's added fences by anchor (`anchorKey`), built the first time a fence reads it, so a
 *  fence looks up only the nine anchors around its own. */
const addedByAnchor = new WeakMap<JoinPreview, Map<string, PlacedObject[]>>();

const anchorKey = (x: number, y: number): string => `${x},${y}`;

/** The fences `preview` adds whose anchor lies within one whole cell of `at`'s on each axis. */
function addedAround(preview: JoinPreview, at: PlacedObject): PlacedObject[] {
  let index = addedByAnchor.get(preview);
  if (!index) {
    index = new Map();
    for (const o of preview.added) {
      const key = anchorKey(o.position.x, o.position.y);
      const there = index.get(key);
      if (there) there.push(o);
      else index.set(key, [o]);
    }
    addedByAnchor.set(preview, index);
  }
  const out: PlacedObject[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) out.push(...index.get(anchorKey(at.position.x + dx, at.position.y + dy)) ?? []);
  }
  return out;
}

/** Every standing object whose anchor lies within one cell of `at`'s on each axis, `at` among them
 *  when it stands. */
const objectsAround = (state: GridState, at: PlacedObject): PlacedObject[] =>
  entriesCovering(getObjectIndex(state), { x: at.position.x - 1, y: at.position.y - 1, w: 3, h: 3 }).map((e) => e.obj);

/** The directions in which `obj` joins a fence of its own item on its layer, with `preview` applied;
 *  0 for an item that joins nothing. Every neighbour counts here, before a joined side hides the
 *  corners beside it. */
export function fenceJoins(state: GridState, obj: PlacedObject, preview?: JoinPreview): JoinMask {
  if (!joinsSameItem(getCatalogItem(obj.catalogId))) return 0;
  const layer = objectElevation(state, obj);
  const reach = reachOf(obj.catalogId);
  let mask = 0;
  const consider = (other: PlacedObject): void => {
    if (other.id === obj.id || other.catalogId !== obj.catalogId) return;
    const bit = offsetBit(other.position.x - obj.position.x, other.position.y - obj.position.y) & reach;
    if (bit && !(mask & bit) && objectElevation(state, other) === layer) mask |= bit;
  };
  for (const other of objectsAround(state, obj)) if (!preview?.removedIds.has(other.id)) consider(other);
  if (preview) for (const other of addedAround(preview, obj)) consider(other);
  return mask;
}

/** The pose `obj` draws in, with `preview` applied; null for an item that joins nothing. */
export function fencePoseOf(state: GridState, obj: PlacedObject, preview?: JoinPreview): FencePose | null {
  if (!joinsSameItem(getCatalogItem(obj.catalogId))) return null;
  return fencePose(fenceJoins(state, obj, preview), obj.rotation);
}

/** The ids of the standing fences of `at`'s item one whole cell from its anchor in a direction it
 *  joins, on any layer: the fences whose shape may change when `at` lands, leaves or moves. `at` need
 *  not stand on the map. */
export function joinNeighbourIds(state: GridState, at: PlacedObject): string[] {
  if (!joinsSameItem(getCatalogItem(at.catalogId))) return [];
  const reach = reachOf(at.catalogId);
  return objectsAround(state, at)
    .filter((o) => o.id !== at.id && o.catalogId === at.catalogId
      && (offsetBit(o.position.x - at.position.x, o.position.y - at.position.y) & reach) !== 0)
    .map((o) => o.id);
}
