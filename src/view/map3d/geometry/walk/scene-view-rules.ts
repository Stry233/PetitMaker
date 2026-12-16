/**
 * Where the photo, play and build cameras stand about a place, and where a change of view lands:
 * a walking view opened from a view no character stands in lands in the open (`landEntry`), and
 * one opened from the other walking view keeps its place (`settleEntry`). Engine-free, so the
 * rules test headlessly.
 *
 * Bearings are angles about the vertical from +Z: a camera at bearing `yaw` from a place stands
 * toward (sin yaw, cos yaw) from it and looks back the other way.
 */
import { clamp } from '../../../../core/base/math';
import { CHARACTER, SCENE_VIEWS } from '../../../../core/game/profile';
import { LENS_RANGE } from '../../../../state/display/scene-view';
import type { Place, WalkWorld } from './walk';
import { withinRect, type GroundRect } from './walk-deck';

/** An upright box in world units: an object's footprint from its lowest point to its highest. */
export interface WorldBox extends GroundRect { readonly minY: number; readonly maxY: number }

const RAD = Math.PI / 180;
/** World units the play camera keeps clear of a cliff or a large object on its line to the place. */
const CLEAR = 0.3;
/** World units the camera keeps over the level its place is on. */
export const FLOOR_CLEAR = 0.05;
/** How far along the line from the place low ground never blocks. */
const BESIDE = 1.5;
/** Spacing of the samples along the line from the place to the camera. */
const ARM_STEP = 0.25;
/** A large object, which the play camera does not stand behind: at least this tall and this wide, in cells. */
const LARGE = { height: 1.5, area: 4 };
/** The share of its distance the play camera must have behind a place to start there, the cells
 *  the photo camera must see clear ahead, and the step bearings are tried in. */
const ENTRY = { room: 0.85, clear: 2, turn: Math.PI / 12 };

/** Whether `box` is large enough to push the play camera in. */
export const isLarge = (box: WorldBox): boolean =>
  box.maxY - box.minY >= LARGE.height && (box.maxX - box.minX) * (box.maxZ - box.minZ) >= LARGE.area;

/** The photo lens's field of view at `lens` (half to double), in degrees. */
export function lensFov(lens: number): number {
  const { half, plain, double } = SCENE_VIEWS.photo.fov;
  const k = Math.log2(clamp(lens, LENS_RANGE.least, LENS_RANGE.most));
  return k < 0 ? plain + (half - plain) * -k : plain + (double - plain) * k;
}

/** Where the play camera stands about the point it looks at, for where it rides its curve
 *  (-1 the lowest place, 0 the place it rests at, 1 the highest): how far out, and its angle up
 *  from level in degrees. One smooth curve passes through the three places. */
export function playOrbit(ride: number): { reach: number; pitch: number } {
  const { aim, low, rest, high } = SCENE_VIEWS.play;
  const through = (a: number, b: number, c: number): number => b + ((c - a) / 2) * ride + ((c + a) / 2 - b) * ride * ride;
  const up = through(low.up, rest.up, high.up) - aim, back = through(low.back, rest.back, high.back);
  return { reach: Math.hypot(up, back), pitch: Math.atan2(up, back) / RAD };
}

/** The unit vector from a place toward a camera at bearing `yaw` and `pitch` degrees up from level. */
export function towardCamera(yaw: number, pitch: number): { x: number; y: number; z: number } {
  const p = pitch * RAD;
  return { x: Math.sin(yaw) * Math.cos(p), y: Math.sin(p), z: Math.cos(yaw) * Math.cos(p) };
}

/** The play camera's arm: the point it looks at, the unit direction from there to the camera and
 *  its full length. `roofs` also counts what the large object the place stands on draws overhead,
 *  which the view asks as it opens and not while it follows a walk. */
interface CameraArm { pivot: Place; dir: { x: number; y: number; z: number }; reach: number; roofs?: boolean }

/**
 * The share (0 to 1) of its reach the play camera can stand out along its arm before a
 * cliff or a large object comes between it and the place. Ground above the standing level is a
 * cliff and keeps the camera clear of it; the level stood on only stops a camera that would go
 * under it, and never beside the place itself, where a bank a step higher is not in the way. A
 * large object stops the camera where it would stand in or under what the object draws (a
 * model is empty inside, so its roof is what says so), and not over the open part of its
 * footprint, as the paving of a plaza is. The object the place itself stands on is asked only as
 * a view opens: a walk may carry the camera under its eave, where what is near the lens gives
 * way instead.
 */
