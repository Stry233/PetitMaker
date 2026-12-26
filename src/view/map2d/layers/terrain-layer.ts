import * as PIXI from 'pixi.js-legacy';
import { QUADRANT_PX, TILE_SIZE, TERRAIN_GRID_OFFSET_PX } from '../geometry/world';
import { getCell } from '../../../core/model/grid-model';
import { chunkKey } from '../../../core/grid/rect';
import { bucketCounts, bucketSpan } from '../../../core/grid/buckets';
import { getTerrainColor, getZoneColor } from '../draw/terrain-color';
import { TerrainType } from '../../../core/model/types';
import type { GridState, MacroCell, MacroCoord, TerrainCell } from '../../../core/model/types';
import { drawTrimmedBlock, QUADRANT_OFFSETS } from '../draw/trim-shapes';
import { FillGraphics } from '../draw/fill-graphics';
import { WATERFALL_ARROW_LOOK, WaterfallFaceWatch, arrowCellShown, waterfallArrowTriangles } from '../../shared/terrain/waterfall-arrows';
import { ChunkGrid, type CullRect } from './chunk-grid';
import { NumberOverlay } from './number-overlay';
import { cellRenderSpec, cellsAffectedByLayerToggle, changedLayers, hiddenSetFrom, type CellRenderSpec } from '../../shared/terrain/layer-visibility';
import { dirtyChunksFor } from '../../shared/terrain/chunk-dirty';
import { isSquareCorners } from '../../../core/model/corners';

/** A cell needs a terrain graphic if it holds real terrain (mountain/water), or it's a ground (None) cell
 *  carrying an islet cut — corners that aren't all square (the inverse of a water pond: grass rounds, the
 *  water it sits in shows behind). Plain ground (no corners / all square) is left to the BaseLayer. */
function hasTerrainGraphic(t: TerrainCell | null | undefined): boolean {
  if (!t) return false;
  if (t.type !== TerrainType.None) return true;
  return !isSquareCorners(t.corners);
}

/** The colour of a cell that draws as one whole block, with no cut corner, no step behind one and no
 *  fillet: such cells side by side in a row are one fill, where each alone would be four, one a
 *  quadrant, and a large map's terrain would hold several hundred megabytes of fills. Null for any
 *  other cell. */
function wholeBlockColor(spec: CellRenderSpec, zone: MacroCell['zone']): number | null {
  const { base, fillet } = spec;
  if (!base || fillet || !isSquareCorners(base.corners) || base.backing.some((back) => back !== null)) return null;
  return base.type === TerrainType.None ? getZoneColor(zone) : getTerrainColor(base.type, base.tier);
}

export class TerrainLayer {
  public readonly container: PIXI.Container;
  /** One Graphics per chunk, living in the culled chunk buckets, so a fit-to-map frame batches a
   *  chunk rather than each of a dense map's 10k+ cells. Cells draw at absolute world coordinates;
   *  edits mark their chunk dirty and {@link flushDirty} repaints each dirty chunk once per frame
   *  (a brush stroke issues dozens of commands). */
  private chunkGfx = new Map<string, PIXI.Graphics>();
  private dirtyChunks = new Set<string>();
  /** Every waterfall arrow, in one fill-only Graphics kept above the chunk buckets. */
  private readonly waterfallArrows = new FillGraphics();
  private chunks: ChunkGrid;
  /** Opens the owning renderer's render window. */
  constructor(readonly requestRender: () => void) {
    this.container = new PIXI.Container();
    this.chunks = new ChunkGrid(this.container);
    this.numbers = new NumberOverlay(requestRender);
  }

  /** Toggle chunk visibility against the camera rect (called per viewport change). */
  cull(rect: CullRect): void {
    this.chunks.cull(rect);
  }

  /** The faces the arrows show, scanned from the live map. */
  private readonly waterfalls = new WaterfallFaceWatch();

  private readonly numbers: NumberOverlay;
  public get numberContainer(): PIXI.Container { return this.numbers.container; }

  private hiddenLayers = new Set<number>();

  setLayerVisibility(visibility: Record<number, boolean>): void {
    this.hiddenLayers = hiddenSetFrom(visibility);
    this.requestRender();
  }

  withAllLayersVisible<T>(state: GridState, capture: () => T): T {
    const previous = Object.fromEntries([...this.hiddenLayers].map(layer => [layer, false]));
    try {
      this.applyLayerVisibility(state, {});
      return capture();
    } finally {
      this.applyLayerVisibility(state, previous);
    }
  }

