/**
 * How the 3D camera keeps above the ground: close to the ground it steepens its tilt about the orbit
 * point, and where even the steepest tilt is too low it backs out, so the view stays a bird's-eye view.
 * The floor it keeps above falls away from every piece of ground at a fixed slope, so it changes smoothly
 * as the camera moves over a cliff edge and the pose never jumps. Three-free, so it tests headlessly.
 */
import { ELEVATION_MAX } from '../../../core/game/profile';
import { layerToY } from '../geometry/coords';

/** World units (cells) the camera keeps above the ground beneath it at the least. */
export const GROUND_LIFT = 3;
/** Spacing, in world units, of the world-fixed points the floor reads the ground at. */
const SAMPLE = 0.5;
/** World units the floor falls per world unit of distance from a piece of ground. */
const SLOPE = 2;
/** Half a sample square's diagonal: the floor holds a point's full height this far from it, so the
 *  nearest point always counts in full. */
const HOLD = SAMPLE * Math.SQRT1_2;
/** How far the floor reads the ground, in world units: past it a piece of ground could not raise the
 *  floor over the ground under the camera, which is never below a layer under the slab. */
const REACH = (layerToY(ELEVATION_MAX) + 1) / SLOPE + HOLD + SAMPLE;
/** The highest ground can stand, in world units. */
const TOP = layerToY(ELEVATION_MAX);

/** The ground's drawn height at world (x, z), in world units. */
type HeightAt = (x: number, z: number) => number;

/** A camera about its orbit point in three's spherical terms: `phi` from straight up, `theta` about
 *  the vertical from +Z, `radius` the distance. */
interface OrbitPose { theta: number; phi: number; radius: number }

/** The floor the camera keeps above at world (x, z): the highest of the world-fixed ground points near
 *  it, each lowered by `SLOPE` per unit of distance past `HOLD`. It is continuous in (x, z) and no lower
 *  than the nearest point's ground. */
function groundFloor(heightAt: HeightAt, x: number, z: number): number {
  let floor = -Infinity;
  const i0 = Math.ceil((x - REACH) / SAMPLE), i1 = Math.floor((x + REACH) / SAMPLE);
  const j0 = Math.ceil((z - REACH) / SAMPLE), j1 = Math.floor((z + REACH) / SAMPLE);
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    const px = i * SAMPLE, pz = j * SAMPLE, d = Math.hypot(px - x, pz - z);
    if (d <= REACH) floor = Math.max(floor, heightAt(px, pz) - SLOPE * Math.max(0, d - HOLD));
  }
  return floor;
}

/**
 * The pose shown for the pose the user asked for, `want`, about the orbit point `target`: the same
 * when it stands `GROUND_LIFT` over the floor, else tilted steeper at the same distance, else at the
 * steepest tilt `minPolar` and further out, never past `maxRadius`.
 */
export function liftOrbit(
  target: { x: number; y: number; z: number },
  want: OrbitPose,
  heightAt: HeightAt,
  limits: { minPolar: number; maxRadius: number },
): OrbitPose {
  if (target.y + want.radius * Math.cos(want.phi) >= TOP + GROUND_LIFT) return want;
  let floor = -Infinity;
  let pose = want;
  // The floor under the asked pose, then under the steeper one it gives, which stands nearer the target.
  for (let pass = 0; pass < 2; pass++) {
    const across = pose.radius * Math.sin(pose.phi);
    floor = Math.max(floor, groundFloor(heightAt, target.x + across * Math.sin(want.theta), target.z + across * Math.cos(want.theta)));
    pose = solve(want, floor + GROUND_LIFT - target.y, limits);
  }
  return pose;
}

/** The pose nearest `want` whose camera stands `rise` over the target. */
function solve(want: OrbitPose, rise: number, { minPolar, maxRadius }: { minPolar: number; maxRadius: number }): OrbitPose {
  if (want.radius * Math.cos(want.phi) >= rise) return want;
  if (want.radius * Math.cos(minPolar) >= rise) return { theta: want.theta, phi: Math.acos(rise / want.radius), radius: want.radius };
  return { theta: want.theta, phi: minPolar, radius: Math.min(maxRadius, rise / Math.cos(minPolar)) };
}