export function cameraRoom(world: WalkWorld, large: readonly WorldBox[], arm: CameraArm, standY: number): number {
  const { pivot, dir, reach, roofs } = arm;
  if (reach <= 0) return 1;
  const steps = Math.ceil(reach / ARM_STEP);
  const stoodOn = large.filter((b) => withinRect(b, pivot.x, pivot.z));
  for (let i = 1; i <= steps; i++) {
    const far = (reach * i) / steps;
    const x = pivot.x + dir.x * far, y = pivot.y + dir.y * far, z = pivot.z + dir.z * far;
    const ground = world.groundAt(x, z)?.h ?? -Infinity;
    const cliff = ground > standY + 0.5;
    const blocked = (!(far < BESIDE && !cliff) && y < ground + (cliff ? CLEAR : FLOOR_CLEAR))
      || (large.some((b) => (roofs || !stoodOn.includes(b)) && withinRect(b, x, z) && y < b.maxY + CLEAR) && world.roofed(x, z, y - CLEAR));
    if (blocked) return Math.max(0.08, (i - 1) / steps);
  }
  return 1;
}

/** How much of its resting distance the play camera has behind a character at `at`, at bearing
 *  `yaw`, as the view opens. */
function playRoom(world: WalkWorld, large: readonly WorldBox[], at: Place, yaw: number): number {
  const { reach, pitch } = playOrbit(0);
  return cameraRoom(world, large, { pivot: { x: at.x, y: at.y + SCENE_VIEWS.play.aim, z: at.z }, dir: towardCamera(yaw, pitch), reach, roofs: true }, at.y);
}

/** How far the photo camera at `at`, its bearing `yaw`, sees ahead before a cliff or something
 *  drawn at the lens's height, looking as far as `reach` (a little past what an entry needs);
 *  Infinity where it is clear. */
function sightAhead(world: WalkWorld, at: Place, yaw: number, reach = ENTRY.clear + 0.5): number {
  const eye = at.y + SCENE_VIEWS.photo.eye;
  for (let s = 0.25; s <= reach; s += 0.25) {
    const x = at.x - Math.sin(yaw) * s, z = at.z - Math.cos(yaw) * s;
    const ground = world.groundAt(x, z);
    if (!ground || ground.h > eye - 0.2 || world.drawnBetween(x, z, eye - 0.3, eye + 0.3)) return s;
  }
  return Infinity;
}

/** The bearing nearest `yaw` at which a walking view may open at `at`: the play camera has its
 *  room behind, or the photo camera sees clear ahead; null where no bearing has. */
function clearBearing(world: WalkWorld, large: readonly WorldBox[], view: 'photo' | 'play', at: Place, yaw: number): number | null {
  const fits = (bearing: number): boolean =>
    (view === 'play' ? playRoom(world, large, at, bearing) >= ENTRY.room : sightAhead(world, at, bearing) >= ENTRY.clear);
  if (fits(yaw)) return yaw;
  for (let k = 1; k <= Math.PI / ENTRY.turn; k++) for (const side of [1, -1]) if (fits(yaw + side * k * ENTRY.turn)) return yaw + side * k * ENTRY.turn;
  return null;
}

/**
 * Where a walking view starts from a place a character already stands at, so it never starts
 * against a wall, by the least change from the place and bearing asked: the bearing nearest the
 * one asked that is clear; and only where no bearing is, the nearest place to stand that has one.
 */
export function settleEntry(world: WalkWorld, large: readonly WorldBox[], view: 'photo' | 'play', at: Place, yaw: number): { at: Place; yaw: number } {
  const here = clearBearing(world, large, view, at, yaw);
  if (here !== null) return { at, yaw: here };
  for (const there of world.standsNear(at.x, at.z)) {
    const bearing = clearBearing(world, large, view, there, yaw);
    if (bearing !== null) return { at: there, yaw: bearing };
  }
  return { at, yaw };
}

/**
 * The bearing a walking view opens on at `at` where the view it comes from says nothing of where
 * to look: the one about which the lens's height is clear the farthest, as far as counts, across
 * a picture's width (the bearing and two steps to either side), and among equals the nearest to
 * `yaw`; in the play view only a bearing its camera has room behind. `yaw` itself where nothing
 * is clear.
 */
