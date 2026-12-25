import { describe, it, expect } from 'vitest';
import { computeLockedCorners } from '../../../../core/domain/edge-cut/trim-lock';
import { TerrainType } from '../../../../core/model/types';
import { makeState, setTerrain } from '../../../_support/map-state';

/** Waterfall-frame: a cap mountain flanking a waterfall face keeps its corner at the fall's lip
 *  square, and its flow-side corner away from the water stays free. */
describe('waterfall-side corner locking', () => {
  function waterfallSouth() {
    const state = makeState(12, 12);
    // water at (5,5) elev 1 flowing south ((5,6) is ground), capped E/W at exactly elev 1
    setTerrain(state, 5, 5, TerrainType.Water, 1);
    setTerrain(state, 4, 5, TerrainType.Mountain, 1);
    setTerrain(state, 6, 5, TerrainType.Mountain, 1);
    // backdrop so the water isn't floating context-wise (not required by trim-lock)
    setTerrain(state, 5, 4, TerrainType.Mountain, 1);
    return state;
  }

  it('locks each cap’s corner at the lip and leaves its outer flow-side corner free', () => {
    const state = waterfallSouth();
    const west = computeLockedCorners(state, 4, 5);
    const east = computeLockedCorners(state, 6, 5);
    // corner order [TL, TR, BL, BR]; south side = BL(2), BR(3)
    expect([west[2], west[3]]).toEqual([false, true]);
    expect([east[2], east[3]]).toEqual([true, false]);
  });

  it('locks the lip corner even where the fall lands in water on its other edge', () => {
    // The bank lock frees a corner with water on both edges; the lip still stays square.
    const state = waterfallSouth();
    for (const x of [4, 5, 6]) setTerrain(state, x, 6, TerrainType.Water, 0);
    const west = computeLockedCorners(state, 4, 5);
    expect(west[3]).toBe(true);
  });

  it('locks the falling water whole where its back wall is one cell wide: no corner of the face cell is cuttable', () => {
    // The corners away from the flow meet the back wall and a cap, and lower ground on the diagonal:
    // a cut there would round the back of the fall against ground the water does not meet.
    const state = waterfallSouth();
    const lip = computeLockedCorners(state, 5, 5);
    expect(lip).toEqual([true, true, true, true]);
  });

  /** A mountain eight by three, one layer high, with water two cells wide and one deep in the
   *  middle of its lower edge, falling off that edge. */
  function fallInMountainEdge() {
    const state = makeState(14, 10);
    for (let y = 2; y <= 4; y++) for (let x = 2; x <= 9; x++) setTerrain(state, x, y, TerrainType.Mountain, 1);
    setTerrain(state, 5, 4, TerrainType.Water, 1);
    setTerrain(state, 6, 4, TerrainType.Water, 1);
    return state;
  }

  it('frees a fall cell\'s inner corner where it meets three mountain cells of the water\'s level, and keeps its lip', () => {
    const state = fallInMountainEdge();
    // corner order [TL, TR, BL, BR]: the left cell's inner corner is its top left, the right cell's its top right.
    expect(computeLockedCorners(state, 5, 4)).toEqual([false, true, true, true]);
    expect(computeLockedCorners(state, 6, 4)).toEqual([true, false, true, true]);
  });

  it('frees both inner corners of a fall one cell wide', () => {
    const state = fallInMountainEdge();
    setTerrain(state, 6, 4, TerrainType.Mountain, 1);
    expect(computeLockedCorners(state, 5, 4)).toEqual([false, false, true, true]);
  });

  it('keeps a fall cell\'s inner corner square under a back wall taller than the water', () => {
    const state = fallInMountainEdge();
    for (let x = 2; x <= 9; x++) setTerrain(state, x, 3, TerrainType.Mountain, 2);
    expect(computeLockedCorners(state, 5, 4)).toEqual([true, true, true, true]);
    expect(computeLockedCorners(state, 6, 4)).toEqual([true, true, true, true]);
  });

  it('keeps a fall cell\'s inner corner square where the diagonal cell is not mountain of the water\'s level', () => {
    const lower = fallInMountainEdge();
    setTerrain(lower, 4, 3, TerrainType.Mountain, 0);
    expect(computeLockedCorners(lower, 5, 4)[0], 'ground on the diagonal').toBe(true);
    const higher = fallInMountainEdge();
    setTerrain(higher, 4, 3, TerrainType.Mountain, 2);
    expect(computeLockedCorners(higher, 5, 4)[0], 'a taller block on the diagonal').toBe(true);
  });

  it('an elevated pool with no face still rounds against its rim', () => {
    // A rimmed pool: water at 1 enclosed by mountain@1 on all sides. No drop → no face → the
    // ordinary geometry stands, and the pool's corners against the rim stay free.
    const state = makeState(12, 12);
    setTerrain(state, 5, 5, TerrainType.Water, 1);
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      setTerrain(state, 5 + dx, 5 + dy, TerrainType.Mountain, 1);
    }
    const locked = computeLockedCorners(state, 5, 5);
    expect(locked).toEqual([false, false, false, false]);
  });

  it('a plain mountain beside non-waterfall water keeps its ground-side corners free', () => {
    const state = makeState(12, 12);
    // ground-level lake: not a waterfall (no lower neighbor face)
    setTerrain(state, 5, 5, TerrainType.Water, 0);
    setTerrain(state, 4, 5, TerrainType.Mountain, 1);
    const locked = computeLockedCorners(state, 4, 5);
    // BL corner (away from the water) stays cuttable
    expect(locked[2]).toBe(false);
  });
});
