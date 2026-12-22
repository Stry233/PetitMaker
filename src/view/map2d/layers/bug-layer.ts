import * as PIXI from 'pixi.js-legacy';
import type { GridState } from '../../../core/model/types';
import { BUG_TINT } from '../../../config/spawn/bug-rules';
import type { BugOverlay } from '../../../state/display/bug-overlay';
import { bugTagsFor, readBugSpots, type BugReading } from '../../../tools/spawn';
import { TERRAIN_GRID_OFFSET_PX, TILE_SIZE } from '../geometry/world';

/** Redraws wait this long after an edit, as the fish overlay's do. */
const REDRAW_MS = 150;

/**
 * The bug overlay, in two parts the renderer stacks apart: the open ground's tint under the objects,
 * and a mark over each tree, shrub and flower, which the object's own art would otherwise hide.
 */
export class BugLayer {
  public readonly ground = new PIXI.Container();
  public readonly marks = new PIXI.Graphics();

  private overlay: BugOverlay | null = null;
  private reading: BugReading | null = null;
  private sprite: PIXI.Sprite | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly state: () => GridState | null, private readonly requestRender: () => void) {
    this.ground.visible = this.marks.visible = false;
  }

  setOverlay(overlay: BugOverlay | null): void {
    this.overlay = overlay;
    this.ground.visible = this.marks.visible = overlay !== null;
    if (overlay) this.paintSoon(0);
    this.requestRender();
  }

  /** The map was edited or swapped: the reading is stale. */
  markDirty(): void {
    this.reading = null;
    if (this.overlay) this.paintSoon(REDRAW_MS);
  }

  dispose(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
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
    const r = this.reading ??= readBugSpots(state);
    this.paintGround(r, overlay.tags.open);
    const g = this.marks.clear();
    const shown = bugTagsFor(state.template.id);
    for (const s of r.spots) {
      if (!overlay.tags[s.tag] || !shown.includes(s.tag)) continue;
      const colour = Number.parseInt(BUG_TINT[s.tag].slice(1), 16);
      g.lineStyle(TILE_SIZE * 0.15, 0xffffff, 0.95).beginFill(colour, 0.85)
        .drawCircle((s.x + s.w / 2) * TILE_SIZE, (s.y + s.h / 2) * TILE_SIZE, TILE_SIZE * 0.7).endFill();
    }
    this.requestRender();
  }

  private paintGround(r: BugReading, on: boolean): void {
    if (this.sprite) this.sprite.visible = on;
    if (!on) return;
    const canvas = this.canvas ?? document.createElement('canvas');
    if (canvas.width !== r.W || canvas.height !== r.H) { canvas.width = r.W; canvas.height = r.H; }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, r.W, r.H);
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = BUG_TINT.open;
    for (let i = 0; i < r.open.length; i++) if (r.open[i]) ctx.fillRect(i % r.W, (i / r.W) | 0, 1, 1);
    ctx.globalAlpha = 1;
    if (!this.sprite) {
      const texture = PIXI.Texture.from(canvas);
      texture.baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST;
      this.sprite = new PIXI.Sprite(texture);
      this.sprite.position.set(TERRAIN_GRID_OFFSET_PX.x, TERRAIN_GRID_OFFSET_PX.y);
      this.ground.addChild(this.sprite);
    } else {
      this.sprite.texture.baseTexture.update();
    }
    this.canvas = canvas;
    // One raster pixel is half a tile.
    this.sprite.scale.set(TILE_SIZE / 2);
  }
}
