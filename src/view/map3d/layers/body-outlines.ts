import type { GlQuality } from '../../../platform/device/device-quality';
import * as THREE from 'three';
import type { GridState, PlacedObject } from '../../../core/model/types';
import { objectElevation } from '../../../state/objects/object-geometry';
import { fencePoseOf } from '../../../state/objects/fence-joins';
import { objectInstance, type JoinsRead } from '../geometry/objects/object-meshes';
import { archetypeGeometry } from '../models/object-archetypes';
import { groupModelGeometry } from '../models/build-model';
import { DASHED_CONTOUR, clipTrianglesAbove, contourTriangles, silhouetteContours, type ContourDash } from '../geometry/objects/move-silhouette';
import { bodyFloorY, flatBodyTriangles } from '../geometry/objects/object-marks';
import type { ArchetypeKey } from '../geometry/types';
import { isMotionReduced } from '../../../platform/channels/motion-state';
import { animConfig } from '../../shared/motion/anim-config';

interface Outline {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  fill: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  triangles: Float32Array;
  /** The traced contours in CSS px, as the last projection left them; a restyle strokes these. */
  contours: { x: number; y: number }[][];
  pose: string;
  target: number;
  from: number;
  since: number;
}

/** How a set of outlines is drawn: the contour's colour, opacity, css-px width and dash (null for a
 *  solid line), the fill's colour and opacity, and the prefix each outline mesh is named by. */
export interface BodyOutlineLook {
  stroke: number;
  opacity: number;
  width: number;
  dash: ContourDash | null;
  fill: number;
  fillOpacity: number;
  name: string;
}

/** What outlines project through: the camera and canvas size, the clock the fades run on and the
 *  model quality whose bodies they trace. */
interface BodyOutlineView {
  camera?: THREE.Camera | undefined;
  viewport?: (() => { width: number; height: number }) | undefined;
  nowMs?: () => number;
  modelQuality?: () => GlQuality;
}

/** Where a moved object stood while a move preview runs: a dashed white contour over a faint fill. */
export const MOVE_ORIGIN_LOOK: BodyOutlineLook = {
  stroke: 0xffffff, opacity: .95, width: 3, dash: DASHED_CONTOUR, fill: 0xe8f4ff, fillOpacity: .14, name: 'move-origin',
};
const CLIP_PLANES = [
  (v: THREE.Vector4) => v.w + v.x, (v: THREE.Vector4) => v.w - v.x,
  (v: THREE.Vector4) => v.w + v.y, (v: THREE.Vector4) => v.w - v.y,
  (v: THREE.Vector4) => v.w + v.z, (v: THREE.Vector4) => v.w - v.z,
];

/** A placed object's body as the scene draws it: the model or archetype geometry the instances
 *  share (never the caller's to dispose) and the pose placing it in the world; null for an object
 *  drawn as a flat face (`flatBodyTriangles`), undefined while its model has not loaded. */
export function objectBody(
  state: GridState, obj: PlacedObject, quality: GlQuality, joins: JoinsRead = {},
): { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 } | null | undefined {
  const resolved = objectInstance(state, obj, joins);
  if (!resolved) return null;
  const { groupKey, inst } = resolved;
  const geometry = groupKey.startsWith('m:') ? groupModelGeometry(groupKey, quality) : archetypeGeometry(groupKey.slice(2) as ArchetypeKey);
  if (!geometry) return undefined;
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(inst.x, inst.y, inst.z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), inst.rotationY),
    new THREE.Vector3(inst.scaleX, inst.scaleY, inst.scaleZ),
  );
  return { geometry, matrix };
}

/** Everything a body's outline or mask is cut from: the quality, the ground under it, the object and,
 *  for a joining fence, the shape the fences around it give it; an unchanged pose keeps its body. */
export function bodyPose(state: GridState, obj: PlacedObject, quality: GlQuality, floor: number, joins: JoinsRead = {}): string {
  const pose = fencePoseOf(joins.on ?? state, obj, joins.preview);
  return `${quality}:${objectElevation(state, obj)}:${floor}:${JSON.stringify(obj)}:${JSON.stringify(pose)}`;
}

