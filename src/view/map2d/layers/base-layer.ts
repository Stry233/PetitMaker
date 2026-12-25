import * as PIXI from 'pixi.js-legacy';
import { TILE_SIZE } from '../geometry/world';
import { WATER_COLOR } from '../../../core/game/palette';
import { getZoneColor } from '../draw/terrain-color';
import { mapFrame } from '../../../core/grid/map-chunks';
import { getCell } from '../../../core/model/grid-model';
import { chunkKey } from '../../../core/grid/rect';
import { bucketOf, bucketCounts, bucketSpan } from '../../../core/grid/buckets';
import { hexStringToNumber } from '../../../core/base/color';
import { FillGraphics } from '../draw/fill-graphics';
import type { GridState, MacroCoord } from '../../../core/model/types';
import { GRASS_ZONE, isRimZone, type CellZone } from '../../../core/game/zones';
import { rimGrassQuarters } from '../../../core/model/planet/shore';

/**
 * The zone-colour background: a sea backdrop over the map frame, then one Graphics per chunk. Zones
 * change only through ground edits, so the layer keeps the zones it last drew and a cells change
 * marks a chunk dirty only where a zone actually differs; {@link flushDirty} repaints each dirty
 * chunk once per frame, as the terrain layer does.
 */
export class BaseLayer {
  public readonly container: PIXI.Container;
  private backdrop: PIXI.Graphics;
  private chunkGfx = new Map<string, PIXI.Graphics>();
  private dirtyChunks = new Set<string>();
  /** The zone each cell was drawn with, row-major over the template. */
  private drawn = new Uint8Array(0);
  private width = 0;

  /** Opens the owning renderer's render window. */
  constructor(readonly requestRender: () => void) {
    this.container = new PIXI.Container();
    this.backdrop = new FillGraphics();
    this.container.addChild(this.backdrop);
  }

  /** Destroys every chunk's Graphics; the next `drawFull` draws the map whole. */
  clear(): void {
    for (const g of this.chunkGfx.values()) g.destroy();
    this.chunkGfx.clear();
    this.dirtyChunks.clear();
    this.drawn = new Uint8Array(0);
    this.width = 0;
  }

  drawFull(state: GridState): void {
    this.requestRender();
    this.clear();
    const { width, height } = state.template;
    this.width = width;
    this.drawn = new Uint8Array(width * height);

    const frame = mapFrame(state.template);
    this.backdrop.clear();
    this.backdrop.beginFill(hexStringToNumber(WATER_COLOR));
    this.backdrop.drawRect(frame.x * TILE_SIZE, frame.y * TILE_SIZE, frame.width * TILE_SIZE, frame.height * TILE_SIZE);
    this.backdrop.endFill();

    const buckets = bucketCounts(width, height);
    for (let cy = 0; cy < buckets.rows; cy++) {
      for (let cx = 0; cx < buckets.cols; cx++) this.dirtyChunks.add(chunkKey(cx, cy));
    }
    this.flushDirty(state);
  }

  /** Mark the chunks of the cells whose zone differs from what was drawn. Runs once per command, so
   *  the repaint waits for {@link flushDirty}. */
  redrawCells(coords: readonly MacroCoord[], state: GridState): void {
    const height = this.width > 0 ? this.drawn.length / this.width : 0;
    let marked = false;
    for (const { x, y } of coords) {
      if (x < 0 || y < 0 || x >= this.width || y >= height) continue;
      const zone = getCell(state.cells, x, y)?.zone;
      if (zone === undefined || zone === this.drawn[y * this.width + x]) continue;
      // A rim cell's grass quarters follow the cells round it, so the chunks of those are repainted too.
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const c = bucketOf(Math.min(this.width - 1, Math.max(0, x + dx)), Math.min(height - 1, Math.max(0, y + dy)));
        this.dirtyChunks.add(chunkKey(c.cx, c.cy));
      }
      marked = true;
    }
    if (marked) this.requestRender();
  }

  /** Repaint every dirty chunk once; returns how many. Called before each drawn frame and by the
   *  captures that render synchronously. */
  flushDirty(state: GridState): number {
    const n = this.dirtyChunks.size;
    if (n === 0) return 0;
    for (const key of this.dirtyChunks) {
      const [cx, cy] = key.split(',').map(Number);
      this.repaintChunk(cx!, cy!, state);
    }
    this.dirtyChunks.clear();
    this.requestRender();
    return n;
  }

  /** Adjacent cells of one zone in a chunk row merge into one rect, so broad grass and sea regions
   *  tessellate as a handful of quads rather than one per cell. */
  private repaintChunk(cx: number, cy: number, state: GridState): void {
    const { width, height } = state.template;
    const { x0, y0, x1, y1 } = bucketSpan(cx, cy, width, height);
    if (x0 >= width || y0 >= height || cx < 0 || cy < 0) return;
    const key = chunkKey(cx, cy);
    let g = this.chunkGfx.get(key);
    if (g) g.clear();
    else {
      g = new FillGraphics();
      this.chunkGfx.set(key, g);
      this.container.addChild(g);
    }
    const zoneAt = (x: number, y: number): CellZone | undefined => getCell(state.cells, x, y)?.zone;
    const grass = getZoneColor(GRASS_ZONE), half = TILE_SIZE / 2;
    /** The grass quarters of the chunk's rim cells, drawn over the rows once those are laid. */
    const quarters: { x: number; y: number }[] = [];
    for (let y = y0; y < y1; y++) {
      let runStart = x0;
      let runColor: number | null = null;
      const flush = (xEnd: number): void => {
        if (runColor !== null && xEnd > runStart) {
          g!.beginFill(runColor);
          g!.drawRect(runStart * TILE_SIZE, y * TILE_SIZE, (xEnd - runStart) * TILE_SIZE, TILE_SIZE);
          g!.endFill();
        }
      };
      for (let x = x0; x < x1; x++) {
        const zone: CellZone | undefined = getCell(state.cells, x, y)?.zone;
        if (zone !== undefined) this.drawn[y * width + x] = zone;
        if (zone !== undefined && isRimZone(zone)) {
          const bits = rimGrassQuarters(zoneAt, x, y);
          for (let q = 0; q < 4; q++) if (bits & (1 << q)) quarters.push({ x: x * TILE_SIZE + (q & 1) * half, y: y * TILE_SIZE + (q >> 1) * half });
        }
        const color = zone === undefined ? null : getZoneColor(zone);
        if (color !== runColor) {
          flush(x);
          runStart = x;
          runColor = color;
        }
      }
      flush(x1);
    }
    if (quarters.length > 0) {
      g.beginFill(grass);
      for (const q of quarters) g.drawRect(q.x, q.y, half, half);
      g.endFill();
    }
  }
}
