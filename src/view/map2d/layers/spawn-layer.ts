import * as PIXI from 'pixi.js-legacy';
import type { GridState } from '../../../core/model/types';
import { SPAWN_TINT } from '../../../config/spawn/spawn-tints';
import type { FishOverlay, FishTag } from '../../../state/display/fish-overlay';
import { classBit, readSpawns, type SpawnReading } from '../../../tools/spawn';
import { TERRAIN_GRID_OFFSET_PX, TILE_SIZE } from '../geometry/world';

/** Where a tile shows when it carries several classes: the one the tags' priority names first. */
const CLASS_ORDER: readonly FishTag[] = ['waterfall', 'lake-high', 'lake-low', 'river'];
/** The tint's opacity over the terrain. */
const TINT_ALPHA = 0.55;
/** Redraws wait this long after an edit, so a brush stroke reads the map once per pause, not once per cell. */
const REDRAW_MS = 150;
/** The raster's most pixels on a side (the least texture size every GPU has), and its per-tile pixels at most. */
const RASTER_MAX = 4096;
const TILE_PX_MAX = 16;

/**
 * The fish overlay: one raster of the planet, a tint per spawn tag on the tiles a fish can spawn on,
 * stretched over the terrain. It sits above the terrain and below the objects and follows the map's
 * edits a moment after they land.
 */
export class SpawnLayer {
  public readonly container = new PIXI.Container();

  private overlay: FishOverlay | null = null;
  private state: () => GridState | null;
  private reading: SpawnReading | null = null;
  private sprite: PIXI.Sprite | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private dirty = true;
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** @param requestRender opens the owning renderer's render window. */
  constructor(state: () => GridState | null, private readonly requestRender: () => void) {
    this.state = state;
    this.container.visible = false;
  }

  /** The overlay as the settings state it, or null for none. */
  setOverlay(overlay: FishOverlay | null): void {
    const was = this.overlay;
    this.overlay = overlay;
    this.container.visible = overlay !== null;
    if (overlay && (!was || was.tags !== overlay.tags)) this.paintSoon(0);
    this.requestRender();
  }

  /** The map was edited or swapped: the reading is stale. */
  markDirty(): void {
    this.dirty = true;
    this.reading = null;
    if (this.overlay) this.paintSoon(REDRAW_MS);
  }

  dispose(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    // The renderer's app destroys the container and its sprite; the texture and its canvas are this layer's.
    this.sprite?.texture.destroy(true);
    this.sprite = null;
  }

  private paintSoon(ms: number): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; this.paint(); }, ms);
  }

  private paint(): void {
    const state = this.state();
    const overlay = this.overlay;
    if (!state || !overlay) return;
    if (this.dirty || !this.reading) { this.reading = readSpawns(state); this.dirty = false; }
    const r = this.reading;
    const px = Math.max(2, Math.min(TILE_PX_MAX, Math.floor(RASTER_MAX / Math.max(r.W, r.H))));
    const canvas = this.canvas ?? document.createElement('canvas');
    if (canvas.width !== r.W * px || canvas.height !== r.H * px) { canvas.width = r.W * px; canvas.height = r.H * px; }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = TINT_ALPHA;
    const bits = CLASS_ORDER.map((tag) => [tag, classBit(tag)] as const);
    for (let i = 0; i < r.W * r.H; i++) {
      const m = r.mask[i]!;
      if (!m) continue;
      const x = i % r.W, y = (i / r.W) | 0;
      const tag = bits.find(([t, bit]) => (m & bit) !== 0 && overlay.tags[t])?.[0];
      if (tag) { ctx.fillStyle = SPAWN_TINT[tag]; ctx.fillRect(x * px, y * px, px, px); }
    }
    ctx.globalAlpha = 1;
    if (!this.sprite) {
      const texture = PIXI.Texture.from(canvas);
      texture.baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST;
      this.sprite = new PIXI.Sprite(texture);
      this.sprite.x = TERRAIN_GRID_OFFSET_PX.x;
      this.sprite.y = TERRAIN_GRID_OFFSET_PX.y;
      this.container.addChild(this.sprite);
    } else {
      this.sprite.texture.baseTexture.update();
    }
    this.canvas = canvas;
    this.sprite.scale.set(TILE_SIZE / px);
    this.requestRender();
  }
}