/** Smoothstep progress `durationMs` after `since`, at once under reduced motion: the curve every
 *  outline fade and restyle runs on. */
export function outlineEase(since: number, now: number, durationMs: number): number {
  const t = isMotionReduced() ? 1 : Math.min(1, Math.max(0, (now - since) / durationMs));
  return t * t * (3 - 2 * t);
}

/**
 * Screen-space outlines of placed objects' bodies: the projected triangle union traced, retaining
 * concavities but omitting interior model edges, drawn over the whole scene so a body another model
 * hides still shows. Each fades in and out over `animConfig.outlineFade`, at once under reduced motion.
 */
export class BodyOutlines3D {
  private outlines = new Map<string, Outline>();
  private cameraKey = '';
  /** The stroke's dash and the fill's opacity now, the look's own until a `restyle`. */
  private dash: ContourDash | null;
  private fillOpacity: number;
  private restroke = false;
  /** One triangle's projected x/w, y/w per vertex, reused across every triangle traced. */
  private readonly clip = new Float64Array(6);

  private readonly camera: THREE.Camera | undefined;
  private readonly viewport: () => { width: number; height: number };
  private readonly nowMs: () => number;
  private readonly modelQuality: () => GlQuality;

  constructor(private readonly parent: THREE.Group, view: BodyOutlineView = {}, private readonly look: BodyOutlineLook = MOVE_ORIGIN_LOOK) {
    this.camera = view.camera;
    this.viewport = view.viewport ?? (() => ({ width: 1024, height: 768 }));
    this.nowMs = view.nowMs ?? (() => performance.now());
    this.modelQuality = view.modelQuality ?? (() => 'full');
    this.dash = look.dash;
    this.fillOpacity = look.fillOpacity;
  }

  /** Strokes every outline with `dash` and fills it at `fillOpacity` (of the look's own opacity
   *  scale), re-stroking the traced contours without tracing the bodies again. */
  restyle(dash: ContourDash | null, fillOpacity: number): void {
    if (dash?.on === this.dash?.on && dash?.period === this.dash?.period && fillOpacity === this.fillOpacity) return;
    this.dash = dash;
    this.fillOpacity = fillOpacity;
    this.restroke = true;
    for (const outline of this.outlines.values()) outline.fill.material.opacity = this.fillOf(outline.mesh.material.opacity);
    this.update();
  }

  private fillOf(strokeOpacity: number): number {
    return strokeOpacity * this.fillOpacity / this.look.opacity;
  }

  /** Outlines `ids` on `state`, each fence in the shape `joins` reads. */
  show(state: GridState, ids: readonly string[], joins: JoinsRead = {}): void {
    this.tick();
    const keep = new Set(ids);
    for (const [id, outline] of this.outlines) if (!keep.has(id)) this.fade(outline, 0);
    for (const id of ids) {
      const obj = state.objects.get(id);
      if (!obj) continue;
      // The ground under it rides in the pose: a terrain edit re-seats the body and its floor.
      const floor = bodyFloorY(state, obj);
      const pose = bodyPose(state, obj, this.modelQuality(), floor, joins);
      const existing = this.outlines.get(id);
      if (existing?.pose === pose) { this.fade(existing, this.look.opacity); continue; }
      if (existing) this.remove(id, existing);
      const body = objectBody(state, obj, this.modelQuality(), joins);
      if (body === undefined) continue;
      let triangles: Float32Array;
      if (body) {
        // Only the positions are read, so only they are copied: a model's other arrays are released
        // once uploaded, and a copy of the whole geometry would lay each out again.
        const bare = new THREE.BufferGeometry().setAttribute('position', body.geometry.getAttribute('position')).setIndex(body.geometry.index);
        const geometry = bare.index ? bare.toNonIndexed() : bare.clone();
        geometry.applyMatrix4(body.matrix);
        // What the ground hides is no part of the outline.
        triangles = new Float32Array(clipTrianglesAbove(geometry.getAttribute('position').array, floor));
        geometry.dispose();
      } else {
        // A coating has no body: it draws as one flat face, which the outline traces.
        triangles = new Float32Array(flatBodyTriangles(state, obj));
      }
      const { look } = this;
      const material = new THREE.MeshBasicMaterial({
        transparent: true, opacity: isMotionReduced() ? look.opacity : 0,
        depthWrite: false, depthTest: false, side: THREE.DoubleSide, toneMapped: false,
      });
      material.color.setHex(look.stroke).convertSRGBToLinear();
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
      mesh.name = `${look.name}-${id}`;
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      const fillMaterial = material.clone();
      fillMaterial.color.setHex(look.fill).convertSRGBToLinear();
      fillMaterial.opacity = this.fillOf(material.opacity);
      const fill = new THREE.Mesh(new THREE.BufferGeometry(), fillMaterial);
      fill.name = `${look.name}-fill-${id}`;
      fill.frustumCulled = false;
      fill.renderOrder = 3;
      mesh.add(fill);
      this.outlines.set(id, { mesh, fill, triangles, contours: [], pose, target: look.opacity, from: material.opacity, since: this.nowMs() });
      this.parent.add(mesh);
      this.cameraKey = '';
    }
    if (isMotionReduced()) this.tick();
    this.update();
  }

