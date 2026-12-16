/**
 * The 3D camera's near plane, moved out each frame as far as the view allows.
 *
 * A depth buffer spends its steps by 1 / depth, so the world distance one step spans at depth `z` is
 * about `z * z / (near * steps)`: with the near plane half a cell out, two faces a fiftieth of a cell
 * apart share one step from about three hundred cells away and swap as the camera moves. Everything
 * the view draws lies under a ceiling, so a camera above it sees nothing nearer than where its
 * steepest ray meets that ceiling, and the near plane can stand there.
 */

/** The near plane while the camera stands among what it draws, in world units: the proximity fade
 *  has dissolved every object nearer than this, and the ground clearance keeps the ground away. */
export const NEAR_AMONG = 0.5;

/** The share (0 to 1) of the nearest depth the view can show that the near plane takes. */
const NEAR_SHARE = 0.8;

/** The near plane never passes this share (0 to 1) of the far plane. */
const NEAR_FAR_SHARE = 0.25;

/**
 * How far the view's steepest ray drops per unit of view depth, in world units: `world` is the
 * camera's world matrix (column-major, as three stores it), `tanX` and `tanY` the tangents of half
 * its horizontal and vertical field of view. Zero or less when no ray of the view goes down.
 */
export function steepestDrop(world: ArrayLike<number>, tanX: number, tanY: number): number {
  return world[9]! + tanX * Math.abs(world[1]!) + tanY * Math.abs(world[5]!);
}

/**
 * The near plane for a camera `clearance` world units above everything the view draws, whose
 * steepest ray drops `drop` per unit of view depth (`steepestDrop`): no point under the ceiling
 * shows at a view depth under `clearance / drop`.
 */
export function nearPlaneOver(clearance: number, drop: number, far: number): number {
  if (!(clearance > 0) || !(drop > 0)) return NEAR_AMONG;
  return Math.max(NEAR_AMONG, Math.min(far * NEAR_FAR_SHARE, clearance / drop * NEAR_SHARE));
}
