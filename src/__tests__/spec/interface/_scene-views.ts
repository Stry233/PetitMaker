/**
 * The 3D map's views staged without a canvas: the scene's own camera and view class over a spec
 * world's walking world, so a test presses the same verbs the page does and reads the camera and
 * the scene's objects as the renderer would draw them.
 */
import * as THREE from 'three';
import type { SceneView } from '../../../state/display/scene-view';
import { islandBounds } from '../../../view/map3d/camera/controls';
import { SceneCamera, maxHeight } from '../../../view/map3d/camera/scene-camera';
import { SceneViews } from '../../../view/map3d/camera/scene-views';
import { createProximityFade } from '../../../view/map3d/draw/proximity-fade';
import { layerToY, mapCenterOffset } from '../../../view/map3d/geometry/coords';
import { pickSurface, surfaceHeightAt } from '../../../view/map3d/geometry/terrain/pick';
import { anchorMiddle } from '../../../view/map3d/geometry/walk/walk-world';
import type { SpecWorld } from '../_world';
import { walkingWorld, type Drawn } from './_walk';

export interface StagedViews {
  /** The free camera's verbs and the views', as the pointer machine and the rail reach them. */
  camera: SceneCamera;
  /** Changes view and runs the move there to its end. */
  go(view: SceneView): void;
  /** Changes view and stops a moment into the move. */
  set(view: SceneView): void;
  /** Runs whatever is in flight to its end. */
  land(): void;
  /** Draws one frame, a sixtieth of a second on. */
  frame(): void;
  /** Where the lens stands on the ground. */
  lens(): { x: number; z: number };
  /** The camera as it is posed now: where it stands, the way it looks and its field of view. */
  pose(): { at: number[]; looks: number[]; fov: number };
  /** The photo lens as the views last told the store. */
  lensAsked(): number;
  /** Whether the standing mark is drawn: the one thing the views put in the scene that casts a shadow. */
  markShown(): boolean;
}

/** The views of `w` as the 3D scene stages them, its camera framed on the whole map and at rest. */
export function stagedViews(w: SpecWorld, drawn?: Drawn): StagedViews {
  const scene = new THREE.Scene();
  const dom = document.createElement('div');
  const top = layerToY(maxHeight(w.state));
  const { width, height } = w.state.template;
  const camera = new SceneCamera(1.6, dom, {
    requestRender: () => {}, viewportChanged: () => {}, template: () => w.state.template, viewHeight: () => 900,
    groundAt: (x, z) => surfaceHeightAt(w.state, x, z),
  });
  camera.frame(islandBounds(w.state.template, top));
  camera.beginIntro(false);
  const walk = walkingWorld(w, drawn);
  const half = mapCenterOffset(width, height);
  const views = new SceneViews({
    camera: camera.camera, controls: camera.controls, scene, dom, fade: createProximityFade(),
    world: () => walk,
    largeBoxes: () => [],
    pickGround: (o, d) => pickSurface(w.state, { x: o.x, y: o.y, z: o.z }, { x: d.x, y: d.y, z: d.z })?.point ?? null,
    highestGround: () => top,
    halfExtent: () => ({ x: half.x, z: half.z }),
    viewHeight: () => 900,
    requestRender: () => {},
    settleFree: () => { camera.landIntro(); camera.camTween = null; camera.cancelGlides(); },
    freeFramed: () => camera.restsFramed(),
    freeMoved: () => camera.leftFraming(),
    anchorPlace: () => anchorMiddle(w.state),
    framedBearing: () => camera.framedBearing(),
    recastShadows: () => {},
    lensChanged: (lens) => { views.setLens(lens); lensNow = lens; },
  });
  let lensNow = 1;
  camera.sceneViews = views;
  // Frames a tenth of a second apart on a clock that starts a minute on, past the longest move
  // (a move starts on the page's own clock), until the views owe no further frame.
  let clock = performance.now() + 60_000;
  const land = (): void => { for (let i = 0; i < 400; i++) { clock += 100; if (!views.tick(clock)) return; } throw new Error('the views never came to rest'); };
  const casts = (o: THREE.Object3D): boolean => { let found = false; o.traverse((part) => { if (part.castShadow) found = true; }); return found; };
  return {
    camera,
    go: (view) => { views.setView(view); land(); },
    set: (view) => { views.setView(view); views.tick(performance.now() + 16); },
    land,
    frame: () => { clock += 1000 / 60; views.tick(clock); },
    lens: () => ({ x: camera.camera.position.x, z: camera.camera.position.z }),
    pose: () => ({ at: camera.camera.position.toArray(), looks: camera.camera.getWorldDirection(new THREE.Vector3()).toArray(), fov: camera.camera.fov }),
    lensAsked: () => lensNow,
    markShown: () => scene.children.some((o) => o.visible && casts(o)),
  };
}
