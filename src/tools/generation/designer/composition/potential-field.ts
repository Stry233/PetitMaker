/**
 * The archetype potential field: where an archetype puts a map's height, 0..1 per land cell, before
 * the plates are cut along it and read their tiers from it.
 */
import { DIR_OFFSETS } from '../../../../core/grid/directions';
import { type Rng, hash01 } from '../../../../core/base/rng';
import { clamp01, lerpClamped } from '../../../../core/base/math';
import type { Direction } from '../types';

/** Where a map's mass sits. The four wall sides and the four corners are one archetype each in the
 *  plan's vocabulary; `axis` (and `crossAxis` for a corner) says which side or corner it is. */
export type CompositionArchetype =
  | 'north-wall' | 'east-wall' | 'south-wall' | 'west-wall'
  | 'corner-highland' | 'rim' | 'distributed-massifs' | 'low-relief';

/** How far inland the raised rim starts to climb, in cells: the shore itself has no room under it to
 *  support height. */
const RIM_FOOT = 5;

/** Massifs one `distributed-massifs` map carries, and each massif's radius as a share of the
 *  planet's own radius. */
const MASSIF_COUNT = { min: 2, max: 4 } as const;
const MASSIF_RADIUS = { min: 0.22, max: 0.42 } as const;

interface FieldInput {
  archetype: CompositionArchetype;
  axis: Direction;
  crossAxis?: Direction;
  land: Uint8Array;
  W: number; H: number;
  hub: { x: number; y: number };
  coast: Int16Array;
  rng: Rng;
}

/**
 * How high the archetype wants each cell, 0..1, measured from the plaza outward (centre to rim). Zero is
 * the plaza's own ground and 1 is the composition's peak.
 */
export function potentialField(input: FieldInput): Float32Array {
  const { archetype, axis, crossAxis, land, W, H, hub, coast, rng } = input;
  const field = new Float32Array(W * H);
  switch (archetype) {
    case 'rim': {
      let maxRad = 1;
      for (let i = 0; i < land.length; i++) {
        if (!land[i]) continue;
        maxRad = Math.max(maxRad, Math.hypot((i % W) - hub.x, ((i / W) | 0) - hub.y));
      }
      for (let i = 0; i < land.length; i++) {
        if (!land[i]) continue;
        const rad = Math.hypot((i % W) - hub.x, ((i / W) | 0) - hub.y) / maxRad;
        field[i] = clamp01(rad) * clamp01(coast[i]! / RIM_FOOT);
      }
      return field;
    }
    case 'distributed-massifs': {
      const centres = massifCentres(land, W, hub, rng);
      for (let i = 0; i < land.length; i++) {
        if (!land[i]) continue;
        const x = i % W, y = (i / W) | 0;
        let best = 0;
        for (const c of centres) best = Math.max(best, clamp01(1 - Math.hypot(x - c.x, y - c.y) / c.radius));
        field[i] = best;
      }
      return field;
    }
    default: {
      // A wall, a corner or a low-relief planet: one axis, or two multiplied into a quadrant.
      const along = axisPotential(land, W, H, hub, axis);
      if (!crossAxis) return along;
      const across = axisPotential(land, W, H, hub, crossAxis);
      for (let i = 0; i < field.length; i++) field[i] = Math.sqrt(along[i]! * across[i]!);
      return field;
    }
  }
}

/** How far along `dir` a cell stands from the plaza, as a share of the farthest land cell in that
 *  direction. Zero on the plaza's other side: a wall rises on one side and the rest stays low. */
function axisPotential(land: Uint8Array, W: number, H: number, hub: { x: number; y: number }, dir: Direction): Float32Array {
  const step = DIR_OFFSETS[dir];
  const proj = (x: number, y: number): number => (x - hub.x) * step.dx + (y - hub.y) * step.dy;
  let reach = 1;
  for (let i = 0; i < land.length; i++) {
    if (!land[i]) continue;
    reach = Math.max(reach, proj(i % W, (i / W) | 0));
  }
  const field = new Float32Array(W * H);
  for (let i = 0; i < land.length; i++) {
    if (!land[i]) continue;
    field[i] = clamp01(proj(i % W, (i / W) | 0) / reach);
  }
  return field;
}

/** Massif centres, spread by farthest-point sampling over the land the plaza does not sit on. */
function massifCentres(
  land: Uint8Array, W: number, hub: { x: number; y: number }, rng: Rng,
): { x: number; y: number; radius: number }[] {
  let maxRad = 1;
  const candidates: number[] = [];
  for (let i = 0; i < land.length; i++) {
    if (!land[i]) continue;
    const d = Math.hypot((i % W) - hub.x, ((i / W) | 0) - hub.y);
    maxRad = Math.max(maxRad, d);
    candidates.push(i);
  }
  const count = MASSIF_COUNT.min + rng.int(MASSIF_COUNT.max - MASSIF_COUNT.min + 1);
  const chosen: { x: number; y: number; radius: number }[] = [];
  const taken: { x: number; y: number }[] = [{ x: hub.x, y: hub.y }];
  for (let k = 0; k < count; k++) {
    let best = -1, bestScore = -1;
    for (const i of candidates) {
      const x = i % W, y = (i / W) | 0;
      let near = Infinity;
      for (const t of taken) near = Math.min(near, Math.hypot(x - t.x, y - t.y));
      // A seeded tilt on the farthest-point pick, so two maps with the same planet do not put their
      // massifs in the same places.
      const score = near * (0.75 + 0.5 * hash01(k, i));
      if (score > bestScore) { bestScore = score; best = i; }
    }
    if (best < 0) break;
    const x = best % W, y = (best / W) | 0;
    taken.push({ x, y });
    chosen.push({ x, y, radius: maxRad * lerpClamped(MASSIF_RADIUS.min, MASSIF_RADIUS.max, rng.float()) });
  }
  return chosen;
}
