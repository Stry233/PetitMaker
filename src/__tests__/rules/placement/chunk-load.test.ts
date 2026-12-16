import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { chunkLoadViolations, chunkLoadRule } from '../../../rules/placement/chunk-load';
import { CommandType, type PlacedObject, type PlaceObjectCommand } from '../../../core/model/types';
import type { GridState } from '../../../core/model/types';
import { ItemCategory } from '../../../config/catalog/categories';
import { chunkKey } from '../../../core/grid/rect';
import { makeRng, type Rng } from '../../../core/base/rng';
import { getCatalogItem, __setCatalogItem } from '../../../state/catalog/catalog';
import { getPlacedObjectSize } from '../../../state/objects/object-geometry';
import { makeState } from '../../_support/map-state';
import { runs } from '../../_support/property';
import { CHUNK_LOAD_LIMIT, CHUNK_SIZE } from '../../../core/game/profile';

function obj(id: string, x: number, y: number, catalogId = 'flower-protea'): PlacedObject {
  return { id, catalogId, position: { x, y }, rotation: 0, elevation: 0 };
}

describe('chunkLoadViolations (footprint-aware enforcement logic)', () => {
  it('allows a candidate exactly at the limit, rejects one over it', () => {
    const state = makeState(20, 20);
    expect(chunkLoadViolations(state, obj('c', 0, 0), 10_000)).toHaveLength(0);
    expect(chunkLoadViolations(state, obj('c', 0, 0), 10_001)).toHaveLength(1);
  });

  it('reports the limit as a message param', () => {
    const [violation] = chunkLoadViolations(makeState(20, 20), obj('c', 0, 0), CHUNK_LOAD_LIMIT + 1);
    expect(violation?.messageParams).toEqual({ max: CHUNK_LOAD_LIMIT });
  });

  it('sums load from objects already in the same chunk', () => {
    const state = makeState(20, 20);
    state.objects.set('e', obj('e', 0, 0));
    expect(getCatalogItem('flower-protea')!.loadValue).toBeGreaterThan(0);
    // existing load plus a candidate at the limit in the same chunk exceeds it
    expect(chunkLoadViolations(state, obj('c', 1, 1), 10_000)).toHaveLength(1);
  });

  it('does not count objects in a different chunk', () => {
    const state = makeState(40, 40);
    state.objects.set('e', obj('e', 0, 0)); // chunk (0,0)
    // chunk (1,1) has separate accounting, so a full-limit candidate fits
    expect(chunkLoadViolations(state, obj('c', 20, 20), 10_000)).toHaveLength(0);
  });

  it('uses the template origin for both existing objects and candidate footprints', () => {
    const state = makeState(40, 40);
    state.template.chunkGrid = { origin: { x: -15, y: -23 }, columns: 13, rows: 12 };
    state.objects.set('e', obj('e', 16, 24));
    expect(chunkLoadViolations(state, obj('c', 17, 25), 10_000)).toHaveLength(0);
    expect(chunkLoadViolations(state, obj('c', 1, 9), 10_000)).toHaveLength(1);
    // A quarter of the straddler stands in each of four chunks: only the one holding `e` goes over.
    const straddling = { ...obj('c', 16.5, 24.5), width: 1, height: 1 };
    expect(chunkLoadViolations(state, straddling, 4 * 10_000)).toHaveLength(1);
    expect(chunkLoadViolations(state, obj('e', 16, 24), 10_000)).toHaveLength(0);
  });

  it('uses catalog prices and honors the map enforcement switch', () => {
    const state = makeState(20, 20);
    for (let i = 0; i < CHUNK_LOAD_LIMIT / getCatalogItem('flower-protea')!.loadValue; i++) {
      state.objects.set(`existing-${i}`, obj(`existing-${i}`, i % 10, Math.floor(i / 10)));
    }
    const cmd: PlaceObjectCommand = {
      type: CommandType.PlaceObject,       object: obj('candidate', 12, 12),
    };
    expect(chunkLoadRule.validate(cmd, state)).toHaveLength(1);
    state.ignoreChunkLoad = true;
    expect(chunkLoadRule.validate(cmd, state)).toHaveLength(0);
    state.ignoreChunkLoad = false;
    expect(chunkLoadRule.validate(cmd, state)).toHaveLength(1);
    expect(chunkLoadRule.validate({ ...cmd, object: obj('unknown', 12, 12, 'facility-station') }, state)).toHaveLength(0);
  });

  it('permits a neutral replacement on an overloaded imported map', () => {
    const state = makeState(20, 20);
    for (let i = 0; i < 120; i++) state.objects.set(`existing-${i}`, obj(`existing-${i}`, 1, 1));
    expect(chunkLoadViolations(state, obj('existing-0', 2, 2), getCatalogItem('flower-protea')!.loadValue)).toHaveLength(0);
  });
});

const CATALOG_ID = 'flower-daisy'; // 1x1, load 100

