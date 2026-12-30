/**
 * Where a drawn object's wrapper stands in the 2D object layer's display tree. One container per
 * elevation, so a layer shows, hides and fades as a unit; inside it the coatings, the rugs, the
 * layer's other solids and the table tops, each in culled chunk buckets, so an off-screen chunk's
 * whole subtree is skipped per frame and pan and zoom cost what is on screen, not the map.
 */
import * as PIXI from 'pixi.js-legacy';
import { TILE_SIZE } from '../geometry/world';
import { CULL_MARGIN_PX } from '../geometry/chunk-cull';
import type { ContentView } from '../../../state/map/content-view';
import { hiddenSetFrom } from '../../shared/terrain/layer-visibility';
import type { PlayBeat } from '../../shared/viewport/frame-loop';
import { ChunkGrid, type CullRect } from './chunk-grid';
import { fadeLayer } from './object-animations';

/** The solids a layer draws apart from the rest, by their container's zIndex among the layer's other
 *  solids (0, in insertion order): the rugs under them, so what stands on a rug never sinks under it,
 *  and what stands on a table's top over them, so a rider never sinks under its table. The road tiles'
 *  own wrappers, which draw a road only while it turns, stand among the coatings, over them all. */
const TIER_Z = { rugs: -1, tops: 1, roads: 100 } as const;
export type Tier = keyof typeof TIER_Z;

/** Where a wrapper goes within its elevation: a tier, among the coatings at a print's coating layer, or
 *  for a landmark over both, where every content view draws it. */
interface Standing {
  tier: Tier | null;
  printLayer?: number;
  landmark?: boolean;
}

export class ObjectBuckets {
  private hiddenLayers = new Set<number>();
  /** One container per elevation, which carries the layer's visibility and alpha. */
  private layerContainers = new Map<number, PIXI.Container>();
  /** Per elevation, the coatings (road surfaces and prints) under every solid object, ordered by
   *  zIndex = `coatingLayer`, the key 3D's `renderOrder` reads, whatever order they were drawn in. */
  private surfaceContainers = new Map<number, PIXI.Container>();
  /** Per elevation, every solid object, drawn over its coatings. */
  private solidContainers = new Map<number, PIXI.Container>();
  private content: ContentView = 'all';
  private layerChunks = new Map<number, ChunkGrid>();
  /** Per tier and elevation (`tier:elev`), the solids drawn apart from the rest of their layer,
   *  bucketed as `layerChunks` is (`TIER_Z`). */
  private tierChunks = new Map<string, ChunkGrid>();
  /** Print buckets keyed `elevation:coating layer`. */
  private printChunks = new Map<string, ChunkGrid>();
  /** Wrappers too large for a chunk bucket, which stand unculled in their elevation's container. */
  private unculled = new Set<PIXI.Container>();
  private layerFadeAnim = new Map<number, () => void>();
  private lastCullRect: CullRect | null = null;

  /** `root` is the layer's container, whose children sort by zIndex; `play` runs the layer fades. */
  constructor(private readonly root: PIXI.Container, private readonly play: PlayBeat) {}

  /** The container of `elev`, created (z-ordered, and honouring the hidden set) on first use. */
  private layerContainerFor(elev: number): PIXI.Container {
    let lc = this.layerContainers.get(elev);
    if (!lc) {
      lc = new PIXI.Container();
      lc.zIndex = elev; // higher elevations render on top
      if (this.hiddenLayers.has(elev)) { lc.visible = false; lc.alpha = 0; }
      const surfaces = new PIXI.Container();
      surfaces.sortableChildren = true;
      // The rugs, then everything else in its insertion order, then the table tops (`TIER_Z`).
      const solids = new PIXI.Container();
      solids.sortableChildren = true;
      lc.addChild(surfaces, solids);
      this.surfaceContainers.set(elev, surfaces);
      this.solidContainers.set(elev, solids);
      surfaces.visible = this.content !== 'terrain';
      solids.visible = this.content === 'all';
      this.layerContainers.set(elev, lc);
      this.root.addChild(lc);
    }
    return lc;
  }

  /** The coatings container at the bottom of `elev`'s container; a child sets its `zIndex` to its
   *  coating layer. */
  surfaceContainerFor(elev: number): PIXI.Container {
    this.layerContainerFor(elev);
    return this.surfaceContainers.get(elev)!;
  }

  private solidContainerFor(elev: number): PIXI.Container {
    this.layerContainerFor(elev);
    return this.solidContainers.get(elev)!;
  }

