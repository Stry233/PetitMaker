/**
 * The layer numbers' upkeep in the live 2D view: what an edit dirties, the repaint owed to the next
 * drawn frame, the whole build a capture needs and the mount just over the terrain. The rasters are
 * the terrain layer's (`layers/number-overlay.ts`) and the per-object labels the object layer's.
 */
import type { Container } from 'pixi.js-legacy';
import type { GridState, MacroCoord, PlacedObject } from '../../../core/model/types';
import { footprintCells } from '../../../core/grid/footprint';
import { getPlacedObjectSize } from '../../../state/objects/object-geometry';
import type { CullRect } from '../layers/chunk-grid';
import type { ObjectLayer } from '../layers/object-layer';
import type { TerrainLayer } from '../layers/terrain-layer';

/** What the numbers read from the renderer that holds them. */
interface LayerNumbersHost {
  state(): GridState | null;
  readonly terrain: TerrainLayer;
  readonly objects: Pick<ObjectLayer, 'drawnCells' | 'setShowNumbers'>;
  /** The world container, where the number overlay mounts just over the terrain layer. */
  readonly world: Container;
  requestRender(): void;
}

export class LayerNumbers {
  /** The rasters an edit dirtied, which the next drawn frame repaints. */
  private owed = false;

  constructor(private readonly host: LayerNumbersHost) {}

  shown(): boolean {
    return this.host.terrain.isShowingNumbers();
  }

  /** The toggle: swaps the number raster and the per-object labels, never terrain. */
  setShown(on: boolean): void {
    const { terrain, objects } = this.host;
    terrain.setShowNumbers(on);
    objects.setShowNumbers(on);
    terrain.markNumbersDirty();
    const state = this.host.state();
    if (!state) return;
    terrain.drawNumbers(state);
    this.mount();
  }

  /** Rasters built so far are another map's. */
  mapChanged(): void {
    this.host.terrain.markNumbersDirty();
  }

  /** The raster bakes layer visibility, so a change of it rebuilds the raster. */
  layersChanged(): void {
    const { terrain } = this.host;
    terrain.markNumbersDirty();
    const state = this.host.state();
    if (state && terrain.drawNumbers(state)) this.mount();
  }

  /** The overlay hides and frees its rasters when zoomed out, builds the chunks `rect` reaches, and
   *  does nothing on a plain pan. */
  follow(zoom: number, rect: CullRect): void {
    const { terrain } = this.host;
    terrain.setNumberZoom(zoom);
    const state = this.host.state();
    if (state && terrain.drawNumbers(state, rect)) this.mount();
  }

  /** Refreshes the overlay after an edit, only while it is shown. The dirty mark is synchronous, so
   *  a capture that draws numbers itself rebuilds; the repaint coalesces to one per frame, since
   *  this runs once per command. With `cells`, only their chunk rasters repaint. */
  refresh(cells?: MacroCoord[]): void {
    const { terrain } = this.host;
    if (!this.host.state() || !terrain.isShowingNumbers()) return;
    if (cells) terrain.markNumberCellsDirty(cells);
    else terrain.markNumbersDirty();
    this.owed = true;
    this.host.requestRender();
  }

  /** The cells whose layer numbers an object change can show or hide: where the removed and the
   *  re-added objects stood as drawn and where the added ones stand. Null when a removed object was
   *  never drawn, so its footprint is unknown. Read before the object layer forgets them. */
  maskedBy(removed: readonly string[], added: readonly PlacedObject[]): MacroCoord[] | null {
    const { objects } = this.host;
    const cells: MacroCoord[] = [];
    for (const id of removed) {
      const was = objects.drawnCells(id);
      if (!was) return null;
      cells.push(...was);
    }
    for (const obj of added) {
      const was = objects.drawnCells(obj.id);
      if (was) cells.push(...was);
      const size = getPlacedObjectSize(obj);
      cells.push(...footprintCells(obj.position.x, obj.position.y, size.w, size.h));
    }
    return cells;
  }

  /** Repaints the rasters an edit dirtied, in the frame that draws the edit. */
  drawOwed(): void {
    if (!this.owed) return;
    this.owed = false;
    const state = this.host.state();
    if (!state || !this.host.terrain.isShowingNumbers()) return;
    if (this.host.terrain.drawNumbers(state)) this.mount();
  }

  /** Builds every chunk of the overlay now: a capture bakes the whole world at once. */
  buildAll(): void {
    const state = this.host.state();
    if (!state || !this.host.terrain.isShowingNumbers()) return;
    if (this.host.terrain.drawNumbers(state, 'all')) this.mount();
  }

  /** Mounts the number overlay just above the terrain layer. */
  private mount(): void {
    const { terrain, world } = this.host;
    const nc = terrain.numberContainer;
    if (nc.parent) nc.parent.removeChild(nc);
    world.addChildAt(nc, world.getChildIndex(terrain.container) + 1);
  }
}
