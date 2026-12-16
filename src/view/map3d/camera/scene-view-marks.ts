/**
 * What the play view draws of the character it walks, and what a teleport draws of its aim. The
 * standing mark is the body the walk keeps clear: a see-through column of the character's height
 * and width in a warm yellow, with a slim ink line under its rim, a foot laid on the floor it
 * stands on and a wedge that says where it faces. It is unlit, so it is the same yellow in shade,
 * and a caster inside it that draws nothing throws the sun's shadow as a placed object does. A
 * teleport's landing is the same body, paler. Each mark is built once and then only placed,
 * turned and tilted.
 */
import * as THREE from 'three';
import { MAP_INK } from '../../../assets/brand-palette';
import { CHARACTER } from '../../../core/game/profile';
import { GHOST_LOSS } from '../../shared/viewport/view-constants';

/** The body's yellow: the selection's, a little deeper so it holds on sand and paving. */
const BODY = 0xf7b93a;
/** How far a mark laid on the floor is lifted off it: over a road's surface, which lies a little
 *  over the ground; and how much more on a crossing's deck, which is a smooth line through what
 *  its model draws. */
const FLOOR_LIFT = 0.045;
const DECK_LIFT = 0.07;
/** Draw order: the foot over every surface laid on the ground, its yellow over its ink, the column over both. */
const ORDER = { ink: 60, fill: 61, column: 62 };
const UP = new THREE.Vector3(0, 1, 0);

const flat = (color: THREE.ColorRepresentation, opacity = 1): THREE.MeshBasicMaterial =>
  new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, side: THREE.DoubleSide, fog: false, depthWrite: opacity >= 1 });
/** A flat mark on the floor never fights the surface it lies on. */
const laid = (color: THREE.ColorRepresentation, opacity = 1): THREE.MeshBasicMaterial =>
  new THREE.MeshBasicMaterial({
    color, transparent: opacity < 1, opacity, side: THREE.DoubleSide, fog: false, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });

/** Frees what a mark's group holds. */
function free(group: THREE.Object3D): void {
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    mesh.geometry?.dispose();
    (mesh.material as THREE.Material | undefined)?.dispose();
  });
}

/** A mesh lying in the floor's plane (y up), drawn in `order`. */
function lying(geo: THREE.BufferGeometry, mat: THREE.Material, order: number, lift = 0): THREE.Mesh {
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = lift;
  mesh.renderOrder = order;
  return mesh;
}

/** A wedge in the floor's plane pointing along +Z: its base `from` out from the middle and `half` to either side, its tip at `to`. */
function wedge([from, to, half]: readonly [number, number, number]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-half, 0, from, half, 0, from, 0, 0, to], 3));
  return geo;
}

/**
 * The body with its foot: the column, its rim and the ink line under it, and on the floor its
 * bottom rim and a small wedge the way it faces, both in its yellow over a slim ink line. A ghost
 * is the same, paler, and casts no shadow.
 */
export class StandingMark {
  readonly root = new THREE.Group();
  private readonly foot = new THREE.Group();
  private readonly facing = new THREE.Group();

  constructor(ghost: boolean) {
    const { height: tall, radius: r } = CHARACTER;
    const upright = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = y;
      mesh.renderOrder = ORDER.column;
      this.root.add(mesh);
      return mesh;
    };
    upright(new THREE.CylinderGeometry(r, r, tall, 28, 1, true), flat(BODY, ghost ? 0.2 : 0.42), tall / 2);
    upright(new THREE.TorusGeometry(r, 0.03, 8, 36), flat(BODY, ghost ? 0.75 : 1), tall).rotation.x = Math.PI / 2;
    upright(new THREE.TorusGeometry(r + 0.005, 0.014, 6, 36), flat(MAP_INK, ghost ? 0.4 : 0.75), tall - 0.04).rotation.x = Math.PI / 2;
    if (!ghost) {
      const caster = new THREE.Mesh(new THREE.CylinderGeometry(r, r, tall, 16), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
      caster.position.y = tall / 2;
      caster.castShadow = true;
      this.root.add(caster);
    }
    const ink = ghost ? 0.3 : 0.6, fill = ghost ? 0.75 : 1;
    this.foot.add(
      lying(new THREE.RingGeometry(r - 0.075, r + 0.045, 48), laid(MAP_INK, ink), ORDER.ink),
      lying(new THREE.RingGeometry(r - 0.055, r + 0.025, 48), laid(BODY, fill), ORDER.fill, 0.005),
      this.facing,
    );
    const inkWedge = new THREE.Mesh(wedge([r + 0.07, r + 0.37, 0.19]), laid(MAP_INK, ink));
    const fillWedge = new THREE.Mesh(wedge([r + 0.1, r + 0.32, 0.14]), laid(BODY, fill));
    inkWedge.renderOrder = ORDER.ink;
    fillWedge.renderOrder = ORDER.fill;
    fillWedge.position.y = 0.005;
    this.facing.add(inkWedge, fillWedge);
    this.root.add(this.foot);
    this.root.visible = false;
  }

