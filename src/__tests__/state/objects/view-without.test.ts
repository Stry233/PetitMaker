/**
 * A probe of a map with some objects taken off (`viewWithout`) is how the load repair and the hand
 * repair judge a coating under solids and a group's move. Its object index and map statistics must
 * read exactly as the same map built without those objects, and probing must leave the map it was
 * taken from reading as it did.
 */
import { describe, expect, it } from 'vitest';
import { bumpCellsVersion, bumpObjectsVersion, getCell } from '../../../core/model/grid-model';
import { TerrainType, type GridState, type PlacedObject } from '../../../core/model/types';
import { viewWithout } from '../../../state/objects/view-without';
import { getMapStats } from '../../../state/map/map-stats';
import { getObjectIndex, type ObjectIndexEntry } from '../../../state/objects/object-index';
import { makeState } from '../../_support/map-state';

const KINDS = ['tree-apple', 'path-overgrown-dirt', 'bridge-plank'] as const;

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function scatter(state: GridState, random: () => number, count: number, prefix: string): PlacedObject[] {
  const objs = Array.from({ length: count }, (_, i): PlacedObject => ({
    id: `${prefix}${i}`, catalogId: KINDS[Math.floor(random() * KINDS.length)]!,
    position: { x: Math.floor(random() * 38), y: Math.floor(random() * 38) }, rotation: 0, elevation: 0,
  }));
  for (const o of objs) state.objects.set(o.id, o);
  bumpObjectsVersion(state, { added: objs });
  return objs;
}

const ids = (entries: readonly ObjectIndexEntry[]) => entries.map((e) => e.obj.id);
const buckets = (m: ReadonlyMap<string, readonly ObjectIndexEntry[]>) => Object.fromEntries([...m].map(([k, v]) => [k, ids(v)]).sort());

/** What the index and the statistics answer for `state`, in a form two builds can be compared by. */
function reading(state: GridState) {
  const index = getObjectIndex(state);
  const stats = getMapStats(state);
  return {
    entries: ids(index.entries),
    byCell: buckets(index.byCell),
    byChunk: buckets(index.byChunk),
    byId: [...index.byId.keys()].sort(),
    roads: Object.fromEntries([...index.roadByCell].map(([k, o]) => [k, o.id]).sort()),
    counts: Object.fromEntries([...index.countByCatalog].sort()),
    chunks: Object.fromEntries([...stats.chunks].map(([k, c]) => [k, { ...c }]).sort()),
    objectsByLayer: [...stats.objectsByLayer],
    cellsByLayer: [...stats.cellsByLayer],
    maxElevation: stats.maxElevation,
  };
}

/** The same map as a fresh build: its own objects Map and state, so nothing cached serves it. */
const rebuilt = (state: GridState): GridState => ({ ...state, objects: new Map(state.objects), objectsDelta: undefined });

describe('a map seen without some of its objects', () => {
  it('reads as that map built without them, and leaves the map it was taken from as it was', () => {
    const random = rng(20261204);
    for (let round = 0; round < 40; round++) {
      const state = makeState(40, 40);
      const cell = getCell(state.cells, 5, 5)!;
      cell.terrain = { type: TerrainType.Mountain, elevation: 2 };
      bumpCellsVersion(state);
      const placed = scatter(state, random, 30 + Math.floor(random() * 60), 'o');
      const before = reading(state);
      const members = placed.filter(() => random() < 0.15);
      // A member the map no longer holds is passed over, as the repair's lists may name one.
      const view = viewWithout(state, [...members, { ...placed[0]!, id: 'gone' }]);
      expect(reading(view)).toEqual(reading(rebuilt(view)));
      expect(reading(state)).toEqual(before);

      // A probe read again after the map it was taken from changed still reads as itself.
      const probe = viewWithout(state, members);
      reading(probe);
      scatter(state, random, 3, 'p');
      getObjectIndex(state);
      getMapStats(state);
      expect(reading(probe)).toEqual(reading(rebuilt(probe)));

      // The view and the map each go on to change on their own.
      scatter(view, random, 5, 'v');
      expect(reading(view)).toEqual(reading(rebuilt(view)));
      const extra = scatter(state, random, 5, 'm');
      expect(reading(state)).toEqual(reading(rebuilt(state)));
      expect(reading(state).entries.slice(-5)).toEqual(extra.map((o) => o.id));
      expect(reading(viewWithout(state, members))).toEqual(reading(rebuilt(viewWithout(state, members))));
    }
  });
});
