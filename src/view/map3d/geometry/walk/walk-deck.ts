/**
 * A crossing (a bridge, a ramp, a stair) as a walking body reads it: a plain deck. One smooth line
 * of heights along its run, as wide as its footprint, with walls down its two long sides. Its
 * rails, posts and treads are never read; a stair is its slope and an arch stays an arch.
 */
import { clamp } from '../../../../core/base/math';

/** A rectangle of the ground in world units: what an object's footprint covers. */
export interface GroundRect { readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number }

/** Whether world (x, z) lies inside `rect`, or within `margin` of it. */
export const withinRect = (rect: GroundRect, x: number, z: number, margin = 0): boolean =>
  x > rect.minX - margin && x < rect.maxX + margin && z > rect.minZ - margin && z < rect.maxZ + margin;

/** A crossing's footprint on the ground, and which way it runs. */
export interface DeckFootprint extends GroundRect {
  /** Whether it runs along world X; else along Z. */
  readonly alongX: boolean;
}

export interface Deck extends DeckFootprint {
  /** Where the run starts, on the deck's middle line, and how long and half how wide it is. */
  readonly x0: number; readonly z0: number; readonly len: number; readonly half: number;
  /** The deck's height at stations `len / (profile.length - 1)` apart along the run. */
  readonly profile: readonly number[];
}

/** Spacing of a deck's stations along its run, how far over the last station the next may stand,
 *  and how many stations either way its line is averaged over. */
const STATION = 0.2;
const RISE = 0.45;
const SMOOTH = 3;
/** How far past each end the ground is read that the deck's ends are set on. */
const END_REACH = 0.5;

/**
 * The deck of a crossing: the top of what its model draws down the middle of its width, taken
 * station by station from one end (at each, the highest top that is not far over the one before,
 * so an arch over the deck is not the deck), smoothed, and set on the ground at its two ends.
 * `topsAt` gives the tops of the crossing's model at a world point; `dryGroundAt` the ground's
 * height there, or null over water and off the map. A crossing with no model is a straight line
 * between the ground at its ends.
 */
export function deckOf(fp: DeckFootprint, topsAt: (x: number, z: number) => number[], dryGroundAt: (x: number, z: number) => number | null): Deck {
  const len = fp.alongX ? fp.maxX - fp.minX : fp.maxZ - fp.minZ, half = (fp.alongX ? fp.maxZ - fp.minZ : fp.maxX - fp.minX) / 2;
  const x0 = fp.alongX ? fp.minX : (fp.minX + fp.maxX) / 2, z0 = fp.alongX ? (fp.minZ + fp.maxZ) / 2 : fp.minZ;
  const at = (s: number, lat: number): [number, number] => (fp.alongX ? [x0 + s, z0 + lat] : [x0 + lat, z0 + s]);
  const from = dryGroundAt(...at(-END_REACH, 0)), to = dryGroundAt(...at(len + END_REACH, 0));
  const n = Math.max(2, Math.round(len / STATION));
  const start = from ?? to ?? 0, end = to ?? from ?? 0;
  const line = (i: number): number => start + (end - start) * (i / n);
  let prev = start, found = 0;
  const raw = Array.from({ length: n + 1 }, (_, i) => {
    const s = (i * len) / n;
    const tops = [-0.3, -0.15, 0, 0.15, 0.3].map((share) => {
      let best = -Infinity;
      for (const y of topsAt(...at(s, share * half * 2))) if (y <= prev + RISE && y > best) best = y;
      return best;
    }).filter((y) => y > -Infinity).sort((a, b) => a - b);
    // Where the ground under the crossing stands higher than its model (a ramp's head let into a
    // terrace), the ground is the deck there.
    const under = dryGroundAt(...at(s, 0)) ?? -Infinity;
    if (!tops.length) return (prev = Math.max(prev, line(i), under));
    found++;
    return (prev = Math.max(tops[tops.length >> 1]!, under <= prev + RISE ? under : -Infinity));
  });
  let profile = found ? raw : raw.map((_, i) => line(i));
  const pin = (heights: number[]): void => {
    if (from !== null && Math.abs(heights[0]! - from) <= 1) heights[0] = from;
    if (to !== null && Math.abs(heights[n]! - to) <= 1) heights[n] = to;
  };
  // Averaged over a cell and a half, then once more lightly; the ends stay on the ground.
  for (const reach of [SMOOTH, 1]) {
    pin(profile);
    const before = profile;
    profile = before.map((_, i) => {
      let sum = 0;
      for (let k = -reach; k <= reach; k++) sum += before[clamp(i + k, 0, n)]!;
      return sum / (reach * 2 + 1);
    });
  }
  pin(profile);
  return { ...fp, x0, z0, len, half, profile };
}

/** Where world (x, z) lies on a deck: how far along its run and how far off its middle line. */
export function alongDeck(deck: Deck, x: number, z: number): { s: number; lat: number } {
  return deck.alongX ? { s: x - deck.x0, lat: z - deck.z0 } : { s: z - deck.z0, lat: x - deck.x0 };
}

/** The deck's height at world (x, z), read off its line, or null where its footprint does not hold the point. */
export function deckHeightAt(deck: Deck, x: number, z: number): number | null {
  const { s, lat } = alongDeck(deck, x, z);
  if (s < 0 || s > deck.len || Math.abs(lat) > deck.half) return null;
  const f = (s / deck.len) * (deck.profile.length - 1), i = Math.min(deck.profile.length - 2, Math.floor(f));
  return deck.profile[i]! + (deck.profile[i + 1]! - deck.profile[i]!) * (f - i);
}
