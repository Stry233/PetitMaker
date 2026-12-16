/**
 * The teleport of the 3D map's walking views while it is aimed: one arc from the character to a
 * landing, which the held key aims where the view looks and a finger held on the ground aims
 * under itself. Letting go takes the character there where it can stand; backing out lets the aim
 * go, for which the aim is an entry of the page's back stack while it stands.
 */
import * as THREE from 'three';
import { clamp } from '../../../core/base/math';
import { CHARACTER } from '../../../core/game/profile';
import { enterBack, leaveBack, type BackEntry } from '../../../platform/input/back-stack';
import { teleportHeld } from '../../interaction/walk-intent';
import type { Place, WalkWorld } from '../geometry/walk/walk';
import { AimArc, StandingMark, freeMark, stopMark } from './scene-view-marks';

/** What the aim reads from the view it belongs to. */
interface AimHost {
  scene: THREE.Scene;
  world(): WalkWorld;
  /** The ground point under a screen point, or null in the sky. */
  groundUnder(x: number, y: number): Place | null;
  /** The character's place, at the height it is drawn at. */
  feet(): Place;
  /** The bearing the view looks along, an angle about the vertical from +Z. */
  looking(): number;
  /** The screen point a key's aim starts from. */
  ahead(): { x: number; y: number };
  /** How the arc is laid in the view that is on (`SCENE_VIEWS`): where it leaves from and where on
   *  the landing's figure it comes down. */
  arc(): { side: number; ahead: number; up: number; onto: number };
  /** Where the lens stands. */
  eye(): THREE.Vector3;
  /** Takes the character to `to`. */
  go(to: Place): void;
  requestRender(): void;
}

/** Radians a px of the taken mouse swings a key's aim, and the px of its travel that carry the
 *  landing from the character to the end of its reach. */
const SWING_RAD_PER_PX = 0.0025;
const REACH_SWEEP_PX = 400;

/** A key's aim is a bearing and a distance from the character; a finger's is the ground under it. */
type Aim = { by: 'key'; bearing: number; dist: number } | { by: 'finger'; point: Place };

export class TeleportAim {
  private aim: Aim | null = null;
  /** A key whose aim was let go aims again only once it has come up. */
  private spent = false;
  private drawn = '';
  private readonly marks = new THREE.Group();
  private readonly arc = new AimArc();
  private readonly ghost = new StandingMark(true);
  private readonly stop = stopMark();
  private readonly entry: BackEntry = {
    id: 'scene-view-aim', map: true,
    stands: () => this.aim !== null,
    back: () => this.drop(),
  };

  constructor(private readonly host: AimHost) {
    this.marks.add(this.arc.mesh, this.ghost.root, this.stop);
    this.marks.visible = false;
    host.scene.add(this.marks);
  }

  dispose(): void {
    this.set(null);
    this.arc.dispose();
    this.ghost.dispose();
    freeMark(this.stop);
    this.marks.removeFromParent();
  }

  standing(): boolean {
    return this.aim !== null;
  }

  private set(aim: Aim | null): void {
    const stood = this.aim !== null;
    this.aim = aim;
    if (aim && !stood) enterBack(this.entry);
    if (!aim && stood) leaveBack(this.entry);
    this.host.requestRender();
  }

  /** Lets the aim go without moving the character. */
  drop(): void {
    if (this.aim?.by === 'key') this.spent = true;
    this.set(null);
  }

  /** One frame of the held key in a walking view that can aim now (`able`): down, it aims where
   *  the view looks; let go, the character goes to the landing if it can stand there. */
  key(able: boolean): void {
    const held = teleportHeld();
    if (!held) this.spent = false;
    if (this.aim?.by === 'key') {
      if (held) return;
      const land = this.landing();
      this.set(null);
      if (land.at) this.host.go(land.at);
    } else if (held && able && !this.aim && !this.spent) {
      const from = this.host.ahead();
      this.point(from.x, from.y, true);
    }
  }

  /** A free pointer at a screen point: a key's aim points at the ground under it. `start` begins
   *  the aim there, straight ahead where the point is sky. */
  point(x: number, y: number, start = false): void {
    if (!start && this.aim?.by !== 'key') return;
    const at = this.host.groundUnder(x, y), feet = this.host.feet();
    if (at) {
      const dx = at.x - feet.x, dz = at.z - feet.z;
      this.set({ by: 'key', bearing: Math.atan2(dx, dz), dist: clamp(Math.hypot(dx, dz), CHARACTER.teleportNear, CHARACTER.teleportReach) });
    } else if (start) {
      this.set({ by: 'key', bearing: this.host.looking(), dist: CHARACTER.teleportReach / 2 });
    }
  }

