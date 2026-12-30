/** The 3D view gives back the model arrays a renderer has uploaded, and nothing it draws or reads
 *  changes: the next scene of the same map uploads the same geometry (an export's still, a scene
 *  rebuilt after a lost context), and bounds, picks, outlines and the walking world read an uploaded
 *  model as they read one never uploaded. */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { world, type SpecWorld } from '../../../spec/_world';
import type { GridState } from '../../../../core/model/types';
import { BodyOutlines3D } from '../../../../view/map3d/layers/body-outlines';
import { ObjectLayer3D } from '../../../../view/map3d/layers/object-layer';
import { leaseModelCaches } from '../../../../view/map3d/models/cache-lease';
import { loadModels } from '../../../../view/map3d/models/registry';
import { SceneWalk } from '../../../../view/map3d/scene/scene-walk';

const FENCE = 'decoration-darkwood-fence';
const ROSE = 'flower-rose';
const LAMP = 'decoration-floradise-streetlamp';

/** A built 3D object layer drawing `state`'s objects, as one scene holds it. */
function sceneOf(state: GridState): ObjectLayer3D {
  const layer = new ObjectLayer3D({
    scene: new THREE.Scene(), sharedMat: new THREE.MeshBasicMaterial(), modelMat: new THREE.MeshBasicMaterial(),
    state: () => state, hiddenLayers: () => new Set(), contentShows: () => true, quality: () => 'full', running: () => true,
    requestRender: () => {}, modelsArrived: () => {},
  });
  layer.buildAll();
  return layer;
}

/** A map with a rose, a lamp and fences joined in a corner and a run, so several shapes are drawn. */
function furnished(): { w: SpecWorld; ids: string[] } {
  const w = world();
  const at = w.openGround(8, 8);
  const cells: [string, number, number][] = [
    [FENCE, 0, 0], [FENCE, 1, 0], [FENCE, 2, 0], [FENCE, 2, 1], [FENCE, 2, 2], [FENCE, 0, 4], [ROSE, 5, 1], [LAMP, 5, 5],
  ];
  const ids = cells.map(([id, dx, dy]) => {
    const out = w.place(id, at.x + dx, at.y + dy);
    if (!out.ok) throw new Error(`${id} refused at ${dx},${dy}: ${out.refusedBy.join(', ')}`);
    return out.id!;
  });
  return { w, ids };
}

/** What a renderer does with every geometry of a scene it holds no buffers for, as three's
 *  `WebGLAttributes` does it: reads each attribute's array whole, then tells the attribute it was
 *  uploaded. Returns the arrays it was handed, by group and attribute. */
function upload(layer: ObjectLayer3D): Map<string, THREE.TypedArray> {
  const sent = new Map<string, THREE.TypedArray>();
  for (const [key, group] of layer.groups) {
    for (const [name, held] of Object.entries(group.mesh.geometry.attributes)) {
      const attribute = held as THREE.BufferAttribute;
      const array = attribute.array;
      expect(array?.length, `${key} ${name}`).toBe(attribute.count * attribute.itemSize);
      sent.set(`${key} ${name}`, array);
      attribute.onUploadCallback();
    }
  }
  return sent;
}

const sameBytes = (a: THREE.TypedArray, b: THREE.TypedArray): boolean =>
  a.constructor === b.constructor && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

/** Everything the view reads from the drawn bodies of `ids` on the processor: bounds and the scene's
 *  top, the pick under a ray dropped on each, each traced outline and the walking world over each. */
function readings(state: GridState, layer: ObjectLayer3D, ids: readonly string[]) {
  const boxes = ids.map((id) => layer.boundingBox(id)!);
  const picks = boxes.map((box) => {
    const centre = box.getCenter(new THREE.Vector3());
    return layer.pick(new THREE.Raycaster(new THREE.Vector3(centre.x, box.max.y + 20, centre.z), new THREE.Vector3(0, -1, 0)))?.id;
  });
  const around = boxes.reduce((all, box) => all.union(box), new THREE.Box3());
  const camera = new THREE.PerspectiveCamera(40, 4 / 3, 0.1, 500);
  camera.position.copy(around.getCenter(new THREE.Vector3())).add(new THREE.Vector3(9, 12, 14));
  camera.lookAt(around.getCenter(new THREE.Vector3()));
  camera.updateProjectionMatrix();
  const drawn = new THREE.Group();
  new BodyOutlines3D(drawn, { camera, viewport: () => ({ width: 800, height: 600 }), nowMs: () => 0 }).show(state, ids);
  const outlines = drawn.children.map((mesh) => Array.from((mesh as THREE.Mesh).geometry.getAttribute('position').array));
  const walk = new SceneWalk({ state: () => state, drawn: (id) => layer.drawn(id), boundingBox: (id) => layer.boundingBox(id) }).world();
  const floors: unknown[] = [];
  for (const box of boxes) {
    for (let x = box.min.x - 0.25; x <= box.max.x + 0.25; x += 0.125) {
      for (let z = box.min.z - 0.25; z <= box.max.z + 0.25; z += 0.125) {
        floors.push([walk.floorAt(x, z)?.y ?? null, walk.floorFrom(x, z, box.max.y + 1)?.y ?? null, walk.roofed(x, z, 0.05)]);
      }
    }
  }
  return { boxes: boxes.map((box) => [box.min.toArray(), box.max.toArray()]), top: layer.top(), picks, outlines, floors };
}

describe('model arrays a renderer has uploaded', () => {
  beforeAll(async () => { await loadModels([FENCE, ROSE, LAMP]); });

  it('reach every later upload whole and equal: another renderer and a restored context draw the same scene', () => {
    const { w } = furnished();
    const scene = sceneOf(w.state);
    const first = upload(scene);
    expect([...first.keys()].filter((key) => key.includes('|')).length, 'joined fence shapes drawn').toBeGreaterThan(0);
    // A still's scene, or the scene built again after a context was lost for good: another renderer, the same map.
    const second = upload(sceneOf(w.state));
    expect([...second.keys()]).toEqual([...first.keys()]);
    for (const [key, array] of second) expect(sameBytes(array, first.get(key)!), key).toBe(true);
    // A renderer whose lost context came back uploads every attribute of its scene again.
    for (const [key, array] of upload(scene)) expect(sameBytes(array, first.get(key)!), key).toBe(true);
  });

  it('leave bounds, picks, outlines and the walking world reading a model as before its upload', () => {
    const { w, ids } = furnished();
    const uploaded = sceneOf(w.state);
    upload(uploaded);
    const after = readings(w.state, uploaded, ids);
    expect(after.picks).toEqual(ids);
    expect(after.outlines.every((outline) => outline.length > 0)).toBe(true);
    expect(after.floors.some((floor) => (floor as [number | null, number | null, boolean])[2])).toBe(true);
    // The last lease ends the caches, so the same map builds its models anew, none uploaded.
    leaseModelCaches()();
    const fresh = sceneOf(w.state);
    expect(readings(w.state, fresh, ids)).toEqual(after);
  });
});