  /** Camera and viewport changes invalidate the silhouette; fading only changes opacity. */
  update(): void {
    if (!this.outlines.size || !this.camera) return;
    this.camera.updateMatrixWorld();
    const { width, height } = this.viewport();
    if (width <= 0 || height <= 0) return;
    const matrix = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const key = [...matrix.elements, width, height].join(',');
    if (key === this.cameraKey) {
      if (this.restroke) for (const outline of this.outlines.values()) this.stroke(outline, width, height);
      this.restroke = false;
      return;
    }
    this.cameraKey = key;
    this.restroke = false;
    for (const outline of this.outlines.values()) {
      const { fill, triangles } = outline;
      const projected: number[] = [];
      const e = matrix.elements, clip = this.clip;
      for (let i = 0; i < triangles.length; i += 9) {
        // A triangle inside every clip plane projects as it stands, with Vector4.applyMatrix4's own
        // arithmetic (w = 1) and no allocation; any other is clipped below.
        let inside = true;
        for (let o = 0; o < 9 && inside; o += 3) {
          const x = triangles[i + o]!, y = triangles[i + o + 1]!, z = triangles[i + o + 2]!;
          const cx = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!, cy = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!;
          const cz = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!, cw = e[3]! * x + e[7]! * y + e[11]! * z + e[15]!;
          inside = cw + cx >= 0 && cw - cx >= 0 && cw + cy >= 0 && cw - cy >= 0 && cw + cz >= 0 && cw - cz >= 0;
          clip[o / 3 * 2] = cx / cw; clip[o / 3 * 2 + 1] = cy / cw;
        }
        if (inside) {
          for (let v = 0; v < 6; v += 2) projected.push((clip[v]! + 1) * width / 2, (1 - clip[v + 1]!) * height / 2);
          continue;
        }
        let polygon = [0, 3, 6].map(offset => new THREE.Vector4(
          triangles[i + offset]!, triangles[i + offset + 1]!, triangles[i + offset + 2]!, 1,
        ).applyMatrix4(matrix));
        // Clip before perspective division, including models that cross the near plane.
        for (const plane of CLIP_PLANES) {
          if (polygon.every(v => plane(v) >= 0)) continue;
          const clipped: THREE.Vector4[] = [];
          for (let j = 0; j < polygon.length; j++) {
            const a = polygon[j]!, b = polygon[(j + 1) % polygon.length]!;
            const da = plane(a), db = plane(b);
            if (da >= 0) clipped.push(a);
            if ((da >= 0) !== (db >= 0)) clipped.push(a.clone().lerp(b, da / (da - db)));
          }
          polygon = clipped;
        }
        for (let j = 1; j < polygon.length - 1; j++) {
          for (const v of [polygon[0]!, polygon[j]!, polygon[j + 1]!]) {
            projected.push((v.x / v.w + 1) * width / 2, (1 - v.y / v.w) * height / 2);
          }
        }
      }
      let minX = width, minY = height, maxX = 0, maxY = 0;
      for (let i = 0; i < projected.length; i += 2) {
        minX = Math.min(minX, projected[i]!); maxX = Math.max(maxX, projected[i]!);
        minY = Math.min(minY, projected[i + 1]!); maxY = Math.max(maxY, projected[i + 1]!);
      }
      const fillVertices: number[] = [];
      outline.contours = [];
      if (maxX > minX && maxY > minY) {
        // Bound camera-orbit work; ordinary object silhouettes use 1.5 samples per CSS pixel.
        const scale = Math.min(1.5, 1536 / Math.max(maxX - minX, maxY - minY));
        const triangles2D = projected.map((value, i) => (value - (i % 2 ? minY : minX)) * scale + 1);
        const contours = silhouetteContours(triangles2D, Math.ceil((maxX - minX) * scale) + 3, Math.ceil((maxY - minY) * scale) + 3)
          .map(loop => loop.map(p => ({ x: (p.x - 1) / scale + minX, y: (p.y - 1) / scale + minY })));
        outline.contours = contours;
        const point = new THREE.Vector3();
        for (const contour of contours) {
          const boundary = contour.map(p => new THREE.Vector2(p.x, p.y));
          for (const face of THREE.ShapeUtils.triangulateShape(boundary, [])) {
            for (const index of face) {
              const p = boundary[index]!;
              point.set(p.x / width * 2 - 1, 1 - p.y / height * 2, 0).unproject(this.camera);
              fillVertices.push(point.x, point.y, point.z);
            }
          }
        }
      }
      this.stroke(outline, width, height);
      fill.geometry.dispose();
      fill.geometry = new THREE.BufferGeometry();
      fill.geometry.setAttribute('position', new THREE.Float32BufferAttribute(fillVertices, 3));
    }
  }