  /**
   * Apply a visibility change and redraw only the cells it can affect. A
   * full-map rebuild here would destroy and refill every terrain Graphics
   * (thousands on a generated map) for one panel click; a toggle of layer L
   * can only re-tier cells at elevation >= L.
   */
  applyLayerVisibility(state: GridState | null, visibility: Readonly<Record<number, boolean>>): void {
    const next = hiddenSetFrom(visibility);
    const changed = changedLayers(this.hiddenLayers, next);
    this.hiddenLayers = next;
    this.requestRender();
    // Without a map the floors are only recorded; the first full draw reads them.
    if (changed.length === 0 || !state) return;
    this.redrawCells(cellsAffectedByLayerToggle(state, changed), state);
    // Waterfall arrows hide with their cell's layer; the faces themselves are the live map's.
    this.drawWaterfallIndicators(state, false);
  }

  /** Destroys every chunk's Graphics and empties the arrows; the next `drawFull` draws the map whole. */
  clear(): void {
    this.chunks.clear(); // destroys the chunk graphics with their buckets
    this.chunkGfx.clear();
    this.dirtyChunks.clear();
    this.container.removeChildren();
    this.waterfallArrows.clear();
  }

  drawFull(state: GridState): void {
    this.requestRender();
    this.clear();

    const { width, height } = state.template;
    const buckets = bucketCounts(width, height);
    for (let cy = 0; cy < buckets.rows; cy++) {
      for (let cx = 0; cx < buckets.cols; cx++) this.dirtyChunks.add(chunkKey(cx, cy));
    }
    this.flushDirty(state); // the initial build is synchronous

    this.drawWaterfallIndicators(state, true);
    this.container.addChild(this.waterfallArrows);
  }

  /** Mark the chunks these cells and the cells around them live in for repaint: a cut cell draws
   *  the step behind its corner from its neighbours. The actual painting happens
   *  in {@link flushDirty} (once per frame, before the render) — this runs once
   *  per command, dozens of times per brush stroke, and repainting a 256-cell
   *  chunk per command would cost far more than the per-cell path it replaces. */
  redrawCells(coords: MacroCoord[], state: GridState): void {
    this.requestRender();
    const { width, height } = state.template;
    for (const key of dirtyChunksFor(coords, width, height)) this.dirtyChunks.add(key);

    // The face scan reads the whole map and this runs once per command (dozens per stroke), so it
    // runs only when the changed cells can alter the faces.
    if (this.waterfalls.touchedBy(coords, state)) this.drawWaterfallIndicators(state, true);
  }

  /** Repaint every dirty chunk (each once). Called by the render loop right
   *  before a frame is drawn, and by capture paths that render synchronously.
   *  Returns the number of chunks repainted. */
  flushDirty(state: GridState): number {
    if (this.dirtyChunks.size === 0) return 0;
    const n = this.dirtyChunks.size;
    for (const key of this.dirtyChunks) {
      const [cx, cy] = key.split(',').map(Number);
      this.repaintChunk(cx!, cy!, state);
    }
    this.dirtyChunks.clear();
    // Repainting may have created new chunk buckets: the arrows go back above them.
    this.container.addChild(this.waterfallArrows);
    this.requestRender();
    return n;
  }

