/**
 * The photo, play and build views on the 3D scene's camera. The photo and play views walk a
 * character over the map (`geometry/walk/walk.ts`), the way the held keys and the touch stick ask
 * (`interaction/walk-intent.ts`); the build view looks down from far at a place a drag slides. The
 * free view's camera is kept aside while one of the three is on: this class then owns the camera
 * and the orbit controls rest. It hears no input of its own: the shared gestures reach it through
 * its camera verbs, and the pointer through `verbs.walk`.
 *
 * Where a view lands, by one rule: you stand at the place the view you leave was looking at, and
 * you look the way it was looking. Into a walking view from the free or the build view that place
 * is the most open one near the ground under the middle of the picture, and never one that starts
 * against a wall (`geometry/walk/scene-view-rules.ts:landEntry`); while nothing has moved the free
 * camera since the map was framed, the picture's middle says nothing of where the visitor wants
 * to stand, and the view lands on the map's anchor landmark instead, where the map lays one,
 * looking the way that is clear the farthest (`openBearing`).
 * Between the two walking views the place and the heading stay (`settleEntry`). Back in the free
 * or the build view the camera looks at the place stood on, from the same bearing.
 */
import * as THREE from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { clamp } from '../../../core/base/math';
import { CHARACTER, SCENE_VIEWS } from '../../../core/game/profile';
import { isMotionReduced } from '../../../platform/channels/motion-state';
import { onOverlayChange } from '../../../platform/channels/overlay-state';
import { viewportRect } from '../../../platform/device/viewport/viewport-space';
import { LENS_RANGE, lensStep, walksMap, type SceneView } from '../../../state/display/scene-view';
import type { ViewCamera, WalkVerbs } from '../../../tools/pointer/runtime';
import { onWalkIntent, walkIntent } from '../../interaction/walk-intent';
import { animConfig, easeInOut } from '../../shared/motion/anim-config';
import { TURN_RAD_PER_PX, TURN_STEP_PX, ZOOM_STEP } from '../../shared/viewport/view-constants';
import type { ProximityFade } from '../draw/proximity-fade';
import { FLOOR_CLEAR, cameraRoom, landEntry, lensFov, openBearing, playOrbit, settleEntry, towardCamera, walkedIn, type WorldBox } from '../geometry/walk/scene-view-rules';
import type { Place, WalkWorld } from '../geometry/walk/walk';
import { TeleportAim } from './scene-view-aim';
import { StandingMark, arrivalRing, freeMark } from './scene-view-marks';
import { screenRay } from './screen-ray';

/** What the views read from the scene that holds them. */
interface SceneViewsHost {
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  scene: THREE.Scene;
  dom: HTMLElement;
  /** How the scene's objects give way near the camera. */
  fade: ProximityFade;
  /** The walking world of the map as it stands now. */
  world(): WalkWorld;
  /** The placed objects large enough to stand between the play camera and the character. */
  largeBoxes(): readonly WorldBox[];
  /** The ground point a world ray meets, or null in the sky. */
  pickGround(origin: THREE.Vector3, dir: THREE.Vector3): Place | null;
  /** The height of the map's highest ground, which the build view's plane lies at. */
  highestGround(): number;
  /** Half the map's width and depth in world units, which bound the place the build view looks at. */
  halfExtent(): { x: number; z: number };
  viewHeight(): number;
  requestRender(): void;
  /** Ends whatever the free camera was doing (fly-in, glide, inertia) where it stands. */
  settleFree(): void;
  /** Whether nothing has moved the free camera since the map was framed or Fit view was last asked. */
  freeFramed(): boolean;
  /** The views set the free camera down over a place of their own. */
  freeMoved(): void;
  /** The middle of the landmark the map's template lays as its anchor, or null on a map without one. */
  anchorPlace(): { x: number; z: number } | null;
  /** The bearing the free camera's Fit view returns to. */
  framedBearing(): number;
  /** Asks for the frozen shadow map again: the standing mark casts a shadow and moves. */
  recastShadows(): void;
  /** Tells the store the lens a wheel or a pinch set. */
  lensChanged(lens: number): void;
}

interface Pose { pos: THREE.Vector3; look: THREE.Vector3; fov: number }