function scatterObjects(count: number, mapSize: number, rng: Rng): GridState {
  const state = makeState(mapSize, mapSize);
  for (let i = 0; i < count; i++) {
    state.objects.set(`obj-${i}`, obj(`obj-${i}`, rng.int(mapSize), rng.int(mapSize), CATALOG_ID));
  }
  return state;
}

/** A naive per-chunk load tally, independent of the code under test: every other object's loadValue
 *  summed into each chunk its footprint touches, compared against CHUNK_LOAD_LIMIT. */
function naiveVerdict(state: GridState, candidate: PlacedObject, loadValue: number): boolean {
  const { w, h } = getPlacedObjectSize(candidate);
  const touched = new Set<string>();
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      touched.add(chunkKey(Math.floor((candidate.position.x + dx) / CHUNK_SIZE), Math.floor((candidate.position.y + dy) / CHUNK_SIZE)));
    }
  }
  const loads = new Map<string, number>();
  for (const o of state.objects.values()) {
    if (o.id === candidate.id) continue;
    const oLoad = getCatalogItem(o.catalogId)?.loadValue ?? 0;
    const { w: ow, h: oh } = getPlacedObjectSize(o);
    for (let dy = 0; dy < oh; dy++) {
      for (let dx = 0; dx < ow; dx++) {
        const key = chunkKey(Math.floor((o.position.x + dx) / CHUNK_SIZE), Math.floor((o.position.y + dy) / CHUNK_SIZE));
        loads.set(key, (loads.get(key) ?? 0) + oLoad);
      }
    }
  }
  for (const key of touched) {
    if ((loads.get(key) ?? 0) + loadValue > CHUNK_LOAD_LIMIT) return false;
  }
  return true;
}

describe('chunkLoadViolations equivalence with the naive tally', () => {
  it('agrees with a from-scratch per-chunk tally over randomized placements', () => {
    const mapSize = 128;
    const rng = makeRng(42);
    const state = scatterObjects(600, mapSize, rng);
    // A dense cluster in chunk (0,0), 8,000 of its 10,000, so candidates there are refused at a
    // smaller load than elsewhere; the naive tally has no branch for a chunk already over the limit.
    for (let i = 0; i < 8000 / getCatalogItem(CATALOG_ID)!.loadValue; i++) {
      state.objects.set(`cluster-${i}`, obj(`cluster-${i}`, rng.int(CHUNK_SIZE), rng.int(CHUNK_SIZE), CATALOG_ID));
    }

    let sawAllowed = false;
    let sawRejected = false;
    const loads = fc.integer({ min: 0, max: 4 }).map((n) => n * 3000); // 0..12000, straddles CHUNK_LOAD_LIMIT (10000)
    fc.assert(fc.property(fc.nat({ max: mapSize - 1 }), fc.nat({ max: mapSize - 1 }), loads, (x, y, loadValue) => {
      const candidate = obj('cand', x, y, CATALOG_ID);
      const ruleAllows = chunkLoadViolations(state, candidate, loadValue).length === 0;
      expect(ruleAllows).toBe(naiveVerdict(state, candidate, loadValue));
      if (ruleAllows) sawAllowed = true; else sawRejected = true;
    }), runs(300));
    // Both verdicts occur, or the loop proved nothing.
    expect(sawAllowed).toBe(true);
    expect(sawRejected).toBe(true);
  });
});

// A 2x2 fixture for the case a 1x1 cannot reach: a footprint straddling a chunk boundary is
// charged in full to every chunk it touches, not divided among them.
const WIDE_ID = 'chunk-load-test-2x2';
__setCatalogItem({
  id: WIDE_ID, category: ItemCategory.Building, name: { en: 'Chunk Test 2x2' },
  width: 2, height: 2, loadValue: 1000, rotatable: false, placementMode: 'point',
  traits: [],
});

describe('chunkLoadViolations multi-chunk footprint', () => {
  it('shares a footprint spanning four chunks among them by the area in each', () => {
    const state = makeState(48, 48);
    // A 2x2 at (15,15) puts one cell in each of chunks (0,0), (1,0), (0,1) and (1,1).
    const existing: PlacedObject = { id: 'wide', catalogId: WIDE_ID, position: { x: 15, y: 15 }, rotation: 0, elevation: 0 };
    state.objects.set(existing.id, existing);

    const spanning = (id: string): PlacedObject => (
      { id, catalogId: WIDE_ID, position: { x: 15, y: 15 }, rotation: 0, elevation: 0 }
    );
    // A quarter of each load falls in each chunk: 250 of the existing 1000, and 250 + 39001 / 4 > 10000.
    expect(chunkLoadViolations(state, spanning('over'), 39_001)).toHaveLength(1);
    expect(chunkLoadViolations(state, spanning('under'), 38_999)).toHaveLength(0);

    const far: PlacedObject = { id: 'far', catalogId: WIDE_ID, position: { x: 32, y: 32 }, rotation: 0, elevation: 0 };
    expect(chunkLoadViolations(state, far, 9999)).toHaveLength(0);
  });
});
