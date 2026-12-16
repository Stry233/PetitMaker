import * as THREE from 'three';
import type { GlQuality } from '../../../../platform/device/device-quality';
import type { GridState } from '../../../../core/model/types';
import { bodyFloorY, flatBodyTriangles } from '../../geometry/objects/object-marks';
import { bodyPose, objectBody } from '../body-outlines';
import type { JoinsRead } from '../../geometry/objects/object-meshes';

/** World units an outline may lie behind the scene and still show: the ground just in front of a
 *  body's foot covers the outer half of its line otherwise. */
const DEPTH_SLACK = 0.3;
/** The outline's css px width. */
const WIDTH = 3;
/** Largest half-width in device px the edge search covers. */
const MAX_REACH = 8;

interface Member { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; pose: string; owned: boolean; box: THREE.Box3 }

const MASK_VERTEX = /* glsl */ `
varying float vWorldY;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldY = world.y;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;
const MASK_FRAGMENT = /* glsl */ `
uniform vec2 uId;
uniform float uFloor;
varying float vWorldY;
void main() {
  if (vWorldY < uFloor) discard;
  gl_FragColor = vec4(uId, 0.0, 1.0);
}`;
const EDGE_VERTEX = /* glsl */ `
uniform vec4 uRect;
void main() { gl_Position = vec4(mix(uRect.xy, uRect.zw, position.xy * 0.5 + 0.5), 0.0, 1.0); }`;
const EDGE_FRAGMENT = /* glsl */ `
uniform sampler2D uFront;
uniform sampler2D uFrontDepth;
uniform vec2 uSize;
uniform float uHalf;
uniform float uOpacity;
uniform vec3 uColor;
uniform float uNear;
uniform float uFar;
uniform float uSlack;
float idAt(sampler2D t, ivec2 p) { vec2 v = texelFetch(t, p, 0).rg; return floor(v.r * 255.0 + 0.5) + 256.0 * floor(v.g * 255.0 + 0.5); }
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), hi = ivec2(uSize) - 1;
  float id0 = idAt(uFront, c);
  float depth = id0 > 0.0 ? texelFetch(uFrontDepth, c, 0).r : 1.0;
  float nearest = 1e3;
  int reach = int(ceil(uHalf));
  for (int dy = -reach; dy <= reach; dy++) for (int dx = -reach; dx <= reach; dx++) {
    float d = length(vec2(dx, dy));
    if (d > uHalf + 1.0 || d >= nearest) continue;
    ivec2 p = clamp(c + ivec2(dx, dy), ivec2(0), hi);
    float id = idAt(uFront, p);
    if (id != id0) {
      nearest = d;
      if (id > 0.0) depth = min(depth, texelFetch(uFrontDepth, p, 0).r);
    }
  }
  float cover = clamp(uHalf - nearest + 1.0, 0.0, 1.0);
  if (cover <= 0.0) discard;
  // The edge stands at the front body's depth, eased toward the camera by uSlack world units.
  float z = 2.0 * depth - 1.0;
  float view = 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear)) - uSlack;
  view = max(view, uNear);
  gl_FragDepth = ((uFar + uNear - 2.0 * uNear * uFar / view) / (uFar - uNear) + 1.0) * 0.5;
  gl_FragColor = vec4(uColor, uOpacity * cover);
}`;

/**
 * The selected objects' silhouettes in the 3D view, traced on the GPU so the cost does not grow
 * with the count: each frame the selected bodies render into an id and depth mask, and a screen
 * pass draws a line where the mask's id changes, at the front body's depth, so the scene's own depth test hides the
 * parts any other body, selected or not, stands in front of. Each body's line follows its own
 * silhouette: where a front body cuts a back one the line is the front body's edge.
 */
export class SelectionSilhouette3D {
  private readonly members = new Map<string, Member>();
  private readonly maskScene = new THREE.Scene();
  private readonly front = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false,
    depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
  });
  private readonly edge: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly clearColor = new THREE.Color();
  /** The outline's opacity, 0 to 1 of the look's. */
  opacity = 0;

  constructor(parent: THREE.Group, private readonly modelQuality: () => GlQuality, private readonly look: { stroke: number; opacity: number }) {
    this.edge = this.edgeMesh();
    parent.add(this.edge);
  }

  get size(): number { return this.members.size; }

  /** The mean of the members' body centres; null with none. */
  centre(): THREE.Vector3 | null {
    if (!this.members.size) return null;
    const sum = new THREE.Vector3(), c = new THREE.Vector3();
    for (const { box } of this.members.values()) sum.add(box.getCenter(c));
    return sum.divideScalar(this.members.size);
  }

  /** Outlines `ids` on `state`, each fence in the shape `joins` reads; a member whose pose is
   *  unchanged keeps its mask body. */
  show(state: GridState, ids: readonly string[], joins: JoinsRead = {}): void {
    const keep = new Set(ids);
    for (const [id, member] of this.members) if (!keep.has(id)) this.remove(id, member);
    ids.forEach((id) => {
      const obj = state.objects.get(id);
      if (!obj) return;
      const floor = bodyFloorY(state, obj);
      const pose = bodyPose(state, obj, this.modelQuality(), floor, joins);
      const existing = this.members.get(id);
      if (existing?.pose === pose) return;
      if (existing) this.remove(id, existing);
      const body = objectBody(state, obj, this.modelQuality(), joins);
      if (body === undefined) return;
      const geometry = body?.geometry ?? new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(flatBodyTriangles(state, obj), 3));
      const material = new THREE.ShaderMaterial({
        vertexShader: MASK_VERTEX, fragmentShader: MASK_FRAGMENT, side: THREE.DoubleSide,
        uniforms: { uId: { value: new THREE.Vector2() }, uFloor: { value: body ? floor : -Infinity } },
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.matrixAutoUpdate = false;
      if (body) mesh.matrix.copy(body.matrix);
      mesh.frustumCulled = false;
      mesh.updateMatrixWorld(true);
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      this.maskScene.add(mesh);
      this.members.set(id, { mesh, pose, owned: !body, box: geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld) });
    });
    let n = 0;
    for (const { mesh } of this.members.values()) {
      n++;
      mesh.material.uniforms.uId!.value.set((n & 255) / 255, (n >> 8 & 255) / 255);
    }
  }

  /** Renders the masks for the frame `camera` draws at `size` device px on a canvas of `cssHeight`;
   *  once per frame, before the scene. */
  render(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, size: { width: number; height: number }, cssHeight: number): void {
    const on = this.members.size > 0 && this.opacity > 0 && size.width > 0 && size.height > 0;
    const pr = size.height / Math.max(1, cssHeight);
    const rect = on ? this.screenRect(camera, size, WIDTH * pr) : null;
    this.edge.visible = !!rect;
    if (!rect) return;
    if (this.front.width !== size.width || this.front.height !== size.height) this.front.setSize(size.width, size.height);
    const target = renderer.getRenderTarget();
    renderer.getClearColor(this.clearColor);
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.front);
    renderer.render(this.maskScene, camera);
    renderer.setRenderTarget(target);
    renderer.setClearColor(this.clearColor, alpha);
    const u = this.edge.material.uniforms;
    u.uRect!.value.copy(rect);
    u.uSize!.value.set(size.width, size.height);
    u.uHalf!.value = Math.min(MAX_REACH, WIDTH * pr / 2);
    u.uOpacity!.value = this.look.opacity * this.opacity;
    u.uNear!.value = camera.near;
    u.uFar!.value = camera.far;
  }

  dispose(): void {
    for (const [id, member] of this.members) this.remove(id, member);
    this.edge.removeFromParent();
    this.edge.material.dispose();
    this.edge.geometry.dispose();
    this.front.depthTexture?.dispose();
    this.front.dispose();
  }

  /** The members' screen bounds in NDC, widened by the line; null when none is in front of the camera. */
  private screenRect(camera: THREE.PerspectiveCamera, size: { width: number; height: number }, linePx: number): THREE.Vector4 | null {
    camera.updateMatrixWorld();
    const matrix = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const v = new THREE.Vector4();
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, behind = false, any = false;
    for (const { box } of this.members.values()) {
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z, 1).applyMatrix4(matrix);
        if (v.w <= camera.near * 0.5) { behind = true; continue; }
        any = true;
        minX = Math.min(minX, v.x / v.w); maxX = Math.max(maxX, v.x / v.w);
        minY = Math.min(minY, v.y / v.w); maxY = Math.max(maxY, v.y / v.w);
      }
    }
    if (!any) return null;
    if (behind) return new THREE.Vector4(-1, -1, 1, 1);
    const padX = 2 * (linePx + 2) / size.width, padY = 2 * (linePx + 2) / size.height;
    const rect = new THREE.Vector4(Math.max(-1, minX - padX), Math.max(-1, minY - padY), Math.min(1, maxX + padX), Math.min(1, maxY + padY));
    return rect.x < rect.z && rect.y < rect.w ? rect : null;
  }

  private edgeMesh(): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
    const material = new THREE.ShaderMaterial({
      vertexShader: EDGE_VERTEX, fragmentShader: EDGE_FRAGMENT,
      transparent: true, depthWrite: false, toneMapped: false,
      uniforms: {
        uFront: { value: this.front.texture }, uFrontDepth: { value: this.front.depthTexture },
        uRect: { value: new THREE.Vector4(-1, -1, 1, 1) }, uSize: { value: new THREE.Vector2(1, 1) }, uHalf: { value: 1 },
        uOpacity: { value: 0 }, uColor: { value: new THREE.Color(this.look.stroke).convertSRGBToLinear() },
        uNear: { value: 0.1 }, uFar: { value: 1000 }, uSlack: { value: DEPTH_SLACK },
      },
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    mesh.name = 'selection-silhouette';
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    mesh.visible = false;
    return mesh;
  }

  private remove(id: string, member: Member): void {
    member.mesh.removeFromParent();
    member.mesh.material.dispose();
    if (member.owned) member.mesh.geometry.dispose();
    this.members.delete(id);
  }
}
