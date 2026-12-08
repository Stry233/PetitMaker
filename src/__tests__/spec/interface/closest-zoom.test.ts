/** The 3D view's closest zoom as a function of the view's shape alone, and the camera kept above the ground. */
import { describe, expect } from 'vitest';
import * as THREE from 'three';
import { spec } from '../../_support/spec';
import { makeCamera } from '../../../view/map3d/camera/controls';
import { CLOSEST_CELLS_ACROSS, closestOrbitDistance } from '../../../view/map3d/camera/camera-pose';
import { GROUND_LIFT, liftOrbit } from '../../../view/map3d/camera/ground-lift';
import { GROUND_SLAB_Y, layerToY } from '../../../view/map3d/geometry/coords';

/** Cells across the view's width and height, at the orbit point, with the camera at the closest zoom
 *  looking at it from `tilt` radians above the ground. A world unit is one cell. */
function cellsAcross(aspect: number, tilt: number): { wide: number; high: number } {
  const camera = makeCamera(aspect);
  const d = closestOrbitDistance(camera.fov, camera.aspect);
  camera.position.set(0, d * Math.sin(tilt), d * Math.cos(tilt));
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  // A point one cell from the orbit point across the screen, in the plane facing the camera.
  const ndcPerCellX = right.project(camera).x;
  const ndcPerCellY = up.project(camera).y;
  return { wide: 2 / ndcPerCellX, high: 2 / ndcPerCellY };
}

describe('the closest 3D zoom', () => {
  spec('UI-91', 'shows about seven cells across the shorter side of any view shape', () => {
    const shapes = [390 / 844, 820 / 1180, 1, 1180 / 820, 1440 / 900, 2560 / 1080];
    for (const aspect of shapes) for (const tilt of [0.3, 0.9, 1.4]) {
      const { wide, high } = cellsAcross(aspect, tilt);
      expect(Math.min(wide, high)).toBeCloseTo(CLOSEST_CELLS_ACROSS, 6);
      expect(Math.max(wide, high)).toBeGreaterThanOrEqual(CLOSEST_CELLS_ACROSS - 1e-6);
      if (aspect < 1) expect(wide).toBeLessThan(high);
    }
  });

  spec('UI-91', 'follows the view turning upright or wide', () => {
    const fov = makeCamera(1).fov;
    const upright = closestOrbitDistance(fov, 390 / 844), wide = closestOrbitDistance(fov, 844 / 390);
    // Upright, the narrow width holds the seven cells, so the camera stands further back.
    expect(upright).toBeGreaterThan(wide * 2);
    expect(closestOrbitDistance(fov, 844 / 390)).toBeCloseTo(closestOrbitDistance(fov, 1), 9);
  });

  /** The 3D camera's tilt clamps (`controls.ts:makeControls`) and a far dolly limit. */
  const LIMITS = { minPolar: 0.45, maxRadius: 400 };
  const flat = () => GROUND_SLAB_Y;
  /** A nine-layer plateau east of x = 2 beside flat ground. */
  const cliff = (x: number) => (x > 2 ? layerToY(9) : GROUND_SLAB_Y);
  const eye = (t: { x: number; y: number; z: number }, p: { theta: number; phi: number; radius: number }) => ({
    x: t.x + p.radius * Math.sin(p.phi) * Math.sin(p.theta), y: t.y + p.radius * Math.cos(p.phi), z: t.z + p.radius * Math.sin(p.phi) * Math.cos(p.theta),
  });

  spec('UI-91', 'keeps the closest zoom on flat ground, tilting a low view up to stand above the ground', () => {
    const target = { x: 0, y: 0.4, z: 0 };
    for (const aspect of [390 / 844, 1440 / 900]) {
      const radius = closestOrbitDistance(makeCamera(aspect).fov, aspect);
      for (const phi of [0.5, 1, 1.15, 1.3, 1.52]) {
        const shown = liftOrbit(target, { theta: 0.3, phi, radius }, flat, LIMITS);
        expect(shown.radius).toBe(radius);
        expect(eye(target, shown).y - GROUND_SLAB_Y).toBeGreaterThanOrEqual(GROUND_LIFT - 1e-9);
        if (eye(target, { theta: 0.3, phi, radius }).y - GROUND_SLAB_Y >= GROUND_LIFT) expect(shown.phi).toBe(phi);
        else expect(shown.phi).toBeLessThan(phi);
      }
    }
  });

  spec('UI-91', 'rises smoothly over a cliff while orbiting or zooming, and gives the tilt back away from it', () => {
    const target = { x: 0, y: 2.4, z: 0 };
    const closest = closestOrbitDistance(makeCamera(1440 / 900).fov, 1440 / 900);
    const sweeps = [
      Array.from({ length: 721 }, (_, k) => ({ theta: (k / 720) * 2 * Math.PI, phi: 1.3, radius: closest })),
      Array.from({ length: 601 }, (_, k) => ({ theta: Math.PI / 2, phi: 1.3, radius: closest + (k / 600) * 30 })),
    ];
    for (const sweep of sweeps) {
      let last: ReturnType<typeof eye> | null = null;
      for (const want of sweep) {
        const p = eye(target, liftOrbit(target, want, cliff, LIMITS));
        // Over the plateau as over the flat, the camera stands well above the ground beneath it.
        expect(p.y - cliff(p.x)).toBeGreaterThan(GROUND_LIFT - 1.5);
        // A small step of the hand moves the camera a small step: no jump at the cliff's edge.
        const before = last;
        if (before) expect(Math.hypot(p.x - before.x, p.y - before.y, p.z - before.z)).toBeLessThan(0.5);
        last = p;
      }
    }
    const away = { x: -40, y: 2.4, z: 0 }, want = { theta: 1, phi: 1.3, radius: closest };
    expect(liftOrbit(away, want, cliff, LIMITS)).toEqual(want);
  });
});
