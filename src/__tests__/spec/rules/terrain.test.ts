/** How high mountain may stand and what it must stand on. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { rect, TerrainType, world, type SpecWorld } from '../_world';
import { build, placed, run } from './_rules';
import type { MacroCoord } from '../../../core/model/types';
import { trimRoadCommand, trimTerrainCommand } from '../../../core/model/command-build';

const M = TerrainType.Mountain;

/** The square of cells within `r` of `c`. */
const around = (c: MacroCoord, r: number): MacroCoord[] => rect({ x: c.x - r, y: c.y - r }, 2 * r + 1, 2 * r + 1);

/** A stepped hill whose single top cell `c` stands at `top` (at most nine): every block on a full
 *  three-by-three base within three levels below it. */
function hill(w: SpecWorld, c: MacroCoord, top: number): void {
  for (let e = 1; e <= top; e++) build(w, [around(c, e <= 3 ? 2 : e <= 6 ? 1 : 0), M, e]);
}

describe('mountain height and support', () => {
  spec('V-MTN-01', 'takes mountain up to nine levels over the ground and refuses a tenth', () => {
    const w = world();
    const c = w.openGround(5, 5);
    const top = { x: c.x + 2, y: c.y + 2 };
    hill(w, top, 9);
    expect(w.terrainAt(top)).toEqual({ type: M, elevation: 9 });
    const before = w.fingerprint();
    expect(w.stroke([top], M, 10).refusedBy).toContain('V-MTN-01');
    expect(w.fingerprint()).toBe(before);
  });

  spec('V-MTN-02', 'refuses a block with nothing beneath it and takes the same block on a column', () => {
    const w = world();
    const c = w.openGround(3, 3);
    const before = w.fingerprint();
    expect(w.stroke([c], M, 2).refusedBy).toContain('V-MTN-02');
    expect(w.fingerprint()).toBe(before);
    expect(w.stroke([c], M, 1).ok).toBe(true);
    expect(w.stroke([c], M, 2).ok).toBe(true);
    expect(w.terrainAt(c)).toEqual({ type: M, elevation: 2 });
  });

  spec('V-MTN-03', 'lets a lone column stand three levels up and refuses a fourth without a base', () => {
    const w = world();
    const c = w.openGround(5, 5);
    build(w, [[c], M, 1], [[c], M, 2], [[c], M, 3]);
    expect(w.terrainAt(c)).toEqual({ type: M, elevation: 3 });
    const before = w.fingerprint();
    expect(w.stroke([c], M, 4).refusedBy).toContain('V-MTN-03');
    expect(w.fingerprint()).toBe(before);
  });

  spec('V-MTN-03', 'takes a fourth level on a full three-by-three base and refuses one with a corner missing', () => {
    const w = world();
    const c = w.openGround(5, 5);
    const center = { x: c.x + 2, y: c.y + 2 };
    const base = around(center, 1);
    build(w, [base.filter((b) => b.x !== center.x - 1 || b.y !== center.y - 1), M, 1], [[center], M, 2], [[center], M, 3]);
    const before = w.fingerprint();
    expect(w.stroke([center], M, 4).refusedBy).toContain('V-MTN-03');
    expect(w.fingerprint()).toBe(before);
    build(w, [[{ x: center.x - 1, y: center.y - 1 }], M, 1]);
    expect(w.stroke([center], M, 4).ok).toBe(true);
  });

  spec('V-MTN-03', 'counts a base only within three levels below the block', () => {
    const w = world();
    const c = w.openGround(5, 5);
    const center = { x: c.x + 2, y: c.y + 2 };
    build(w, [around(center, 1), M, 1], [[center], M, 2], [[center], M, 3], [[center], M, 4]);
    const before = w.fingerprint();
    expect(w.stroke([center], M, 5).refusedBy).toContain('V-MTN-03');
    expect(w.fingerprint()).toBe(before);
    build(w, [around(center, 1).filter((b) => b.x !== center.x || b.y !== center.y), M, 2]);
    expect(w.stroke([center], M, 5).ok).toBe(true);
  });
});