  /** Rebuilds an outline's stroke from its traced contours, through the camera that traced them. */
  private stroke(outline: Outline, width: number, height: number): void {
    const vertices: number[] = [];
    if (this.camera && outline.contours.length) {
      const point = new THREE.Vector3();
      const stroke = contourTriangles(outline.contours, this.look.width, this.dash);
      for (let i = 0; i < stroke.length; i += 2) {
        point.set(stroke[i]! / width * 2 - 1, 1 - stroke[i + 1]! / height * 2, 0).unproject(this.camera);
        vertices.push(point.x, point.y, point.z);
      }
    }
    outline.mesh.geometry.dispose();
    outline.mesh.geometry = new THREE.BufferGeometry();
    outline.mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  }

  private fade(outline: Outline, target: number): void {
    if (outline.target === target) return;
    outline.from = outline.mesh.material.opacity;
    outline.target = target;
    outline.since = this.nowMs();
  }

  tick(): boolean {
    let active = false;
    const now = this.nowMs();
    for (const [id, outline] of this.outlines) {
      const eased = outlineEase(outline.since, now, animConfig.outlineFade.durationMs);
      outline.mesh.material.opacity = outline.from + (outline.target - outline.from) * eased;
      outline.fill.material.opacity = this.fillOf(outline.mesh.material.opacity);
      if (eased < 1 && outline.from !== outline.target) active = true;
      else if (!outline.target) this.remove(id, outline);
    }
    return active;
  }

  clear(): void {
    for (const outline of this.outlines.values()) this.fade(outline, 0);
    this.tick();
  }

  private remove(id: string, outline: Outline): void {
    outline.fill.geometry.dispose();
    outline.fill.material.dispose();
    outline.mesh.geometry.dispose();
    outline.mesh.material.dispose();
    this.parent.remove(outline.mesh);
    this.outlines.delete(id);
  }

  dispose(): void {
    for (const [id, outline] of this.outlines) this.remove(id, outline);
  }
}