export function openBearing(world: WalkWorld, large: readonly WorldBox[], view: 'photo' | 'play', at: Place, yaw: number): number {
  const { sight } = SCENE_VIEWS.landing;
  const steps = Math.round((2 * Math.PI) / ENTRY.turn);
  const seen = Array.from({ length: steps }, (_, i) => Math.min(sight, sightAhead(world, at, yaw + i * ENTRY.turn, sight)));
  const across = (i: number): number => Math.min(...[-2, -1, 0, 1, 2].map((d) => seen[(i + d + steps) % steps]!));
  let best = yaw, far = 0;
  for (let k = 0; k <= steps / 2; k++) {
    for (const side of k === 0 || k === steps / 2 ? [1] : [1, -1]) {
      const bearing = yaw + side * k * ENTRY.turn;
      if (view === 'play' && playRoom(world, large, at, bearing) < ENTRY.room) continue;
      const open = across((side * k + steps) % steps);
      if (open > far + 1e-6) { far = open; best = bearing; }
    }
  }
  return best;
}

/** How far apart the rings a clearing is measured on lie, and the samples along one, in cells. */
const RING = { apart: 0.5, gap: 0.75 };

/**
 * How wide a clearing the place `at` stands in, in cells, up to the widest that counts: the
 * radius round it within which the floor stays within a step of its own and nothing drawn stands
 * in a body's way, so no wall, cliff, drop, water, object or edge of the map.
 */
export function clearingAt(world: WalkWorld, at: Place): number {
  const most = SCENE_VIEWS.landing.clearing;
  for (let r = RING.apart; r <= most + 1e-6; r += RING.apart) {
    const points = Math.max(8, Math.round((2 * Math.PI * r) / RING.gap));
    for (let i = 0; i < points; i++) {
      const a = (i * 2 * Math.PI) / points, x = at.x + Math.cos(a) * r, z = at.z + Math.sin(a) * r;
      const floor = world.floorFrom(x, z, at.y);
      if (!floor || Math.abs(floor.y - at.y) > CHARACTER.step || world.blocked(x, z, floor.y)) return r - RING.apart;
    }
  }
  return most;
}

/** The whole-cell steps from a place within the landing's reach, the nearest first. */
const LANDING_STEPS: ReadonlyArray<readonly [number, number]> = (() => {
  const { seek } = SCENE_VIEWS.landing, steps: Array<readonly [number, number]> = [];
  for (let dz = -seek; dz <= seek; dz++) for (let dx = -seek; dx <= seek; dx++) steps.push([dx, dz]);
  return steps.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
})();

/**
 * Where a walking view lands that comes from a view no character stands in: the most open place
 * near the place `near` with a clear bearing, the bearing nearest `yaw`. The places a body can stand
 * a whole cell apart round the one asked are compared by the clearing each stands in
 * (`clearingAt`), the nearest winning among equals, so open ground asked for is kept as it is
 * and a place among trees or under a cliff gives way to the clearing beside it. Where none of
 * them can be stood on, the nearest place that can (`settleEntry`).
 */
export function landEntry(world: WalkWorld, large: readonly WorldBox[], view: 'photo' | 'play', near: { x: number; z: number }, yaw: number): { at: Place; yaw: number } {
  const { x, z } = near;
  const others: Array<{ at: Place; open: number; far: number }> = [];
  for (const [dx, dz] of LANDING_STEPS) {
    const floor = world.standFresh(x + dx, z + dz);
    if (!floor) continue;
    const at = { x: x + dx, y: floor.y, z: z + dz }, open = clearingAt(world, at);
    if (open < SCENE_VIEWS.landing.clearing) { others.push({ at, open, far: Math.hypot(dx, dz) }); continue; }
    // As open as counts and the nearest such: nothing farther does better.
    const bearing = clearBearing(world, large, view, at, yaw);
    if (bearing !== null) return { at, yaw: bearing };
  }
  others.sort((a, b) => b.open - a.open || a.far - b.far);
  for (const { at } of others) {
    const bearing = clearBearing(world, large, view, at, yaw);
    if (bearing !== null) return { at, yaw: bearing };
  }
  return settleEntry(world, large, view, world.nearestStand(x, z), yaw);
}

/** How far a walk of `ms` milliseconds goes, in cells. */
export const walkedIn = (ms: number): number => (CHARACTER.walkSpeed * ms) / 1000;
