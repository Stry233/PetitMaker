/** The ground beside a waterfall as the 3D view meshes it: the recess a fall stands in is closed on
 *  both sides by the flank of the mountain standing there, from the fall's foot to its top. */
import { describe, expect, it } from 'vitest';
import { buildTerrainMeshes } from '../../../../_support/terrain-meshes';
import { faultLines, terrainOf, wallFaults } from '../../../../_support/terrain-walls';
import { createDefaultRegistry } from '../../../../../rules/index';
import type { Corners } from '../../../../../core/model/types';

/** A channel on layer 3 between mountain of its height, falling south onto `landing` between `beside`. */
const fall = (landing: string, beside: string): string[] => {
  const low = `${beside} ${beside} ${beside} ${landing} ${beside} ${beside} ${beside}`;
  const front = landing.startsWith('W') && landing !== 'W0' ? low.replaceAll('W', 'M') : low;
  return ['M3 M3 M3 M3 M3 M3 M3', 'M3 M3 M3 W3 M3 M3 M3', 'M3 M3 M3 W3 M3 M3 M3', low, low, front];
};

/** Arrangements the building rules allow. */
const ALLOWED: Record<string, string[]> = {
  // The pool is a cell wider than the channel on one side, so a pool cell lies in front of the mountain beside the upper fall.
  'two falls of one layer with a wider pool between them': [
    'M3 M3 M3 M3 M3 M3 M3 M3 M3',
    'M3 M3 M3 W3 W3 M3 M3 M3 M3',
    'M3 M3 M3 W3 W3 M3 M3 M3 M3',
    'M3 M3 M3 W3 W3 M3 M3 M3 M3',
    'M2 M2 M2 W2 W2 W2 M2 M2 M2',
    'M1 W1 W1 W1 W1 W1 M1 M1 M1',
    'M1 W1 W1 W1 W1 W1 M1 M1 M1',
    'M1 M1 M1 M1 M1 M1 M1 M1 M1',
  ],
  'a fall of one layer onto water': fall('W2', 'M2'),
  'a fall of two layers onto water': fall('W1', 'M1'),
  'a fall onto a shelf': fall('M1', 'M1'),
  'a fall onto open ground': fall('.', '.'),
  'a fall into ground-level water': ['M2 M2 M2 M2 M2', 'M2 M2 W2 M2 M2', 'M2 M2 W2 M2 M2', '.  .  W0 .  .', '.  .  W0 .  .'],
  'a pool wider than its fall on both sides': [
    'M3 M3 M3 M3 M3 M3 M3', 'M3 M3 M3 W3 M3 M3 M3', 'M3 M3 M3 W3 M3 M3 M3', 'M2 M2 W2 W2 W2 M2 M2', 'M2 M2 W2 W2 W2 M2 M2', 'M2 M2 M2 M2 M2 M2 M2',
  ],
  'a second fall right below the first': [
    'M3 M3 M3 M3 M3 M3 M3', 'M3 M3 M3 W3 M3 M3 M3', 'M3 M3 M3 W3 M3 M3 M3', 'M2 M2 M2 W2 M2 M2 M2', 'M1 M1 M1 W1 M1 M1 M1', 'M1 M1 M1 W1 M1 M1 M1', 'M1 M1 M1 M1 M1 M1 M1',
  ],
  'a fall three cells wide': [
    'M3 M3 M3 M3 M3 M3 M3', 'M3 M3 W3 W3 W3 M3 M3', 'M3 M3 W3 W3 W3 M3 M3', 'M1 M1 W1 W1 W1 M1 M1', 'M1 M1 W1 W1 W1 M1 M1', 'M1 M1 M1 M1 M1 M1 M1',
  ],
};

/** Arrangements the rules refuse (the mountain beside the water is not level with it), which pour nowhere. */
const REFUSED: Record<string, string[]> = {
  'the mountain beside the water a layer higher': ['M4 M4 M4 M4 M4', 'M4 M4 W3 M4 M4', 'M4 M4 W3 M4 M4', 'M2 M2 W2 M2 M2', 'M2 M2 M2 M2 M2'],
  'the mountain beside the water a layer lower': ['M3 M3 M3 M3 M3', 'M2 M2 W3 M2 M2', 'M2 M2 W3 M2 M2', 'M2 M2 W2 M2 M2', 'M2 M2 M2 M2 M2'],
  'the mountain higher on one side only': ['M4 M4 M3 M3 M3', 'M4 M4 W3 M3 M3', 'M4 M4 W3 M3 M3', 'M1 M1 W1 M1 M1', 'M1 M1 M1 M1 M1'],
};

const broken = (rows: readonly string[]): string[] => createDefaultRegistry().validatePostStroke(terrainOf(rows)).map((v) => v.message);

describe('the ground beside a waterfall in the 3D view', () => {
  for (const [name, rows] of Object.entries(ALLOWED)) {
    it(`[UI-100] ${name}: every step is closed once, by lit ground above the water and by the basin below it`, () => {
      const state = terrainOf(rows);
      expect(broken(rows), 'the rules allow the arrangement').toEqual([]);
      expect(faultLines(wallFaults(state, buildTerrainMeshes(state)))).toEqual([]);
    });
  }

  it('[UI-100] a mountain with a cut corner beside a fall closes the fall\'s recess as a square one does', () => {
    const state = terrainOf(['M3 M3 M3', 'M3 W3 M3', 'M3 W3 M3', '.  .  .']);
    // The corners away from the water, which the rules leave free: one rounded, one bevelled.
    state.cells[5]![3]!.terrain!.corners = ['square', 'square', 'fan', 'square'] satisfies Corners;
    state.cells[5]![5]!.terrain!.corners = ['square', 'square', 'square', 'tri-NW'] satisfies Corners;
    expect(createDefaultRegistry().validatePostStroke(state).map((v) => v.message)).toEqual([]);
    expect(faultLines(wallFaults(state, buildTerrainMeshes(state)))).toEqual([]);
  });

  for (const [name, rows] of Object.entries(REFUSED)) {
    it(`${name}: no waterfall stands there, and every step is closed`, () => {
      const state = terrainOf(rows);
      expect(broken(rows)).toContain('error.water_uncapped');
      const meshes = buildTerrainMeshes(state);
      expect(meshes.fall.positions).toEqual([]);
      expect(faultLines(wallFaults(state, meshes))).toEqual([]);
    });
  }
});