  /** Stands the mark at `at`, its foot lying as the floor leans (`lean`: its rise per cell along x
   *  and z) and its wedge toward `bearing`, an angle about the vertical from +Z. */
  place(at: { x: number; y: number; z: number }, lean: { x: number; z: number }, bearing: number, onDeck: boolean): void {
    this.root.position.set(at.x, at.y, at.z);
    this.foot.position.y = FLOOR_LIFT + (onDeck ? DECK_LIFT : 0);
    this.foot.quaternion.setFromUnitVectors(UP, scratch.set(-lean.x, 1, -lean.z).normalize());
    this.facing.rotation.y = bearing;
  }

  dispose(): void {
    this.root.removeFromParent();
    free(this.root);
  }
}

const scratch = new THREE.Vector3();

/** A ring that widens from a place as the character arrives there. */
export function arrivalRing(): THREE.Mesh {
  const ring = lying(new THREE.RingGeometry(CHARACTER.radius, CHARACTER.radius + 0.07, 40), flat(BODY, 0), ORDER.fill);
  ring.visible = false;
  return ring;
}

/** Rings along a teleport's arc and corners round each ring; and the distance from the lens, in
 *  cells, under which the arc is drawn thinner in step, so it never looks wider than from there. */
const ARC = { rings: 40, sides: 8, radius: 0.028, fullFrom: 6 };

/**
 * A teleport's arc: one thin line in the body's yellow from the character over a rise to the
 * landing. It is one tube whose rings are moved whenever its ends move.
 */
export class AimArc {
  readonly mesh: THREE.Mesh;
  private readonly at: THREE.BufferAttribute;

  constructor() {
    const { rings, sides } = ARC;
    const geo = new THREE.BufferGeometry();
    this.at = new THREE.BufferAttribute(new Float32Array((rings + 1) * sides * 3), 3);
    geo.setAttribute('position', this.at);
    const index: number[] = [];
    for (let i = 0; i < rings; i++) for (let k = 0; k < sides; k++) {
      const a = i * sides + k, b = i * sides + ((k + 1) % sides), c = a + sides, d = b + sides;
      index.push(a, c, b, b, c, d);
    }
    geo.setIndex(index);
    this.mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: BODY, fog: false, side: THREE.DoubleSide }));
    // Its rings move under it, so it is never culled by the bounds it was built with.
    this.mesh.frustumCulled = false;
  }

  /** Lays the arc from `start` over `apex` to `end`, a curve in one upright plane, for a lens at `eye`. */
  lay(start: THREE.Vector3, apex: THREE.Vector3, end: THREE.Vector3, eye: THREE.Vector3): void {
    const { rings, sides, fullFrom } = ARC;
    const side = new THREE.Vector3().subVectors(end, start).cross(UP);
    if (side.lengthSq() < 1e-8) side.set(1, 0, 0); else side.normalize();
    const p = new THREE.Vector3(), tangent = new THREE.Vector3(), up = new THREE.Vector3();
    for (let i = 0; i <= rings; i++) {
      const t = i / rings, u = 1 - t;
      p.set(0, 0, 0).addScaledVector(start, u * u).addScaledVector(apex, 2 * u * t).addScaledVector(end, t * t);
      tangent.set(0, 0, 0).addScaledVector(start, -2 * u).addScaledVector(apex, 2 * (u - t)).addScaledVector(end, 2 * t).normalize();
      up.crossVectors(side, tangent);
      const radius = ARC.radius * Math.min(1, p.distanceTo(eye) / fullFrom);
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2, c = Math.cos(a) * radius, s = Math.sin(a) * radius;
        this.at.setXYZ(i * sides + k, p.x + side.x * c + up.x * s, p.y + side.y * c + up.y * s, p.z + side.z * c + up.z * s);
      }
    }
    this.at.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    free(this.mesh);
  }
}

/** The mark where an arc ends on a place that cannot be stood on: a small cross lying on the
 *  surface, opaque, so water drawn after it does not wash over it. */
export function stopMark(): THREE.Group {
  const g = new THREE.Group();
  for (const turn of [Math.PI / 4, -Math.PI / 4]) {
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.11), new THREE.MeshBasicMaterial({ color: GHOST_LOSS, side: THREE.DoubleSide, fog: false }));
    bar.rotation.set(-Math.PI / 2, 0, turn);
    bar.renderOrder = ORDER.fill;
    g.add(bar);
  }
  return g;
}

/** Frees a mark built by one of the functions above and takes it out of its scene. */
export function freeMark(mark: THREE.Object3D): void {
  mark.removeFromParent();
  free(mark);
}
