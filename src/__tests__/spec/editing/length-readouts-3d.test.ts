// @vitest-environment jsdom
/** A measurement in the 3D view: its count keeps one size on screen while the camera comes near or goes far. */
import { afterEach, beforeEach, describe, expect } from 'vitest';
import * as THREE from 'three';
import { spec } from '../../_support/spec';
import { stubCanvasContext } from '../../_support/canvas-context';
import { makeState } from '../../_support/map-state';
import { AnnotationLayer3D } from '../../../view/map3d/layers/annotation-layer';
import type { AnnotationsState, MeasureNote } from '../../../core/model/annotation/annotations';

/** A context whose every member is a no-op, with text a fixed width. */
const context = new Proxy({}, {
  get: (_t, key) => (key === 'measureText'
    ? () => ({ width: 16, actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 1 })
    : () => {}),
  set: () => true,
});

const VIEW = { width: 1200, height: 800 };

/** A measurement nine cells long across the middle of the map. */
const measure: MeasureNote = { kind: 'measure', id: 'm', color: '#38BDF8', points: [{ x: 14, y: 20 }, { x: 22, y: 20 }] };
const notes = (): AnnotationsState => ({ items: [measure], visible: true, locked: false });

/** The count's plate: the one part drawn as a flat plane in the map. */
function plate(layer: AnnotationLayer3D): THREE.Mesh {
  const found: THREE.Mesh[] = [];
  layer.group.traverse((o) => { if ((o as THREE.Mesh).geometry?.type === 'PlaneGeometry') found.push(o as THREE.Mesh); });
  expect(found).toHaveLength(1);
  return found[0]!;
}

/** The plate's height on screen, in css px, seen by `camera`. */
function screenHeight(mesh: THREE.Mesh, camera: THREE.PerspectiveCamera): number {
  mesh.updateMatrixWorld(true);
  mesh.geometry.computeBoundingBox();
  const { min, max } = mesh.geometry.boundingBox!;
  const ys = [[min.x, min.y], [max.x, min.y], [min.x, max.y], [max.x, max.y]]
    .map(([x, y]) => new THREE.Vector3(x, y, 0).applyMatrix4(mesh.matrixWorld).project(camera).y);
  return ((Math.max(...ys) - Math.min(...ys)) / 2) * VIEW.height;
}

/** A camera looking down at `target` from the south at the 3D view's tilt, `distance` away. */
function cameraAt(target: THREE.Vector3, distance: number): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(40, VIEW.width / VIEW.height, 0.1, 1000);
  const tilt = (55 * Math.PI) / 180;
  camera.position.set(target.x, target.y + distance * Math.sin(tilt), target.z + distance * Math.cos(tilt));
  camera.lookAt(target);
  camera.updateMatrixWorld(true);
  return camera;
}

describe('a measurement in the 3D view', () => {
  let restore: () => void = () => {};
  beforeEach(() => { const spy = stubCanvasContext(context); restore = () => spy.mockRestore(); });
  afterEach(() => restore());

  spec('EDIT-106', 'its count keeps one size on screen when the camera goes four times as far', () => {
    const layer = new AnnotationLayer3D();
    layer.update(makeState(40, 40), notes(), { draft: null, tagLabel: () => '' });
    const target = plate(layer).position.clone();
    const sizes = [12, 48].map((distance) => {
      const camera = cameraAt(target, distance);
      layer.fitLabels(camera, VIEW.height);
      return screenHeight(plate(layer), camera);
    });
    expect(sizes[0]).toBeGreaterThan(10);
    expect(sizes[1]! / sizes[0]!).toBeCloseTo(1, 2);
    layer.dispose();
  });

  spec('EDIT-106', 'a press on its count selects it wherever the count stands', () => {
    const layer = new AnnotationLayer3D();
    layer.update(makeState(40, 40), notes(), { draft: null, tagLabel: () => '' });
    const target = plate(layer).position.clone();
    for (const distance of [12, 48]) {
      const camera = cameraAt(target, distance);
      layer.fitLabels(camera, VIEW.height);
      const centre = plate(layer).position.clone().project(camera);
      const sx = ((centre.x + 1) / 2) * VIEW.width, sy = ((1 - centre.y) / 2) * VIEW.height;
      expect(layer.pickLabel(sx, sy, camera, { left: 0, top: 0, ...VIEW }), `at ${distance}`).toBe('m');
    }
    layer.dispose();
  });
});
