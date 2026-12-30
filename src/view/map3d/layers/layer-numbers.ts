/** The layer numbers in the 3D view: every mark of the map in one draw, laid anew when the ground changed. */
import * as THREE from 'three';
import { onFontsSettled } from '../../../assets/fonts/settled';
import type { GridState } from '../../../core/model/types';
import { limitSides, planNumbers } from '../../shared/terrain/number-cells';
import { paintNumberAtlas, type NumberAtlas } from '../../shared/terrain/number-atlas';
import { numberMarks, quadIndices } from '../../shared/terrain/number-marks';
import { numberMarkGeometry } from '../geometry/terrain/passive-geometry';

/** Over the roads, which lie under the numbers and write no depth, and under every outline. */
const NUMBERS_ORDER = 2;

export class LayerNumbers3D {
  private shown: { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; atlas: NumberAtlas; stopFonts: () => void } | null = null;

  /** The ground changed since the numbers were laid on it. */
  private stale = true;

  constructor(private readonly scene: THREE.Scene, private readonly requestRender: () => void) {}

  groundChanged(): void {
    this.stale = true;
  }

  /** Shows the numbers of `state`, laid on its ground as it is now. */
  show(state: GridState, hiddenLayers: ReadonlySet<number>): void {
    this.shown ??= this.mount();
    const { mesh, atlas } = this.shown;
    mesh.visible = true;
    if (!this.stale) return;
    this.stale = false;
    const marks = numberMarks(planNumbers(state, hiddenLayers), limitSides(state), atlas);
    const { positions, uvs } = numberMarkGeometry(marks, state.template);
    mesh.geometry.dispose();
    mesh.geometry = new THREE.BufferGeometry();
    mesh.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    mesh.geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    mesh.geometry.setIndex(new THREE.BufferAttribute(quadIndices(marks.count), 1));
  }

  hide(): void {
    if (this.shown) this.shown.mesh.visible = false;
  }

  dispose(): void {
    if (!this.shown) return;
    const { mesh, stopFonts } = this.shown;
    stopFonts();
    this.scene.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.map?.dispose();
    mesh.material.dispose();
    this.shown = null;
  }

  private mount(): NonNullable<LayerNumbers3D['shown']> {
    const atlas = paintNumberAtlas();
    const map = new THREE.CanvasTexture(atlas.canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    // It spans the map, so it is in view whenever the ground is.
    mesh.frustumCulled = false;
    mesh.renderOrder = NUMBERS_ORDER;
    this.scene.add(mesh);
    // The digits are painted in the face the browser has at that moment.
    const stopFonts = onFontsSettled(() => {
      if (!this.shown) return;
      this.shown.atlas = paintNumberAtlas();
      map.image = this.shown.atlas.canvas;
      map.needsUpdate = true;
      this.stale = true;
      this.requestRender();
    });
    return { mesh, atlas, stopFonts };
  }
}