const RAD = Math.PI / 180;
const MOTION = animConfig.sceneView;
/** Screen px of vertical drag that carry the play camera from its resting place to its lowest or highest. */
const RIDE_PX = 220;
/** Radians the taken mouse turns a walking view per px it moves, and the px of its vertical
 *  travel that carry the play camera from its resting place to its lowest or highest. */
const LOOK_RAD_PER_PX = 0.0025;
const LOOK_RIDE_PX = 420;
/** How high a move between views rises over the straight line, as a share of its length and at
 *  the most, and how clear of the ground it passes it keeps. */
const TRAVEL = { liftShare: 0.18, liftMost: 10, clear: 1.2 };
/** How near the lens a thing dissolves in the photo and the play view: where it begins and where it is gone. */
const PHOTO_FADE = { end: 0.55, start: 1 };
const PLAY_FADE = { end: 1.2, start: 2.2 };
/** Where up the picture a key's teleport first aims in the play view, whose middle is the character. */
const PLAY_AIM_UP = 0.36;

const vec = (p: { x: number; y: number; z: number }): THREE.Vector3 => new THREE.Vector3(p.x, p.y, p.z);
/** The shorter way round from angle `from` to angle `to`. */
const turnTo = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));

export class SceneViews {
  private view: SceneView = 'free';
  private lens = 1;
  private readonly stand = new THREE.Vector3();
  /** The bearing of the camera from the standing place, and the pitch and distance a drag asks;
   *  the `Shown` values follow them. */
  private yaw = 0;
  private yawShown = 0;
  /** Where the play camera rides its curve: -1 the lowest place, 0 where it rests, 1 the highest. */
  private ride = 0;
  private rideShown = 0;
  private photoPitch = 0;
  private buildPitch = 0;
  private pitchShown = 0;
  private buildDist = 0;
  private buildDistShown = 0;
  private lensShown = 1;
  /** The share of its reach the play camera stands out at, which follows the room it has. */
  private armShown = 1;
  /** The build view's plane as shown, which follows the map's highest ground. */
  private planeShown = 0;
  /** The height the camera's rule stands on, which follows the floor under the character. */
  private groundShown = 0;
  /** The way the character faces (the way it last walked), and the way its wedge is drawn. */
  private heading = 0;
  private headingShown = 0;
  private free: { pos: THREE.Vector3; tgt: THREE.Vector3; fov: number } | null = null;
  private tween: { t0: number; ms: number; from: Pose; lift: number } | null = null;
  /** A change of level in flight, and a flight between two places (a jump over water, a teleport). */
  private hop: { from: number; to: number; t0: number } | null = null;
  private leap: { from: THREE.Vector3; to: THREE.Vector3; t0: number; ms: number; rise: number } | null = null;
  private lastTick = 0;
  /** Whether the place looked at is still the one the map was framed on: the free camera stood
   *  as framed when the view left it, and nothing has moved the build view since. */
  private unmoved = false;
  private pulseAt = 0;
  private markAt = '';
  private readonly mark = new StandingMark(false);
  private readonly pulse = arrivalRing();
  private readonly aim: TeleportAim;
  private readonly stops: Array<() => void>;

  /** The camera verbs while one of the three views owns the camera. */
  readonly verbs: ViewCamera;

