import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import * as THREE from 'three';
import { NEAR_AMONG, nearPlaneOver, steepestDrop } from '../../../../view/map3d/camera/depth-range';
import { draws, reader, runs } from '../../../_support/property';

const FAR = 1500;

/** A camera at a drawn pose, looking at a drawn point, with a drawn field of view, shape and roll. */
function drawnCamera(next: () => number): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(20 + next() * 70, 0.4 + next() * 2.4, NEAR_AMONG, FAR);
  camera.position.set((next() - 0.5) * 400, next() * 320 - 20, (next() - 0.5) * 400);
  camera.up.set((next() - 0.5) * 0.6, 1, (next() - 0.5) * 0.6).normalize();
  camera.lookAt((next() - 0.5) * 200, next() * 12, (next() - 0.5) * 200);
  camera.updateMatrixWorld();
  return camera;
}

function nearFor(camera: THREE.PerspectiveCamera, ceiling: number): number {
  const tanY = Math.tan((camera.fov * Math.PI) / 360);
  return nearPlaneOver(camera.position.y - ceiling, steepestDrop(camera.matrixWorld.elements, tanY * camera.aspect, tanY), camera.far);
}

describe('the 3D camera\'s near plane', () => {
  it('cuts away nothing under the ceiling that the view shows', () => {
    fc.assert(fc.property(draws(60), (list) => {
      const next = reader(list);
      const camera = drawnCamera(next);
      const ceiling = next() * 30;
      const near = nearFor(camera, ceiling);
      expect(near).toBeGreaterThanOrEqual(NEAR_AMONG);
      expect(near).toBeLessThan(FAR);
      const tanY = Math.tan((camera.fov * Math.PI) / 360);
      for (let i = 0; i < 20; i++) {
        // The ray through a point of the view, scaled to one unit of view depth.
        const ray = new THREE.Vector3((next() * 2 - 1) * tanY * camera.aspect, (next() * 2 - 1) * tanY, -1)
          .applyMatrix4(camera.matrixWorld).sub(camera.position);
        // A camera under the ceiling keeps the closest plane, and a ray that never goes down meets nothing.
        if (camera.position.y <= ceiling) { expect(near).toBe(NEAR_AMONG); continue; }
        if (ray.y >= 0) continue;
        // The closest plane is the one the fade and the ground clearance answer for.
        if (near > NEAR_AMONG) expect((camera.position.y - ceiling) / -ray.y).toBeGreaterThan(near);
      }
    }), runs(300));
  });

  it('stands further out the higher the camera is over the ceiling', () => {
    const camera = new THREE.PerspectiveCamera(55, 1.6, NEAR_AMONG, FAR);
    const nearAt = (height: number): number => {
      camera.position.set(0, height, height);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      return nearFor(camera, 20);
    };
    expect(nearAt(10)).toBe(NEAR_AMONG);
    expect(nearAt(60)).toBeGreaterThan(10);
    expect(nearAt(200)).toBeGreaterThan(nearAt(60));
  });
});