  /** Rebuild one chunk's Graphics from the current state. */
  private repaintChunk(cx: number, cy: number, state: GridState): void {
    const { width, height } = state.template;
    const { x0, y0, x1, y1 } = bucketSpan(cx, cy, width, height);
    if (x0 >= width || y0 >= height || cx < 0 || cy < 0) return;
    const key = chunkKey(cx, cy);
    let g = this.chunkGfx.get(key);
    g?.clear();
    // A run of whole blocks of one colour side by side in a row, drawn as one fill once it ends.
    let run: { x: number; cells: number; color: number } | null = null;
    const endRun = (y: number): void => {
      if (!run || !g) return;
      g.beginFill(run.color, 1);
      g.drawRect(run.x * TILE_SIZE + TERRAIN_GRID_OFFSET_PX.x, y * TILE_SIZE + TERRAIN_GRID_OFFSET_PX.y, run.cells * TILE_SIZE, TILE_SIZE);
      g.endFill();
      run = null;
    };
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const cell = getCell(state.cells, x, y);
        if (!hasTerrainGraphic(cell?.terrain)) { endRun(y); continue; }
        if (!g) {
          // Created on the first paintable cell, so terrain-less chunks carry no node.
          g = new FillGraphics();
          this.chunkGfx.set(key, g);
          this.chunks.bucketFor(x0 * TILE_SIZE, y0 * TILE_SIZE).addChild(g);
        }
        const spec = cellRenderSpec(state, x, y, this.hiddenLayers);
        const whole = spec ? wholeBlockColor(spec, cell!.zone) : null;
        if (whole === null) {
          endRun(y);
          if (spec) this.paintCell(g, x, y, cell!, spec);
        } else if (run && run.color === whole) {
          run.cells++;
        } else {
          endRun(y);
          run = { x, cells: 1, color: whole };
        }
      }
      endRun(y);
    }
  }

  /**
   * Paint one cell that is no whole block into its chunk's Graphics under the current layer visibility.
   * What to paint is decided by the pure cellRenderSpec (layer-visibility.ts) —
   * the tier the cell renders at, whether its trim applies (a stack rendered
   * below its own elevation is a full block: the corners belong to the hidden
   * top's silhouette), and the per-corner backing derived from neighbours as
   * They render. Cells are disjoint rects in absolute world coordinates, so
   * paint order within the shared Graphics can't change how overlaps stack.
   */
  private paintCell(g: PIXI.Graphics, x: number, y: number, cell: MacroCell, spec: CellRenderSpec): void {
    const terrain = cell.terrain!;

    // Block rendered on the terrain grid, centred at an object-grid intersection
    const bx = x * TILE_SIZE + TERRAIN_GRID_OFFSET_PX.x;
    const by = y * TILE_SIZE + TERRAIN_GRID_OFFSET_PX.y;

    if (spec.base) {
      const color = spec.base.type === TerrainType.None ? getZoneColor(cell.zone) : getTerrainColor(spec.base.type, spec.base.tier);
      this.drawBacking(g, spec.base.backing, bx, by);
      drawTrimmedBlock(g, spec.base.corners, { bx, by, halfSize: QUADRANT_PX }, { color, alpha: 1, patchOnly: false });
    }
    if (spec.fillet) {
      const color = getTerrainColor(terrain.type, spec.fillet.tier);
      drawTrimmedBlock(g, spec.fillet.corners, { bx, by, halfSize: QUADRANT_PX }, { color, alpha: 1, patchOnly: true });
    }
  }

  private drawBacking(g: PIXI.Graphics, backs: readonly ({ type: TerrainType; elevation: number } | null)[], bx: number, by: number): void {
    for (let i = 0; i < 4; i++) {
      const back = backs[i];
      if (!back) continue;
      g.beginFill(getTerrainColor(back.type, back.elevation), 1);
      g.drawRect(bx + QUADRANT_OFFSETS[i]![0], by + QUADRANT_OFFSETS[i]![1], QUADRANT_PX, QUADRANT_PX);
      g.endFill();
    }
  }

  /** Redraws the arrows, scanning the faces again first when `rescan`. */
  private drawWaterfallIndicators(state: GridState, rescan: boolean): void {
    const faces = rescan ? this.waterfalls.scan(state) : this.waterfalls.faces;
    const g = this.waterfallArrows;
    g.clear();
    const shown = arrowCellShown(state, this.hiddenLayers);
    const px = (v: number, offset: number): number => offset + v * TILE_SIZE;
    g.beginFill(WATERFALL_ARROW_LOOK.color, WATERFALL_ARROW_LOOK.alpha);
    for (const { points: p } of waterfallArrowTriangles(faces, shown)) {
      const { x: ox, y: oy } = TERRAIN_GRID_OFFSET_PX;
      g.drawPolygon([px(p[0], ox), px(p[1], oy), px(p[2], ox), px(p[3], oy), px(p[4], ox), px(p[5], oy)]);
    }
    g.endFill();
    this.requestRender();
  }

  // Layer-number raster overlay — delegated to NumberOverlay (its own texture /
  // dirty / visibility lifecycle). numberContainer (above) exposes its display
  // object for MapRenderer to mount.
  setShowNumbers(show: boolean): void { this.numbers.setShowNumbers(show); }
  isShowingNumbers(): boolean { return this.numbers.isShowingNumbers(); }
  setNumberZoom(zoom: number): void { this.numbers.setNumberZoom(zoom); }
  markNumbersDirty(): void { this.numbers.markNumbersDirty(); }
  /** Per-edit path: only the chunks these cells live in repaint. */
  markNumberCellsDirty(cells: MacroCoord[]): void { this.numbers.markCellsDirty(cells); }

  /** (Re)build the number rasters if needed ('all' = every chunk, for captures;
   *  a camera rect bounds the work to visible chunks). Returns true when sprites
   *  were (re)built (so the caller should (re)mount the container). */
  drawNumbers(state: GridState, cull?: CullRect | 'all'): boolean {
    return this.numbers.drawNumbers(state, this.hiddenLayers, cull);
  }
}
