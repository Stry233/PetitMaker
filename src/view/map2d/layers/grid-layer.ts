import * as PIXI from 'pixi.js-legacy';
import type { MapTemplate } from '../../../core/model/types';
import { CHUNK_GRID_STYLE, chunkGridRects, chunkStrokeCells } from '../../shared/grid/reference-grid';
import { TILE_SIZE } from '../geometry/world';
import { CellGrid } from '../draw/cell-grid';
import { GRIDS, PLACEMENT_GRID } from '../../../core/game/profile';
import type { GridId } from '../../../core/grid/grids';
import { GridShift } from '../../shared/grid/grid-shift';

/** How far a zoom moves the scale off the one the strokes were drawn at before they are drawn
 *  again while it runs: redrawing the cell texture on every move of a pinch costs whole frames on
 *  a slow phone, and lines scaled this far for a moment read the same. */
const RESTROKE_RATIO = 1.3;

/**
 * The 2D reference grid: white cell lines at the shown grid's offset, then the dashed chunk bounds
 * over them. Both strokes are sized in screen px, so each redraws when the scale it was drawn at
 * changes (while a zoom runs, only every `RESTROKE_RATIO`), and a capture redraws them at its own resolution, its cell lines on the placement grid
 * the export's coordinate margins count.
 */
export class GridLayer {
  readonly container = new PIXI.Container();
  private readonly cells = new CellGrid();
  private readonly chunks = new PIXI.Graphics();
  private template: MapTemplate | null = null;
  private showCells = false;
  private showChunks = false;
  private readonly shift = new GridShift();
  private cellScale = 0;
  private chunkScale = 0;

  constructor() {
    this.container.addChild(this.cells, this.chunks);
  }

  /** The map the grid frames and the editor's choices, drawn at the next `redraw` or `follow`. */
  setMap(template: MapTemplate, shown: GridId | null, showChunks: boolean): void {
    this.template = template;
    this.showCells = shown !== null;
    this.showChunks = showChunks;
    if (shown !== null) this.shift.aim(shown, false);
  }

  /** Applies the editor's choices at `scale`. A shown grid moving to another grid glides there
   *  (`step` draws each frame of it); a grid coming into view stands at its grid at once. */
  setVisibility(shown: GridId | null, showChunks: boolean, scale: number): void {
    if (shown !== null) this.shift.aim(shown, this.showCells);
    this.showCells = shown !== null;
    this.showChunks = showChunks;
    this.drawCells(this.showCells, scale, showChunks);
    this.drawChunks(showChunks, scale);
  }

  /** Draws one frame of a glide at `scale`; whether the lines moved, so the renderer draws again. */
  step(scale: number): boolean {
    if (!this.shift.step()) return false;
    this.drawCells(this.showCells, scale, this.showChunks);
    return true;
  }

  /** Redraws both strokes at `scale` as the toggles stand. */
  redraw(scale: number): void {
    this.drawChunks(this.showChunks, scale);
    this.drawCells(this.showCells, scale, this.showChunks);
  }

  /** Follows a zoom to `scale`: redraws a shown stroke only once the scale it was drawn at is
   *  `RESTROKE_RATIO` away, the stage scaling it between, or at any other scale with `exact`.
   *  Whether a shown stroke still stands at another scale, for `follow(scale, true)` once the zoom rests. */
  follow(scale: number, exact = false): boolean {
    const due = (drawn: number): boolean => scale !== drawn && (exact || !(drawn > 0) || Math.max(scale / drawn, drawn / scale) >= RESTROKE_RATIO);
    if (this.showChunks && due(this.chunkScale)) this.drawChunks(true, scale);
    if (this.showCells && due(this.cellScale)) this.drawCells(true, scale, this.showChunks);
    return (this.showChunks && scale !== this.chunkScale) || (this.showCells && scale !== this.cellScale);
  }

  /** Draws the whole grid at a capture's resolution, its cell lines on the placement grid, the
   *  chunk bounds included unless `chunks` is off. */
  drawForCapture(resolution: number, chunks = true): void {
    this.drawCells(true, resolution, chunks, GRIDS[PLACEMENT_GRID].offset);
    this.drawChunks(chunks, resolution);
  }

  private drawChunks(visible: boolean, scale: number): void {
    if (!this.template) return;
    const g = this.chunks;
    g.clear();
    this.chunkScale = scale;
    if (!visible) return;
    const strokeCells = chunkStrokeCells(scale * TILE_SIZE);
    g.beginFill(0x000000, CHUNK_GRID_STYLE.map2d.opacity);
    for (const rect of chunkGridRects(this.template, strokeCells)) {
      g.drawRect(rect.x * TILE_SIZE, rect.y * TILE_SIZE, rect.width * TILE_SIZE, rect.height * TILE_SIZE);
    }
    g.endFill();
  }

  private drawCells(visible: boolean, scale: number, chunks: boolean, offset = this.shift.offset): void {
    if (!this.template) return;
    this.cellScale = scale;
    this.cells.draw(this.template, visible, scale, chunks, offset);
  }
}