  constructor(private readonly host: SceneViewsHost) {
    host.scene.add(this.mark.root, this.pulse);
    this.aim = new TeleportAim({
      scene: host.scene,
      world: () => host.world(),
      groundUnder: (x, y) => {
        const ray = screenRay(host.camera, x, y, viewportRect(host.dom)).ray;
        return host.pickGround(ray.origin, ray.direction);
      },
      feet: () => ({ x: this.stand.x, y: this.groundShown, z: this.stand.z }),
      looking: () => this.yawShown + Math.PI,
      ahead: () => {
        const rect = viewportRect(host.dom);
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height * (this.view === 'play' ? PLAY_AIM_UP : 0.5) };
      },
      arc: () => SCENE_VIEWS[this.view === 'play' ? 'play' : 'photo'].arc,
      eye: () => host.camera.position,
      go: (to) => this.startLeap(to, MOTION.teleportMs, 0),
      requestRender: host.requestRender,
    });
    // What the hand asks is read on the next frame; a window that opens takes the aim down.
    this.stops = [onWalkIntent(host.requestRender), onOverlayChange((open) => { if (open) this.aim.drop(); })];
    const walk: WalkVerbs = {
      look: (dx, dy) => this.look(dx, dy),
      point: (x, y) => this.aim.point(x, y),
      aimAt: (x, y) => this.aim.finger(x, y),
      aimEnd: (go) => this.aim.end(go),
    };
    const walking = (): boolean => walksMap(this.view);
    this.verbs = {
      // A drag slides the place under the build view, turns the play view, and in the photo view
      // carries the picture with the finger.
      pan: (dx, dy) => {
        if (this.view === 'build') this.slide(dx, dy);
        else if (this.view === 'photo') this.turn(-dx, -dy);
        else this.turn(dx, dy);
      },
      orbit: (dx, dy) => this.turn(dx, dy),
      orbitTwist: (rad) => this.twist(rad),
      turnStep: (dir) => this.turn(dir * TURN_STEP_PX, 0),
      zoomStep: (dir) => this.zoom(ZOOM_STEP.notch.map3d ** dir),
      zoomBy: (factor) => this.zoom(factor),
      // A zoom button: the next lens step that way in a walking view, a step of distance in the build view.
      zoomStepAnimated: (dir) => {
        if (walksMap(this.view)) this.changeLens(lensStep(this.lens, dir));
        else this.zoom(ZOOM_STEP.button ** dir);
      },
      fitToMap: () => this.straighten(),
      get walk() { return walking() ? walk : undefined; },
    };
  }

  dispose(): void {
    for (const stop of this.stops) stop();
    this.aim.dispose();
    this.mark.dispose();
    freeMark(this.pulse);
    this.host.fade.byObject();
  }

  /** Whether this class owns the camera now: in one of the three views, or on the way back to the free one. */
  owns(): boolean {
    return this.view !== 'free' || this.tween !== null;
  }

  /** The walking views' lens, as the store holds it. */
  setLens(lens: number): void {
    if (this.lens === lens) return;
    this.lens = lens;
    this.host.requestRender();
  }

  // ── Changing view ──────────────────────────────────────────────────────────

  setView(next: SceneView): void {
    if (next === this.view) return;
    const { camera, controls } = this.host;
    const from = this.currentPose();
    if (this.view === 'free' && !this.tween) {
      this.host.settleFree();
      this.unmoved = this.host.freeFramed();
      this.free = { pos: camera.position.clone(), tgt: controls.target.clone(), fov: camera.fov };
      const t = controls.target;
      this.yaw = this.yawShown = Math.atan2(camera.position.x - t.x, camera.position.z - t.z);
      this.heading = this.headingShown = this.yaw + Math.PI;
      // The ground under the middle of the picture, or under the orbit point where the middle is sky.
      const mid = this.host.pickGround(camera.position, camera.getWorldDirection(new THREE.Vector3())) ?? { x: t.x, z: t.z };
      const half = this.host.halfExtent();
      this.stand.set(clamp(mid.x, -half.x, half.x), 0, clamp(mid.z, -half.z, half.z));
      this.planeShown = this.host.highestGround();
    }
    this.hop = this.leap = null;
    this.aim.drop();
    const walked = walksMap(this.view);
    this.view = next;
    const world = this.host.world();
    if (next === 'photo' || next === 'play') {
      // A character already standing keeps its place and the floor it is on; a view that comes
      // from one no character stands in lands in the open, never against a wall.
      const kept = walked ? world.standAt(this.stand.x, this.stand.z, this.stand.y) : null;
      const anchor = this.unmoved ? this.host.anchorPlace() : null;
      const start = kept
        ? settleEntry(world, this.host.largeBoxes(), next, { x: this.stand.x, y: kept.y, z: this.stand.z }, this.yaw)
        : landEntry(world, this.host.largeBoxes(), next, anchor ?? this.stand, this.yaw);
      // A camera nothing has moved says no more of where to look than of where to stand.
      if (anchor && !kept) start.yaw = openBearing(world, this.host.largeBoxes(), next, start.at, start.yaw);
      this.unmoved = false;
      this.stand.set(start.at.x, start.at.y, start.at.z);
      if (start.yaw !== this.yaw) {
        this.yaw = this.yawShown = start.yaw;
        this.heading = this.headingShown = start.yaw + Math.PI;
      }
    } else {
      this.stand.y = world.floorAt(this.stand.x, this.stand.z)?.y ?? world.groundAt(this.stand.x, this.stand.z)?.h ?? 0;
    }
    if (next === 'play') this.ride = this.rideShown = 0;
    if (next === 'photo') this.photoPitch = this.pitchShown = 0;
    if (walksMap(next)) this.lensShown = this.lens;
    if (next === 'build') {
      this.buildDist = this.buildDistShown = SCENE_VIEWS.build.distance.far;
      this.buildPitch = this.pitchShown = SCENE_VIEWS.build.pitch.least;
    }
    if (next === 'free' && this.free) {
      // The free camera at its own distance and tilt, turned to the bearing held and set over the place.
      const off = new THREE.Spherical().setFromVector3(this.free.pos.clone().sub(this.free.tgt));
      off.theta = this.yaw;
      this.free.tgt.set(this.stand.x, this.free.tgt.y, this.stand.z);
      this.free.pos.setFromSpherical(off).add(this.free.tgt);
      if (!this.unmoved) this.host.freeMoved();
    }
    this.lastTick = 0;
    this.groundShown = this.stand.y;
    this.armShown = this.armRoom();
    const to = this.goal().pos;
    const flat = Math.hypot(to.x - from.pos.x, to.z - from.pos.z);
    this.tween = {
      t0: performance.now(), from,
      ms: isMotionReduced() ? 0 : clamp(MOTION.travelMs.least + flat * MOTION.travelMs.perCell, MOTION.travelMs.least, MOTION.travelMs.most),
      lift: Math.min(flat * TRAVEL.liftShare, TRAVEL.liftMost),
    };
    this.pulseAt = 0;
    this.host.requestRender();
  }

  // ── Poses ──────────────────────────────────────────────────────────────────

  private currentPose(): Pose {
    const { camera } = this.host;
    return { pos: camera.position.clone(), look: camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(12).add(camera.position), fov: camera.fov };
  }

  /** The point the play camera looks at: a little over the standing place as shown. */
  private playPivot(): THREE.Vector3 {
    return new THREE.Vector3(this.stand.x, this.groundShown + SCENE_VIEWS.play.aim, this.stand.z);
  }

  /** The share of its reach the play camera has room for now, where a cliff or a large object
   *  stands between it and the character; all of it in any other view. */
  private armRoom(): number {
    if (this.view !== 'play') return 1;
    const { reach, pitch } = playOrbit(this.rideShown);
    return cameraRoom(this.host.world(), this.host.largeBoxes(), { pivot: this.playPivot(), dir: towardCamera(this.yawShown, pitch), reach }, this.stand.y);
  }

  /** The pose the view's rule gives for the values shown now. */
  private goal(): Pose {
    if (this.view === 'free') return { pos: this.free!.pos.clone(), look: this.free!.tgt.clone(), fov: this.free!.fov };
    if (this.view === 'play') {
      const { reach, pitch } = playOrbit(this.rideShown);
      const pivot = this.playPivot();
      const pos = pivot.clone().addScaledVector(vec(towardCamera(this.yawShown, pitch)), reach * this.armShown);
      pos.y = Math.max(pos.y, (this.host.world().groundAt(pos.x, pos.z)?.h ?? pos.y) + FLOOR_CLEAR);
      return { pos, look: pivot, fov: lensFov(this.lensShown) };
    }
    const dir = vec(towardCamera(this.yawShown, this.pitchShown));
    if (this.view === 'photo') {
      // The camera stands at the place itself and looks out along where it faces.
      const eye = new THREE.Vector3(this.stand.x, this.groundShown + SCENE_VIEWS.photo.eye, this.stand.z);
      return { pos: eye, look: eye.clone().addScaledVector(dir, -12), fov: lensFov(this.lensShown) };
    }
    // The build camera looks at one level plane for the whole map, at the height of its highest
    // ground, so sliding, turning, tilting and zooming carry it on smooth paths over every cliff.
    const pivot = new THREE.Vector3(this.stand.x, this.planeShown, this.stand.z);
    return { pos: pivot.clone().addScaledVector(dir, this.buildDistShown), look: pivot, fov: SCENE_VIEWS.build.fov };
  }

  /** One frame: walks, follows the asked values, glides between views and poses the camera.
   *  Returns whether another frame is owed. */
  tick(now: number): boolean {
    if (!this.owns()) return false;
    const dt = this.lastTick ? Math.min(100, now - this.lastTick) : 0;
    this.lastTick = now;
    const still = isMotionReduced();
    /** The share of the way a shown value closes on its asked one this frame, at time constant `ms`. */
    const share = (ms: number): number => (dt > 0 && !still ? 1 - Math.exp(-dt / ms) : 1);
    let owed = 0;
    const follow = (shown: number, asked: number, ms: number = MOTION.followMs): number => {
      const next = shown + (asked - shown) * share(ms);
      if (Math.abs(asked - next) > 1e-4) { owed++; return next; }
      return asked;
    };
    const walking = walksMap(this.view);
    // An aim owes no frame of its own: the key, the pointer and the finger each ask for theirs.
    this.aim.key(walking && !this.leap && !this.tween);
    if (this.walk(dt)) owed++;
    if (this.leap) { this.fly(now); owed++; }
    const top = this.host.highestGround();
    this.planeShown = this.view === 'build' && !this.tween ? follow(this.planeShown, top) : top;
    this.yawShown = follow(this.yawShown, this.yaw);
    const turn = turnTo(this.headingShown, this.heading);
    if (Math.abs(turn) > 1e-3) { this.headingShown += turn * share(MOTION.headingMs); owed++; }
    this.pitchShown = follow(this.pitchShown, this.view === 'photo' ? this.photoPitch : this.buildPitch);
    this.rideShown = follow(this.rideShown, this.ride);
    this.buildDistShown = follow(this.buildDistShown, this.buildDist);
    this.lensShown = follow(this.lensShown, this.lens);
    // A change of view lands on the place's own height. Within a view a slope is followed, and a
    // change of more than a step is a hop: the height glides to the new level in its own time.
    if (!this.leap) {
      const rise = this.stand.y - (this.hop ? this.hop.to : this.groundShown);
      if (this.tween || !walking) { this.hop = null; this.groundShown = this.stand.y; }
      else if (Math.abs(rise) > CHARACTER.step) this.hop = { from: this.groundShown, to: this.stand.y, t0: now };
      if (this.hop) {
        const raw = still ? 1 : Math.min(1, (now - this.hop.t0) / MOTION.hopMs);
        if (Math.abs(this.stand.y - this.hop.to) <= CHARACTER.step) this.hop.to = this.stand.y;
        this.groundShown = this.hop.from + (this.hop.to - this.hop.from) * easeInOut(raw);
        owed++;
        if (raw >= 1) this.hop = null;
      } else if (!this.tween && walking) {
        this.groundShown = follow(this.groundShown, this.stand.y);
      }
    }
    // The play camera comes in quickly where something stands in its way and goes back out slowly.
    const room = this.armRoom();
    this.armShown = follow(this.armShown, room, room < this.armShown ? MOTION.armInMs : MOTION.armOutMs);
    const goal = this.goal();
    const { camera, controls } = this.host;
    let pose = goal;
    if (this.tween) {
      const raw = this.tween.ms <= 0 ? 1 : Math.min(1, (now - this.tween.t0) / this.tween.ms);
      const e = easeInOut(raw), f = this.tween.from;
      // One move the eye can follow: it rises over the straight line and keeps clear of the ground it passes.
      const pos = f.pos.clone().lerp(goal.pos, e);
      pos.y += this.tween.lift * Math.sin(Math.PI * e);
      if (raw < 1) pos.y = Math.max(pos.y, (this.host.world().groundAt(pos.x, pos.z)?.h ?? -Infinity) + TRAVEL.clear * Math.sin(Math.PI * e));
      pose = { pos, look: f.look.clone().lerp(goal.look, e), fov: f.fov + (goal.fov - f.fov) * e };
      owed++;
      if (raw >= 1) {
        this.tween = null;
        this.pulseAt = now;
        if (this.view === 'free') {
          // The free camera takes the scene over where the move set it down.
          camera.position.copy(this.free!.pos);
          controls.target.copy(this.free!.tgt);
          camera.fov = this.free!.fov;
          camera.updateProjectionMatrix();
          camera.lookAt(controls.target);
          controls.update();
          this.pulse.visible = false;
          this.aim.draw();
          this.host.fade.byObject();
          this.placeMark();
          return false;
        }
      }
    }
    camera.position.copy(pose.pos);
    if (camera.fov !== pose.fov) { camera.fov = pose.fov; camera.updateProjectionMatrix(); }
    camera.lookAt(pose.look);
    this.placeMark();
    this.aim.draw();
    // The arrival: a ring that widens from the place and fades.
    const pulsing = this.pulseAt > 0 && now - this.pulseAt < MOTION.pulseMs && !still && this.mark.root.visible;
    this.pulse.visible = pulsing;
    if (pulsing) {
      const t = (now - this.pulseAt) / MOTION.pulseMs;
      this.pulse.position.set(this.stand.x, this.groundShown + 0.06, this.stand.z);
      this.pulse.scale.setScalar(1 + 1.6 * t);
      (this.pulse.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - t);
      owed++;
    }
    this.setFade(goal.look);
    return owed > 0;
  }

  /** How near things give way in the view that is on: the photo view dissolves only what the lens
   *  nearly touches; the play view also opens what stands between the camera and the character. */
  private setFade(look: THREE.Vector3): void {
    const { fade, camera } = this.host;
    if (this.view === 'photo') fade.atLens(PHOTO_FADE.end, PHOTO_FADE.start);
    else if (this.view === 'play') {
      camera.updateMatrixWorld();
      fade.atLens(PLAY_FADE.end, PLAY_FADE.start, look.clone().applyMatrix4(camera.matrixWorldInverse));
    } else fade.byObject();
  }

  /** The standing mark at the character's place, its foot on the floor it stands on and its wedge
   *  the way it faces. Only the play view wears it, from the start of the move there until the
   *  view is left. */
  private placeMark(): void {
    const shown = this.view === 'play';
    const y = this.groundShown;
    const at = shown ? `${this.stand.x.toFixed(3)}:${y.toFixed(3)}:${this.stand.z.toFixed(3)}` : '';
    if (at !== this.markAt) { this.markAt = at; this.host.recastShadows(); this.host.requestRender(); }
    this.mark.root.visible = shown;
    if (!shown) return;
    const world = this.host.world();
    const { x, z } = this.stand;
    this.mark.place({ x, y, z }, world.leanAt(x, z, y), this.headingShown, world.onDeck(x, z, y));
  }

  // ── Walking ────────────────────────────────────────────────────────────────

  /** One frame of the walk the hand asks for, to the right of and forward along where the camera
   *  looks, flat on the ground, at the walking speed times the pace asked (a run, a creep, a
   *  stick's push). Returns whether the character is asked to walk. */
  private walk(dt: number): boolean {
    const push = walkIntent();
    const far = Math.hypot(push.x, push.y);
    if (!walksMap(this.view) || far < 0.05) return false;
    if (this.leap || this.aim.standing() || this.tween || dt <= 0) return true;
    const fx = -Math.sin(this.yawShown), fz = -Math.cos(this.yawShown);
    const vx = (fx * push.y - fz * push.x) / far, vz = (fz * push.y + fx * push.x) / far;
    const step = this.host.world().walk({ x: this.stand.x, y: this.stand.y, z: this.stand.z }, vx, vz, walkedIn(dt) * far);
    this.stand.set(step.at.x, step.at.y, step.at.z);
    this.heading = Math.atan2(vx, vz);
    if (step.jump) {
      const across = Math.hypot(step.jump.x - step.at.x, step.jump.z - step.at.z);
      this.startLeap(step.jump, MOTION.jumpMs + across * MOTION.jumpPerCellMs, 0.8);
    }
    return true;
  }

  private startLeap(to: Place, ms: number, rise: number): void {
    const from = new THREE.Vector3(this.stand.x, this.groundShown, this.stand.z);
    this.leap = { from, to: vec(to), t0: performance.now(), ms: isMotionReduced() ? 0 : ms, rise };
    this.hop = null;
    this.host.requestRender();
  }

  /** One frame of a jump or a teleport: the place travels to its landing, rising on the way. */
  private fly(now: number): void {
    const leap = this.leap!;
    const raw = leap.ms <= 0 ? 1 : Math.min(1, (now - leap.t0) / leap.ms);
    const e = easeInOut(raw);
    this.stand.set(leap.from.x + (leap.to.x - leap.from.x) * e, leap.to.y, leap.from.z + (leap.to.z - leap.from.z) * e);
    this.groundShown = leap.from.y + (leap.to.y - leap.from.y) * e + leap.rise * 4 * raw * (1 - raw);
    if (raw >= 1) { this.leap = null; this.stand.copy(leap.to); this.groundShown = leap.to.y; this.pulseAt = now; }
  }

  // ── What the gestures ask ──────────────────────────────────────────────────

  private turn(dx: number, dy: number): void {
    this.twist(dx * TURN_RAD_PER_PX);
    const tilt = (dy * TURN_RAD_PER_PX) / RAD;
    if (this.view === 'play') this.ride = clamp(this.ride + dy / RIDE_PX, -1, 1);
    if (this.view === 'photo') this.photoPitch = clamp(this.photoPitch + tilt, -SCENE_VIEWS.photo.tilt, SCENE_VIEWS.photo.tilt);
    if (this.view === 'build') this.buildPitch = clamp(this.buildPitch + tilt, SCENE_VIEWS.build.pitch.least, SCENE_VIEWS.build.pitch.most);
    this.host.requestRender();
  }

  /** Fit view: sets the camera of the view that is on straight, over the place it has, and never
   *  changes the view. The build view returns to the distance and tilt it opens with and to the
   *  bearing the free view's fit returns to; the photo view looks level through the plain lens,
   *  the way it faces; the play view rests on its curve behind the way the character faces, through
   *  the plain lens. The
   *  shown values follow, so it is one move and lands at once under reduced motion. */
  private straighten(): void {
    if (this.view === 'build') {
      this.buildDist = SCENE_VIEWS.build.distance.far;
      this.buildPitch = SCENE_VIEWS.build.pitch.least;
      this.yaw += turnTo(this.yaw, this.host.framedBearing());
    } else if (this.view === 'photo') {
      this.photoPitch = 0;
      this.changeLens(1);
    } else if (this.view === 'play') {
      this.ride = 0;
      this.yaw += turnTo(this.yaw, this.heading + Math.PI);
      this.changeLens(1);
    }
    this.host.requestRender();
  }

  private twist(rad: number): void {
    this.unmoved = false;
    this.yaw -= rad;
    this.host.requestRender();
  }

  /** The taken mouse moved: sideways turns the view, and up and down tilt the photo view or carry
   *  the play camera along its curve. While a key aims a teleport it steers the arc as a pointer
   *  in the hand: sideways swings it, and the view with it, and up and down reach farther or nearer. */
  private look(dx: number, dy: number): void {
    this.yaw -= dx * LOOK_RAD_PER_PX;
    if (!this.aim.steer(dx, dy)) {
      if (this.view === 'photo') this.photoPitch = clamp(this.photoPitch + (dy * LOOK_RAD_PER_PX) / RAD, -SCENE_VIEWS.photo.tilt, SCENE_VIEWS.photo.tilt);
      else this.ride = clamp(this.ride + dy / LOOK_RIDE_PX, -1, 1);
    }
    this.host.requestRender();
  }

  /** A wheel notch or a pinch: the reach of a teleport a key aims, the lens in a walking view and
   *  the distance in the build view. */
  private zoom(factorIn: number): void {
    if (this.aim.reach(factorIn)) return;
    this.unmoved = false;
    if (walksMap(this.view)) this.changeLens(clamp(this.lens * factorIn, LENS_RANGE.least, LENS_RANGE.most));
    else if (this.view === 'build') this.buildDist = clamp(this.buildDist / factorIn, SCENE_VIEWS.build.distance.near, SCENE_VIEWS.build.distance.far);
    this.host.requestRender();
  }

  private changeLens(lens: number): void {
    if (lens === this.lens) return;
    this.lens = lens;
    this.host.lensChanged(lens);
    this.host.requestRender();
  }

  /** Slides the build view's looked-at place over the ground by screen px, as the free view's pan
   *  slides its target; the place stays on the map. */
  private slide(dx: number, dy: number): void {
    const { camera } = this.host;
    const perPx = (2 * this.buildDistShown * Math.tan((camera.fov * Math.PI) / 360)) / (this.host.viewHeight() || 1);
    const fwd = camera.getWorldDirection(new THREE.Vector3());
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-8) fwd.set(0, 0, -1); else fwd.normalize();
    const half = this.host.halfExtent(), world = this.host.world();
    this.unmoved = false;
    this.stand.x = clamp(this.stand.x + (-fwd.z * dx - fwd.x * dy) * perPx, -half.x, half.x);
    this.stand.z = clamp(this.stand.z + (fwd.x * dx - fwd.z * dy) * perPx, -half.z, half.z);
    this.stand.y = world.floorAt(this.stand.x, this.stand.z)?.y ?? world.groundAt(this.stand.x, this.stand.z)?.h ?? 0;
    this.host.requestRender();
  }
}