  /** Draws the coatings and the solids as `view` asks; `terrain` draws neither. */
  setContentView(view: ContentView): void {
    this.content = view;
    for (const surfaces of this.surfaceContainers.values()) surfaces.visible = view !== 'terrain';
    for (const solids of this.solidContainers.values()) solids.visible = view === 'all';
  }

  /** The chunk grid `grids` holds under `key`, made over `root()` and culled as the rest on first use. */
  private gridFor<K>(grids: Map<K, ChunkGrid>, key: K, root: () => PIXI.Container): ChunkGrid {
    let grid = grids.get(key);
    if (!grid) {
      grid = new ChunkGrid(root());
      if (this.lastCullRect) grid.cull(this.lastCullRect);
      grids.set(key, grid);
    }
    return grid;
  }

  /**
   * Stands `wrapper`, placed at its world px, on `elev`. Chunks are bucketed by the anchor cell with
   * a `CULL_MARGIN_PX` overscan for spill; an object that spills further (a landmark's footprint)
   * can be on screen while its anchor chunk is culled, so it skips the buckets and never culls (it
   * still fades with its elevation; a map holds at most a handful of such giants). A print keeps
   * its own buckets among the coatings, under the solid objects and over the pavement of a lower
   * coating layer.
   */
  mount(wrapper: PIXI.Container, elev: number, size: { w: number; h: number }, { tier, printLayer, landmark }: Standing): void {
    if (tier) {
      const grid = this.gridFor(this.tierChunks, `${tier}:${elev}`, () => {
        const root = new PIXI.Container();
        root.zIndex = TIER_Z[tier];
        (tier === 'roads' ? this.surfaceContainerFor(elev) : this.solidContainerFor(elev)).addChild(root);
        return root;
      });
      grid.bucketFor(wrapper.x, wrapper.y).addChild(wrapper);
    } else if (printLayer !== undefined) {
      const grid = this.gridFor(this.printChunks, `${elev}:${printLayer}`, () => {
        const prints = new PIXI.Container();
        prints.zIndex = printLayer;
        this.surfaceContainerFor(elev).addChild(prints);
        return prints;
      });
      grid.bucketFor(wrapper.x, wrapper.y).addChild(wrapper);
    } else if (landmark || Math.max(size.w, size.h) * TILE_SIZE > CULL_MARGIN_PX) {
      (landmark ? this.layerContainerFor(elev) : this.solidContainerFor(elev)).addChild(wrapper);
      this.unculled.add(wrapper);
    } else {
      this.gridFor(this.layerChunks, elev, () => this.solidContainerFor(elev)).bucketFor(wrapper.x, wrapper.y).addChild(wrapper);
    }
  }

  /** Takes `wrapper` out of its bucket, or out of its elevation's container for an unculled giant. */
  unmount(wrapper: PIXI.Container): void {
    this.unculled.delete(wrapper);
    wrapper.parent?.removeChild(wrapper);
  }

  /** Shows the chunks the camera rect reaches (called per viewport change). */
  cull(rect: CullRect): void {
    this.lastCullRect = rect;
    for (const grid of this.layerChunks.values()) grid.cull(rect);
    for (const grid of this.tierChunks.values()) grid.cull(rect);
    for (const grid of this.printChunks.values()) grid.cull(rect);
  }

  /** The solids' wrappers in a chunk on screen, then the unculled ones. */
  *onScreen(): Iterable<PIXI.DisplayObject> {
    for (const grid of [...this.layerChunks.values(), ...this.tierChunks.values()]) {
      for (const bucket of grid.visibleBuckets()) yield* bucket.children;
    }
    yield* this.unculled;
  }

  /** Fades each elevation's container as a unit, one fade per layer; reduced motion snaps. */
  setLayerVisibility(visibility: Record<number, boolean>): void {
    this.hiddenLayers = hiddenSetFrom(visibility);
    for (const [elev, lc] of this.layerContainers) {
      fadeLayer(lc, elev, !this.hiddenLayers.has(elev), this.layerFadeAnim, this.play);
    }
  }

  /** Runs `capture` with everything drawn, whatever the content view leaves out. */
  withAllContent<T>(capture: () => T): T {
    const content = this.content;
    this.setContentView('all');
    try { return capture(); } finally { this.setContentView(content); }
  }

  /** Runs `capture` with every layer shown; a fade in flight is neither advanced nor cancelled. */
  withAllLayersVisible<T>(capture: () => T): T {
    const previous = [...this.layerContainers.values()].map(layer => ({ layer, visible: layer.visible, alpha: layer.alpha }));
    try {
      for (const { layer } of previous) { layer.visible = true; layer.alpha = 1; }
      return capture();
    } finally {
      for (const { layer, visible, alpha } of previous) { layer.visible = visible; layer.alpha = alpha; }
    }
  }
}
