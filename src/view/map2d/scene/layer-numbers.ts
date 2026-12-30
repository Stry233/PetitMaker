/**
 * The layer numbers' upkeep in the live 2D view: what leaves them behind the map, the frame that brings
 * them up to it, and the mount just over the terrain, under the objects, which stand faint so every cell
 * reads. The drawing is the terrain layer's (`layers/number-overlay.ts`).
 */
import type { Container } from 'pixi.js-legacy';
import type { GridState } from '../../../core/model/types';
import type { ObjectLayer } from '../layers/object-layer';
import type { TerrainLayer } from '../layers/terrain-layer';

/** How faint the objects stand over the numbers. */
const OBJECTS_OVER_NUMBERS_ALPHA = 0.35;

/** What the numbers read from the renderer that holds them. */
interface LayerNumbersHost {
  state(): GridState | null;
  readonly terrain: TerrainLayer;
  readonly objects: Pick<ObjectLayer, 'container'>;
  /** The world container, where the number overlay mounts just over the terrain layer. */
  readonly world: Container;
  requestRender(): void;
}

export class LayerNumbers {
  constructor(private readonly host: LayerNumbersHost) {}

  shown(): boolean {
    return this.host.terrain.isShowingNumbers();
  }

  /** The toggle: puts the numbers up or away and fades the objects, never terrain. */
  setShown(on: boolean): void {
    const { terrain, objects } = this.host;
    terrain.setShowNumbers(on);
    objects.container.alpha = on ? OBJECTS_OVER_NUMBERS_ALPHA : 1;
    this.host.requestRender();
  }

  /** The overlay takes the detail of the zoom, and does nothing on a plain pan. */
  follow(zoom: number): void {
    this.host.terrain.setNumberZoom(zoom);
  }

  /** The numbers are behind the map, or show other layers than it does; the next drawn frame sees to it. */
  refresh(): void {
    this.host.terrain.markNumbersDirty();
    if (this.shown()) this.host.requestRender();
  }

  /** Brings the numbers up to the map, once for each drawn frame and before a capture. */
  drawNow(): void {
    const { terrain, world } = this.host, state = this.host.state();
    if (!state || !this.shown()) return;
    terrain.drawNumbers(state);
    const numbers = terrain.numberContainer;
    if (numbers.parent !== world) world.addChildAt(numbers, world.getChildIndex(terrain.container) + 1);
  }
}
