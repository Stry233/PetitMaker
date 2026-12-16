/** The `surfaces` trait at the rule level: an item stands wholly on one surface it allows, the flat
 *  trait lets water through only for an item that may stand on it, and absence means ground only. */
import { describe, expect, it } from 'vitest';
import { traitPlacementRule } from '../../rules/placement/placement';
import { TerrainType, type GridState, type StandingSurface } from '../../core/model/types';
import { makeState, placeCmd, setTerrain } from '../_support/map-state';
import { __setCatalogItem, getCatalogItem } from '../../state/catalog/catalog';
import { ItemCategory } from '../../config/catalog/categories';
import { standsOnWater } from '../../state/objects/object-geometry';
import { surfacesOf } from '../../core/model/catalog/traits';

const item = (id: string, on?: StandingSurface[]) => __setCatalogItem({
  id, category: ItemCategory.Facility, name: { en: id }, width: 1, height: 1, loadValue: 0, rotatable: false,
  placementMode: 'point', traits: [{ type: 'flat' }, ...(on ? [{ type: 'surfaces' as const, on }] : [])],
});
item('test-raft', ['water']);
item('test-boat', ['water', 'ground']);
item('test-crate');

const at = (id: string, x: number, y: number) => placeCmd({ id: 'one', catalogId: id, position: { x, y }, rotation: 0, elevation: 0 });
const refusals = (state: GridState, id: string, x: number, y: number) => traitPlacementRule.validate(at(id, x, y), state).map((e) => e.message);

/** Water at ground level over the terrain cells 2..4 by 2..4. */
function pond(state: GridState): void {
  for (let y = 2; y <= 4; y++) for (let x = 2; x <= 4; x++) setTerrain(state, x, y, TerrainType.Water, 0);
}

describe('the surfaces trait', () => {
  it('reads as ground alone on an item without it', () => {
    expect(surfacesOf(getCatalogItem('test-crate')!)).toEqual(['ground']);
    expect(surfacesOf(getCatalogItem('test-boat')!)).toEqual(['water', 'ground']);
  });

  it('stands an item that floats only on water under its whole footprint', () => {
    const state = makeState();
    pond(state);
    // A one-cell footprint at (x, y) rests on the terrain cells x..x+1 by y..y+1.
    expect(refusals(state, 'test-raft', 2, 2)).toEqual([]);
    expect(refusals(state, 'test-raft', 4, 2)).toEqual(['error.needs_water']);
    expect(refusals(state, 'test-raft', 8, 8)).toEqual(['error.needs_water']);
  });

  it('stands an item for water or ground wholly on either, never across', () => {
    const state = makeState();
    pond(state);
    expect(refusals(state, 'test-boat', 2, 2)).toEqual([]);
    expect(refusals(state, 'test-boat', 8, 8)).toEqual([]);
    const across = traitPlacementRule.validate(at('test-boat', 4, 4), state);
    expect(across.map((e) => e.message)).toEqual(['error.across_surfaces']);
    // The one water cell of the four it rests on names the crossing.
    expect(across[0]!.cells.map(({ x, y }) => ({ x, y }))).toEqual([{ x: 4, y: 4 }]);
  });

  it('keeps an item that floats off water of two layers, and every other item off water', () => {
    const state = makeState();
    pond(state);
    setTerrain(state, 3, 3, TerrainType.Water, 1);
    expect(refusals(state, 'test-boat', 2, 2)).toEqual(['error.placement_not_flat']);
    expect(refusals(state, 'test-crate', 3, 2)).toEqual(['error.placement_not_flat']);
  });

  it('says an object stands on water only where its item may and its footprint lies wholly on water', () => {
    const state = makeState();
    pond(state);
    const object = (id: string, x: number, y: number) => ({ id: 'one', catalogId: id, position: { x, y }, rotation: 0 as const, elevation: 0 });
    expect(standsOnWater(state, object('test-raft', 2, 2))).toBe(true);
    expect(standsOnWater(state, object('test-boat', 4, 3))).toBe(false);
    expect(standsOnWater(state, object('test-crate', 2, 2))).toBe(false);
  });
});
