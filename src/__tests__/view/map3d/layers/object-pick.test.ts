/** A press in 3D lands on the object whose model is under the pointer, wherever that object was
 *  placed since the last press, moved or put back. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { world } from '../../../spec/_world';
import { ObjectLayer3D } from '../../../../view/map3d/layers/object-layer';
import { loadModels } from '../../../../view/map3d/models/registry';

const ROSE = 'flower-rose';

/** The id the layer's meshes report under a ray dropped straight down on the middle of `id`. */
function pickDownOn(layer: ObjectLayer3D, id: string): string | undefined {
  const box = layer.boundingBox(id);
  if (!box) throw new Error(`${id} has no body`);
  const centre = box.getCenter(new THREE.Vector3());
  const rc = new THREE.Raycaster(new THREE.Vector3(centre.x, box.max.y + 20, centre.z), new THREE.Vector3(0, -1, 0));
  return layer.pick(rc)?.id;
}

describe('picking objects in 3D', () => {
  it('hits an object placed after an earlier pick, far from everything picked before', async () => {
    await loadModels([ROSE]);
    const w = world();
    const at = w.openGround(30, 30);
    const first = w.place(ROSE, at.x, at.y);
    expect(first.ok).toBe(true);
    const layer = new ObjectLayer3D({
      scene: new THREE.Scene(),
      sharedMat: new THREE.MeshBasicMaterial(),
      modelMat: new THREE.MeshBasicMaterial(),
      state: () => w.state,
      hiddenLayers: () => new Set(), contentShows: () => true,
      quality: () => 'full',
      running: () => true,
      requestRender: () => {},
      modelsArrived: () => {},
    });
    layer.buildAll();
    expect(pickDownOn(layer, first.id!)).toBe(first.id);

    const far = w.place(ROSE, at.x + 28, at.y + 28);
    expect(far.ok).toBe(true);
    layer.add(w.object(far.id!)!);
    expect(pickDownOn(layer, far.id!)).toBe(far.id);

    // The first object leaves; the far one moves into its slot and is hit there.
    layer.remove(first.id!);
    expect(pickDownOn(layer, far.id!)).toBe(far.id);
  });
});
