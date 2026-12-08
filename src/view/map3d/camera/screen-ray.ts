/** Screen and world through a camera: the ray under a screen point and the screen point of a world
 *  point, both measured in a box's CSS pixels (a canvas's viewport rect, or a view at the origin). */
import * as THREE from 'three';

/** A screen box: the rect the camera's view fills, in CSS pixels. */
interface ScreenFrame { left: number; top: number; width: number; height: number }

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const projected = new THREE.Vector3();

/** The world ray through screen point `(sx, sy)`, in a shared raycaster valid until the next call. */
export function screenRay(camera: THREE.Camera, sx: number, sy: number, frame: ScreenFrame): THREE.Raycaster {
  ndc.set(((sx - frame.left) / frame.width) * 2 - 1, -((sy - frame.top) / frame.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  return raycaster;
}

/** The screen point world point `(x, y, z)` projects to. */
export function worldToScreen(camera: THREE.Camera, x: number, y: number, z: number, frame: ScreenFrame): { x: number; y: number } {
  projected.set(x, y, z).project(camera);
  return { x: frame.left + ((projected.x + 1) / 2) * frame.width, y: frame.top + ((1 - projected.y) / 2) * frame.height };
}