describe('corner cuts', () => {
  spec('V-CUT-01', 'refuses a cut that parts a block from the block beside it and takes the same cut on a block standing alone', () => {
    const w = world();
    const c = w.openGround(6, 3);
    const alone = { x: c.x + 4, y: c.y + 1 };
    build(w, [rect({ x: c.x, y: c.y + 1 }, 2, 1), M, 1], [[alone], M, 1]);
    // Both corners of the east side cut away, on the west block of the pair and on the lone block.
    const before = w.fingerprint();
    expect(run(w, trimTerrainCommand(c.x, c.y + 1, ['square', 'tri-SW', 'square', 'tri-NW'])).refusedBy).toEqual(['V-CUT-01']);
    expect(w.fingerprint()).toBe(before);
    expect(run(w, trimTerrainCommand(alone.x, alone.y, ['square', 'tri-SW', 'square', 'tri-NW'])).ok).toBe(true);
    // One of the two corners keeps half the shared edge.
    expect(run(w, trimTerrainCommand(c.x, c.y + 1, ['square', 'tri-SW', 'square', 'square'])).ok).toBe(true);
  });

  spec('V-CUT-01', 'refuses a cut on a road joined on opposite sides and takes one far corner round on the road at the end of the row', () => {
    const w = world();
    const c = w.openGround(5, 3);
    const roads = [0, 1, 2].map((i) => placed(w, 'path-overgrown-dirt', c.x + 1 + i, c.y + 1));
    const before = w.fingerprint();
    expect(run(w, trimRoadCommand(roads[1]!, c.x + 2, c.y + 1, ['square', 'square', 'square', 'fan'])).refusedBy).toEqual(['V-CUT-01']);
    expect(run(w, trimRoadCommand(roads[2]!, c.x + 3, c.y + 1, ['square', 'fan', 'square', 'fan'])).refusedBy, 'both far corners').toEqual(['V-CUT-01']);
    expect(run(w, trimRoadCommand(roads[2]!, c.x + 3, c.y + 1, ['tri-SE', 'tri-SE', 'square', 'square'])).refusedBy, 'a straight cut').toEqual(['V-CUT-01']);
    expect(w.fingerprint()).toBe(before);
    expect(run(w, trimRoadCommand(roads[2]!, c.x + 3, c.y + 1, ['square', 'fan', 'square', 'square'])).ok).toBe(true);
  });

  spec('V-CUT-01', 'refuses any cut on a road standing alone and takes a round or a straight cut at the outer corner of a corner tile', () => {
    const w = world();
    const c = w.openGround(6, 4);
    const lone = placed(w, 'path-overgrown-dirt', c.x, c.y);
    const before = w.fingerprint();
    for (const cut of [['square', 'square', 'square', 'fan'], ['square', 'fan', 'square', 'square'], ['tri-SE', 'tri-SE', 'square', 'square'], ['square', 'square', 'tri-NE', 'tri-NE']] as const) {
      expect(run(w, trimRoadCommand(lone, c.x, c.y, [...cut])).refusedBy, cut.join()).toEqual(['V-CUT-01']);
    }
    expect(w.fingerprint()).toBe(before);
    // A corner tile joined on its west and its north: its outer corner is the lower right.
    const bend = [[3, 2], [2, 2], [3, 1]].map(([dx, dy]) => placed(w, 'path-overgrown-dirt', c.x + dx!, c.y + dy!))[0]!;
    expect(run(w, trimRoadCommand(bend, c.x + 3, c.y + 2, ['square', 'square', 'square', 'fan'])).ok, 'round').toBe(true);
    expect(run(w, trimRoadCommand(bend, c.x + 3, c.y + 2, ['square', 'square', 'tri-NE', 'tri-NE'])).ok, 'straight').toBe(true);
    expect(run(w, trimRoadCommand(bend, c.x + 3, c.y + 2, ['square', 'fan', 'square', 'square'])).refusedBy, 'a corner on a joined side').toEqual(['V-CUT-01']);
  });
});
