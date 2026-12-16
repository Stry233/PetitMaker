/**
 * How the members of a join family join, read from where they stand and never stored. A member is a
 * joining fence or a fixed piece of its run; its family is the fence's item
 * (`core/model/catalog/traits.ts:joinFamily`) and its reach the directions it joins in (`joinReach`): all
 * around, along its four sides, or at the two ends of its length. Two members of one family on one
 * layer join where they meet whole, a full edge against a full edge or a corner against a corner, in
 * a direction both reach, and each then draws the shape its joins give it. A save, a share, a copy
 * and a blueprint carry plain objects, which join again wherever they land together.
 */
import type { GridState, PlacedObject } from '../../core/model/types';
import { joinFamily, joinReach } from '../../core/model/catalog/traits';
import { JOIN, fencePose, oppositeJoins, reachJoins, type FencePose, type JoinMask } from '../../core/model/catalog/fence-joins';
import { getCatalogItem } from '../catalog/catalog';
import { objectElevation, objectRect } from './object-geometry';
import { entriesCovering, getObjectIndex } from './object-index';

/** An edit not yet made, as the map would read with it: `added` stands on the map, and the objects
 *  under `removedIds` are gone from where they stood (a moved object is both). */
export interface JoinPreview {
  readonly added: readonly PlacedObject[];
  readonly removedIds: ReadonlySet<string>;
}

/** The family `obj` joins in, undefined for an object that takes no part in joins. */
const familyOf = (obj: PlacedObject): string | undefined => joinFamily(getCatalogItem(obj.catalogId));

/** The directions `obj` joins in as it stands, 0 for an object that takes no part in joins. */
function reachOf(obj: PlacedObject): JoinMask {
  const reach = joinReach(getCatalogItem(obj.catalogId));
  return reach ? reachJoins(reach, obj.rotation) : 0;
}

/** The preview of `objs` landing: each one sharing an id with an object on the map moves it, the rest
 *  are new, and the objects under `taken` leave the map (a placed group laid again under new ids).
 *  Only members of a join family count; null when none of `objs` or `taken` is one. */
export function joinPreviewOf(state: GridState, objs: readonly PlacedObject[], taken: readonly string[] = []): JoinPreview | null {
  const joins = (o: PlacedObject | undefined): o is PlacedObject => !!o && familyOf(o) !== undefined;
  const added = objs.filter(joins);
  const gone = taken.filter((id) => joins(state.objects.get(id)));
  if (added.length === 0 && gone.length === 0) return null;
  return { added, removedIds: new Set([...added.filter((o) => state.objects.has(o.id)).map((o) => o.id), ...gone]) };
}

type Rect = ReturnType<typeof objectRect>;

/** The direction from `a` to `b` when they meet whole: a side when `b` lies against that side with the
 *  same extent across it, a corner when their corners touch; 0 otherwise. */
function directionTo(a: Rect, b: Rect): JoinMask {
  const east = b.x === a.x + a.w;
  const west = b.x + b.w === a.x;
  const south = b.y === a.y + a.h;
  const north = b.y + b.h === a.y;
  if (b.y === a.y && b.h === a.h) return east ? JOIN.E : west ? JOIN.W : 0;
  if (b.x === a.x && b.w === a.w) return south ? JOIN.S : north ? JOIN.N : 0;
  if (north) return east ? JOIN.NE : west ? JOIN.NW : 0;
  if (south) return east ? JOIN.SE : west ? JOIN.SW : 0;
  return 0;
}

/** The direction in which `a` joins `b`, layers aside: they are two members of one family that meet
 *  whole in a direction both reach; 0 when they do not join. */
function joinToward(a: PlacedObject, b: PlacedObject): JoinMask {
  if (a.id === b.id) return 0;
  const family = familyOf(a);
  if (family === undefined || family !== familyOf(b)) return 0;
  const bit = directionTo(objectRect(a), objectRect(b)) & reachOf(a);
  return oppositeJoins(bit) & reachOf(b) ? bit : 0;
}

/** Each preview's added objects by the cells they stand on (`cellKey`), built the first time a member
 *  reads it, so a member looks up only the cells around its own. */
const addedByCell = new WeakMap<JoinPreview, Map<string, PlacedObject[]>>();

const cellKey = (x: number, y: number): string => `${x},${y}`;

/** The objects `preview` adds that stand within one whole cell of `at` on each axis. */
function addedAround(preview: JoinPreview, at: PlacedObject): PlacedObject[] {
  let index = addedByCell.get(preview);
  if (!index) {
    index = new Map();
    for (const o of preview.added) {
      const { x, y, w, h } = objectRect(o);
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          const key = cellKey(x + i, y + j);
          const there = index.get(key);
          if (there) there.push(o);
          else index.set(key, [o]);
        }
      }
    }
    addedByCell.set(preview, index);
  }
  const { x, y, w, h } = objectRect(at);
  const out = new Set<PlacedObject>();
  for (let j = -1; j <= h; j++) {
    for (let i = -1; i <= w; i++) for (const o of index.get(cellKey(x + i, y + j)) ?? []) out.add(o);
  }
  return [...out];
}

/** Every standing object within one cell of `at` on each axis, `at` among them when it stands. */
function objectsAround(state: GridState, at: PlacedObject): PlacedObject[] {
  const { x, y, w, h } = objectRect(at);
  return entriesCovering(getObjectIndex(state), { x: x - 1, y: y - 1, w: w + 2, h: h + 2 }).map((e) => e.obj);
}

/** The directions in which `obj` joins the members of its family around it on its layer, with
 *  `preview` applied; 0 for an object that takes no part in joins. Every neighbour counts here,
 *  before a joined side hides the corners beside it. */
export function fenceJoins(state: GridState, obj: PlacedObject, preview?: JoinPreview): JoinMask {
  if (familyOf(obj) === undefined) return 0;
  const layer = objectElevation(state, obj);
  let mask = 0;
  const consider = (other: PlacedObject): void => {
    const bit = joinToward(obj, other);
    if (bit && !(mask & bit) && objectElevation(state, other) === layer) mask |= bit;
  };
  for (const other of objectsAround(state, obj)) if (!preview?.removedIds.has(other.id)) consider(other);
  if (preview) for (const other of addedAround(preview, obj)) consider(other);
  return mask;
}

/** The pose `obj` draws in, with `preview` applied; null for an object that takes no part in joins. */
export function fencePoseOf(state: GridState, obj: PlacedObject, preview?: JoinPreview): FencePose | null {
  if (familyOf(obj) === undefined) return null;
  return fencePose(fenceJoins(state, obj, preview), obj.rotation);
}

/** The ids of the standing members that join `at` where it stands, on any layer: those whose shape
 *  may change when `at` lands, leaves or moves. `at` need not stand on the map. */
export function joinNeighbourIds(state: GridState, at: PlacedObject): string[] {
  if (familyOf(at) === undefined) return [];
  return objectsAround(state, at).filter((o) => joinToward(at, o) !== 0).map((o) => o.id);
}
