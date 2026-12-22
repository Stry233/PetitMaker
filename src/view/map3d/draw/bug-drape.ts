/**
 * The bug overlay in 3D: a translucent quad over each patch of open ground, and a dot floating over
 * each tree, shrub, flower and crop, drawn over everything so no canopy or hill hides it. Rebuilt a
 * moment after an edit or a toggle; the reading is `tools/spawn`.
 */
import * as THREE from 'three';
import { getCell } from '../../../core/model/grid-model';
import type { GridState } from '../../../core/model/types';
import { TERRAIN_GRID } from '../../../core/game/profile';
import { gridSize } from '../../../core/grid/grid-convert';
import { BUG_TINT } from '../../../config/spawn/bug-rules';
import type { BugOverlay } from '../../../state/display/bug-overlay';
import { bugTagsFor, readBugSpots, type BugReading } from '../../../tools/spawn';
import { cellCornerWorld, surfaceY } from '../geometry/coords';

const GROUND_ALPHA = 0.4;
/** How far above the ground the tint lies, in world units: over a road coating, under everything else. */
const LIFT = 0.03;
/** How high a dot floats over its object's ground, in world units, and its size on screen in pixels. */
const DOT_HEIGHT = 1.2;
const DOT_PX = 12;
const REBUILD_MS = 150;

/** A round dot with a white rim, for the points that mark the objects. */
function dotTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(32, 32, 31, 0, Math.PI * 2); ctx.fill();
  }
  return new THREE.CanvasTexture(canvas);
}

/** Owns the overlay's meshes and keeps them in step with the map's edits and the toggles. */
export class BugTint3D {
  private overlay: BugOverlay | null = null;
  private readonly group = new THREE.Group();
  private readonly ground = new THREE.MeshBasicMaterial({
    color: BUG_TINT.open, transparent: true, opacity: GROUND_ALPHA, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  private materials: THREE.PointsMaterial[] = [];
  private texture: THREE.CanvasTexture | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly state: () => GridState | null,
    private readonly requestRender: () => void,
  ) {}

  setOverlay(overlay: BugOverlay | null): void {
    this.overlay = overlay;
    this.group.visible = overlay !== null;
    if (overlay) this.rebuildSoon(0);
    else this.requestRender();
  }

  /** The map was edited or swapped. */
  markDirty(): void {
    if (this.overlay) this.rebuildSoon(REBUILD_MS);
  }

  dispose(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.drop();
    this.ground.dispose();
    this.texture?.dispose();
  }

  private drop(): void {
    this.scene.remove(this.group);
    for (const child of this.group.children) (child as THREE.Mesh).geometry.dispose();
    this.group.clear();
    for (const m of this.materials) m.dispose();
    this.materials = [];
  }

  private rebuildSoon(ms: number): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; this.rebuild(); }, ms);
  }

  private rebuild(): void {
    const overlay = this.overlay;
    const state = this.state();
    if (!overlay || !state) return;
    this.drop();
    const r = readBugSpots(state);
    if (overlay.tags.open) this.addGround(state, r);
    this.addDots(state, r, overlay);
    this.scene.add(this.group);
    this.requestRender();
  }

  private addGround(state: GridState, r: BugReading): void {
    const { width, height } = state.template;
    const half = gridSize(TERRAIN_GRID) / 2;
    const corner = cellCornerWorld(0, 0, width, height, TERRAIN_GRID);
    const positions: number[] = [], index: number[] = [];
    const quad = (hx: number, hy: number, span: number, y: number) => {
      const x = corner.x + hx * half, z = corner.z + hy * half, s = span * half, base = positions.length / 3;
      positions.push(x, y, z, x + s, y, z, x + s, y, z + s, x, y, z + s);
      index.push(base, base + 2, base + 1, base, base + 3, base + 2);
    };
    for (let cy = 0; cy < height; cy++) {
      for (let cx = 0; cx < width; cx++) {
        const i = cy * 2 * r.W + cx * 2;
        const halves = [[0, 0, i], [1, 0, i + 1], [0, 1, i + r.W], [1, 1, i + r.W + 1]] as const;
        if (!halves.some(([, , j]) => r.open[j])) continue;
        const y = surfaceY(getCell(state.cells, cx, cy)?.terrain?.elevation ?? 0) + LIFT;
        // A wholly open cell is one quad, so the mesh stays light.
        if (halves.every(([, , j]) => r.open[j])) quad(cx * 2, cy * 2, 2, y);
        else for (const [dx, dy, j] of halves) if (r.open[j]) quad(cx * 2 + dx, cy * 2 + dy, 1, y);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(index);
    const mesh = new THREE.Mesh(geo, this.ground);
    mesh.renderOrder = 9;
    this.group.add(mesh);
  }

  private addDots(state: GridState, r: BugReading, overlay: BugOverlay): void {
    const { width, height } = state.template;
    const size = gridSize(TERRAIN_GRID);
    const corner = cellCornerWorld(0, 0, width, height, TERRAIN_GRID);
    const shown = bugTagsFor(state.template.id);
    this.texture ??= dotTexture();
    for (const tag of shown) {
      if (tag === 'open' || !overlay.tags[tag]) continue;
      const positions: number[] = [];
      for (const s of r.spots) {
        if (s.tag !== tag) continue;
        // Map units start half a tile inside the terrain grid's corner.
        const mx = s.x + s.w / 2 + 0.5, mz = s.y + s.h / 2 + 0.5;
        const elevation = getCell(state.cells, Math.floor(mx), Math.floor(mz))?.terrain?.elevation ?? 0;
        positions.push(corner.x + mx * size, surfaceY(elevation) + DOT_HEIGHT, corner.z + mz * size);
      }
      if (!positions.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      // A white disc under a smaller coloured one draws the rim.
      for (const [colour, px, order] of [['#ffffff', DOT_PX + 4, 11], [BUG_TINT[tag], DOT_PX, 12]] as const) {
        const material = new THREE.PointsMaterial({
          color: colour, size: px, sizeAttenuation: false, map: this.texture, alphaTest: 0.5,
          transparent: true, depthTest: false, depthWrite: false,
        });
        this.materials.push(material);
        const points = new THREE.Points(order === 11 ? geo : geo.clone(), material);
        points.renderOrder = order;
        this.group.add(points);
      }
    }
  }
}