  /** The taken mouse moved: a key's aim swings with it and reaches farther or nearer. Returns
   *  whether an aim took the move. */
  steer(dx: number, dy: number): boolean {
    if (this.aim?.by !== 'key') return false;
    this.aim.bearing -= dx * SWING_RAD_PER_PX;
    this.aim.dist = clamp(this.aim.dist - (dy * CHARACTER.teleportReach) / REACH_SWEEP_PX, CHARACTER.teleportNear, CHARACTER.teleportReach);
    this.host.requestRender();
    return true;
  }

  /** A zoom step while a key aims: the landing moves farther or nearer. Returns whether it did. */
  reach(factor: number): boolean {
    if (this.aim?.by !== 'key') return false;
    this.aim.dist = clamp(this.aim.dist * factor ** 0.5, CHARACTER.teleportNear, CHARACTER.teleportReach);
    this.host.requestRender();
    return true;
  }

  /** A finger held on the ground at a screen point aims at the place under it, and goes on aiming as it moves. */
  finger(x: number, y: number): void {
    const at = this.host.groundUnder(x, y);
    if (at) this.set({ by: 'finger', point: at });
  }

  /** The aim ends: the character goes to the landing a finger aimed at (`go`), or the aim is let go. */
  end(go: boolean): void {
    if (!this.aim) return;
    if (!go || this.aim.by !== 'finger') { this.drop(); return; }
    const land = this.landing();
    this.set(null);
    if (land.at) this.host.go(land.at);
  }

  /** Where the aim lands, and where a character would stand there, if it can and it is within reach. */
  private landing(): { x: number; z: number; at: Place | null } {
    const aim = this.aim!, feet = this.host.feet();
    const x = aim.by === 'finger' ? aim.point.x : feet.x + Math.sin(aim.bearing) * aim.dist;
    const z = aim.by === 'finger' ? aim.point.z : feet.z + Math.cos(aim.bearing) * aim.dist;
    const within = Math.hypot(x - feet.x, z - feet.z) <= CHARACTER.teleportReach + 1e-6;
    return { x, z, at: within ? this.host.world().landingAt(x, z) : null };
  }

  /**
   * Draws the aim as it stands: one thin arc from where the view lets it leave to the landing, and
   * at the landing the body as a paler ghost, standing on what is really there. Where a character
   * cannot stand there is no ghost, and the arc ends in a small cross lying on the surface.
   */
  draw(): void {
    this.marks.visible = this.aim !== null;
    if (!this.aim) { this.drawn = ''; return; }
    const land = this.landing(), feet = this.host.feet(), world = this.host.world(), eye = this.host.eye();
    const y = land.at?.y ?? world.groundAt(land.x, land.z)?.h ?? feet.y;
    const key = [land.x, y, land.z, feet.x, feet.y, feet.z, eye.x, eye.y, eye.z].map((n) => n.toFixed(2)).join(':') + (land.at ? '+' : '-');
    if (key === this.drawn) return;
    this.drawn = key;
    const far = Math.hypot(land.x - feet.x, land.z - feet.z) || 1;
    const fx = (land.x - feet.x) / far, fz = (land.z - feet.z) / far;
    const { side, ahead, up, onto } = this.host.arc();
    const start = new THREE.Vector3(feet.x + fx * ahead - fz * side, feet.y + up, feet.z + fz * ahead + fx * side);
    const middle = y + (land.at ? CHARACTER.height * 0.5 : 0.08);
    const end = new THREE.Vector3(land.x, land.at ? y + CHARACTER.height * onto : middle, land.z);
    // The rise is counted from the higher of the start and the landing's middle, and the arc
    // comes down on its end however near that is.
    const over = Math.max(Math.max(start.y, middle) + 0.4 + far * 0.18, end.y + 0.4);
    this.arc.lay(start, start.clone().lerp(end, 0.5).setY(over), end, eye);
    this.ghost.root.visible = land.at !== null;
    this.stop.visible = land.at === null;
    if (land.at) this.ghost.place({ x: land.x, y, z: land.z }, world.leanAt(land.x, land.z, y), Math.atan2(fx, fz), world.onDeck(land.x, land.z, y));
    else this.stop.position.set(land.x, y + 0.08, land.z);
  }
}
