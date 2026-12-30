/** Hiding a layer in 3D hides the objects standing on it: an object on the ground is on the layer of
 *  the ground under it, whatever height the map recorded for it when it was laid. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { TerrainType, world } from '../../../spec/_world';
import { ObjectLayer3D } from '../../../../view/map3d/layers/object-layer';
import { loadModels } from '../../../../view/map3d/models/registry';

const LAMP = 'decoration-floradise-streetlamp';

describe('hidden layers in 3D', () => {
  it('hide an object on half cells by the ground under it, not by its recorded height', async () => {
    await loadModels([LAMP]);
    const w = world();
    const at = w.openGround(6, 6);
    // A layer-1 block on the terrain cell above-left of the lamp's footprint, which covers (x + 1, y + 1).
    expect(w.stroke([at], TerrainType.Mountain, 1).ok).toBe(true);
    const placed = w.place(LAMP, at.x + 0.5, at.y + 0.5);
    expect(placed.ok).toBe(true);
    // As a map an earlier build saved holds it: recorded at the block's height beside it.
    const lamp = { ...w.object(placed.id!)!, elevation: 1 };
    w.state.objects.set(lamp.id, lamp);

    const drawnWith = (hidden: number): boolean => {
      const layer = new ObjectLayer3D({
        scene: new THREE.Scene(), sharedMat: new THREE.MeshBasicMaterial(), modelMat: new THREE.MeshBasicMaterial(),
        state: () => w.state, hiddenLayers: () => new Set([hidden]), contentShows: () => true, quality: () => 'full', running: () => true,
        requestRender: () => {}, modelsArrived: () => {},
      });
      layer.buildAll();
      const box = layer.boundingBox(lamp.id);
      if (!box) return false;
      const centre = box.getCenter(new THREE.Vector3());
      const rc = new THREE.Raycaster(new THREE.Vector3(centre.x, box.max.y + 20, centre.z), new THREE.Vector3(0, -1, 0));
      return layer.pick(rc)?.id === lamp.id;
    };
    expect(drawnWith(1), 'the block\'s layer hidden').toBe(true);
    expect(drawnWith(0), 'the ground\'s layer hidden').toBe(false);
  });
});
