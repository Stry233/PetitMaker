/**
 * The fish overlay in 3D: one translucent quad per tile a fish can spawn on, laid a hair above that
 * tile's water surface in the tag's colour. The mesh is rebuilt a moment after an edit or a toggle;
 * the reading is `tools/spawn`.
 */
import * as THREE from 'three';
import { getCell } from '../../../core/model/grid-model';
import { TerrainType, type GridState } from '../../../core/model/types';
import { TERRAIN_GRID } from '../../../core/game/profile';
import { gridSize } from '../../../core/grid/grid-convert';
import { SPAWN_TINT } from '../../../config/spawn/spawn-tints';
import type { FishOverlay, FishTag } from '../../../state/display/fish-overlay';
import { classBit, readSpawns } from '../../../tools/spawn';
import { cellCornerWorld, waterSurfaceY } from '../geometry/coords';

/** Which tag a tile shows when it carries several, first match wins. */
const ORDER: readonly FishTag[] = ['waterfall', 'lake-high', 'lake-low', 'river'];
/** Every fish tag is drawn on its tile's water surface; a waterfall tile is the water below a fall. */
const DRAWN: ReadonlySet<FishTag> = new Set<FishTag>(['waterfall', 'river', 'lake-low', 'lake-high']);
const TINT_ALPHA = 0.7;
/** How far above the water the tint lies, in world units, enough to win the depth test and no more. */
const LIFT = 0.006;
/** Redraws wait this long after an edit, as the 2D layer's do. */
const REBUILD_MS = 150;

/** Owns the tint mesh and keeps it in step with the map's edits and the overlay's toggles. */
export class FishTint3D {
  private overlay: FishOverlay | null = null;
  private mesh: THREE.Mesh | null = null;
  private readonly material = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  private dirty = true;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly state: () => GridState | null,
    private readonly requestRender: () => void,
  ) {}

  setOverlay(overlay: FishOverlay | null): void {
    const was = this.overlay;
    this.overlay = overlay;
    if (!overlay) { if (this.mesh) this.mesh.visible = false; this.requestRender(); return; }
    if (!was || was.tags !== overlay.tags) this.dirty = true;
    this.rebuildSoon(0);
  }

  /** The map was edited or swapped. */
  markDirty(): void {
    this.dirty = true;
    if (this.overlay) this.rebuildSoon(REBUILD_MS);
  }

  dispose(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.drop();
    this.material.dispose();
  }

  private drop(): void {
    if (!this.mesh) return;
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh = null;
  }

  private rebuildSoon(ms: number): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; this.rebuild(); }, ms);
  }

  private rebuild(): void {
    const overlay = this.overlay;
    const state = this.state();
    if (!overlay || !state) return;
    if (this.dirty || !this.mesh) {
      this.drop();
      const { width, height } = state.template;
      const r = readSpawns(state);
      const size = gridSize(TERRAIN_GRID);
      const bits = ORDER.filter((t) => DRAWN.has(t)).map((t) => [t, classBit(t)] as const);
      const positions: number[] = [], colors: number[] = [], index: number[] = [];
      for (let i = 0; i < r.W * r.H; i++) {
        const m = r.mask[i]!;
        const tag = m ? bits.find(([t, bit]) => (m & bit) !== 0 && overlay.tags[t])?.[0] : undefined;
        if (!tag) continue;
        const x = i % r.W, y = (i / r.W) | 0;
        const terrain = getCell(state.cells, x, y)?.terrain;
        if (!terrain || terrain.type !== TerrainType.Water) continue;
        const h = waterSurfaceY(terrain.elevation) + LIFT;
        const c = cellCornerWorld(x, y, width, height, TERRAIN_GRID);
        const hex = SPAWN_TINT[tag];
        const rgb = new THREE.Color(hex);
        const base = positions.length / 3;
        for (const [dx, dz] of [[0, 0], [size, 0], [size, size], [0, size]] as const) {
          positions.push(c.x + dx, h, c.z + dz);
          colors.push(rgb.r, rgb.g, rgb.b, TINT_ALPHA);
        }
        index.push(base, base + 2, base + 1, base, base + 3, base + 2);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
      geo.setIndex(index);
      this.mesh = new THREE.Mesh(geo, this.material);
      this.mesh.renderOrder = 10;
      this.scene.add(this.mesh);
      this.dirty = false;
    }
    if (this.mesh) this.mesh.visible = true;
    this.requestRender();
  }
}
