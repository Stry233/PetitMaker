/** Cut corners where a cliff meets water, as the 3D view meshes them: every step along a cut is closed
 *  by the ground that stands there, and a pool's basin follows the pool's own outline. The terrain of
 *  each case is what the editor's automatic trim leaves after painting it. */
import { describe, expect, it } from 'vitest';
import { buildTerrainMeshes } from '../../../../_support/terrain-meshes';
import { stepFaults, stepLines, terrainOf } from '../../../../_support/terrain-walls';
import { createDefaultRegistry } from '../../../../../rules/index';

const CASES: Record<string, string[]> = {
  // A plateau on layer 2 over a terrace on layer 1: each cut water cell at the cliff's foot is filled at its corner by the cliff.
  'a bevelled cliff of one layer down a diagonal, a pool at its foot': [
    'M2[se/s/s/s] M2 M2 M2 M2[s/sw/s/s] M1 M1 M1 M1',
    'M2 M2 M2 M2[s/s/s/nw] W1[se/s/s/s] W1 W1[s/sw/s/nw] M1 M1',
    'M2 M2 M2[s/s/s/nw] W1[se/s/s/s] W1 W1[s/s/s/nw] M1[se/s/s/s] M1 M1',
    'M2 M2[s/s/s/nw] W1[se/s/s/s] W1 W1[s/s/s/nw] M1[se/s/s/s] M1 M1 M1',
    'M2[s/s/ne/s] W1[se/s/s/s] W1 W1[s/s/s/nw] M1[se/s/s/s] M1 M1 M1 M1',
    'M1 W1 W1[s/s/s/nw] M1[se/s/s/s] M1 M1 M1 M1 M1',
    'M1 W1[s/s/ne/nw] M1[se/s/s/s] M1 M1 M1 M1 M1 M1',
    'M1 M1 M1 M1 M1 M1 M1 M1 M1',
  ],
  'the same cliff with rounded corners': [
    'M2[f/s/s/s] M2 M2 M2 M2[s/f/s/s] M1 M1 M1 M1',
    'M2 M2 M2 M2[s/s/s/f] W1[f/s/s/s] W1 W1[s/f/s/f] M1 M1',
    'M2 M2 M2[s/s/s/f] W1[f/s/s/s] W1 W1[s/s/s/f] M1[f/s/s/s] M1 M1',
    'M2 M2[s/s/s/f] W1[f/s/s/s] W1 W1[s/s/s/f] M1[f/s/s/s] M1 M1 M1',
    'M2[s/s/f/s] W1[f/s/s/s] W1 W1[s/s/s/f] M1[f/s/s/s] M1 M1 M1 M1',
    'M1 W1 W1[s/s/s/f] M1[f/s/s/s] M1 M1 M1 M1 M1',
    'M1 W1[s/s/f/f] M1[f/s/s/s] M1 M1 M1 M1 M1 M1',
    'M1 M1 M1 M1 M1 M1 M1 M1 M1',
  ],
  'a bevelled cliff of two layers over the pool': [
    'M3[se/s/s/s] M3 M3 M3 M3[s/sw/s/s] M1 M1 M1 M1',
    'M3 M3 M3 M3[s/s/s/nw] W1[se/s/s/s] W1 W1[s/sw/s/nw] M1 M1',
    'M3 M3 M3[s/s/s/nw] W1[se/s/s/s] W1 W1[s/s/s/nw] M1[se/s/s/s] M1 M1',
    'M3 M3[s/s/s/nw] W1[se/s/s/s] W1 W1[s/s/s/nw] M1[se/s/s/s] M1 M1 M1',
    'M3[s/s/ne/s] W1[se/s/s/s] W1 W1[s/s/s/nw] M1[se/s/s/s] M1 M1 M1 M1',
    'M1 W1 W1[s/s/s/nw] M1[se/s/s/s] M1 M1 M1 M1 M1',
    'M1 W1[s/s/ne/nw] M1[se/s/s/s] M1 M1 M1 M1 M1 M1',
    'M1 M1 M1 M1 M1 M1 M1 M1 M1',
  ],
  'a bevelled cliff over ground-level water': [
    'M1[se/s/s/s] M1 M1 M1 M1[s/sw/s/s] . . . .',
    'M1 M1 M1 M1[s/s/s/nw] W0[se/s/s/s] W0 W0[s/sw/s/nw] . .',
    'M1 M1 M1[s/s/s/nw] W0[se/s/s/s] W0 W0[s/s/s/nw] N0[se/s/s/s] . .',
    'M1 M1[s/s/s/nw] W0[se/s/s/s] W0 W0[s/s/s/nw] N0[se/s/s/s] . . .',
    'M1[s/s/ne/s] W0[se/s/s/s] W0 W0[s/s/s/nw] N0[se/s/s/s] . . . .',
    '. W0 W0[s/s/s/nw] N0[se/s/s/s] . . . . .',
    '. W0[s/s/ne/nw] N0[se/s/s/s] . . . . . .',
    '. . . . . . . . .',
  ],
  'a bevelled cliff over a pool whose own corners are square': [
    'M2[se/s/s/s] M2 M2 M2 M2[s/sw/s/s] M1 M1 M1 M1',
    'M2 M2 M2 M2[s/s/s/nw] W1 W1 W1 M1 M1',
    'M2 M2 M2[s/s/s/nw] W1 W1 W1 M1 M1 M1',
    'M2 M2[s/s/s/nw] W1 W1 W1 M1 M1 M1 M1',
    'M2[s/s/ne/s] W1 W1 W1 M1 M1 M1 M1 M1',
    'M1 W1 W1 M1 M1 M1 M1 M1 M1',
    'M1 W1 M1 M1 M1 M1 M1 M1 M1',
    'M1 M1 M1 M1 M1 M1 M1 M1 M1',
  ],
  'a pond with rounded corners in a plateau': ['M2 M2 M2 M2 M2 M2', 'M2 W2[f/s/s/s] W2 W2 W2[s/f/s/s] M2', 'M2 W2 W2 W2 W2 M2', 'M2 W2[s/s/f/s] W2 W2 W2[s/s/s/f] M2', 'M2 M2 M2 M2 M2 M2'],
  'a pond with bevelled corners in a plateau': ['M2 M2 M2 M2 M2 M2', 'M2 W2[se/s/s/s] W2 W2 W2[s/sw/s/s] M2', 'M2 W2 W2 W2 W2 M2', 'M2 W2[s/s/ne/s] W2 W2 W2[s/s/s/nw] M2', 'M2 M2 M2 M2 M2 M2'],
  'a spur one cell wide into a pool, both its corners rounded': [
    'M1 M1 M1 M1 M1 M1 M1 M1',
    'M1 M2 M2 M2[s/f/s/s] M1 M1 M1 M1',
    'M1 M2 M2 M2 W1[f/s/f/s] W1 W1[s/f/s/s] M1',
    'M1 M2 M2 M2 M2 M2[s/f/s/f] W1 M1',
    'M1 M2 M2 M2 W1[f/s/f/s] W1 W1[s/s/s/f] M1',
    'M1 M2 M2 M2[s/s/s/f] M1 M1 M1 M1',
    'M1 M1 M1 M1 M1 M1 M1 M1',
  ],
  'a fillet whose base banks a pool': [
    'M2 M2 M2 M2 M1 M1 M1 M1',
    'M2 M2 M2 M2[s/s/s/nw] W1 W1 W1 M1',
    'M2 M2 M2 W1 W1 W1 M1 M1',
    'M2 M2[s/s/s/nw] M2p1[nw/s/s/s] W1 W1 M1 M1 M1',
    'M2[s/s/ne/nw] M2p1[nw/s/s/s] M1 W1 M1 M1 M1 M1',
    'M1 M1 M1 M1 M1 M1 M1 M1',
  ],
  'a cut cliff over a shelf, with no water': [
    'M2[f/s/s/s] M2 M2 M2 M2[s/f/s/f] M1 M1',
    'M2 M2 M2 M2[s/s/s/f] M2p1[f/s/s/s] M1 M1',
    'M2 M2 M2[s/s/s/f] M2p1[f/s/s/s] M1 M1 M1',
    'M2 M2[s/s/s/f] M2p1[f/s/s/s] M1 M1 M1 M1',
    'M2[s/s/f/f] M2p1[f/s/s/s] M1 M1 M1 M1 M1',
    'M1 M1 M1 M1 M1 M1 M1',
  ],
};

describe('cut corners where a cliff meets water in the 3D view', () => {
  for (const [name, rows] of Object.entries(CASES)) {
    it(`[UI-101] ${name}: every step along a cut is closed, and nothing stands where no ground does`, () => {
      const state = terrainOf(rows);
      expect(createDefaultRegistry().validatePostStroke(state).map((v) => v.message), 'the rules allow the arrangement').toEqual([]);
      expect(stepLines(state, stepFaults(buildTerrainMeshes(state)))).toEqual([]);
    });
  }
});
