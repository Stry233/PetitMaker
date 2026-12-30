import { viewportRect } from '../../../platform/device/viewport/viewport-space';
import * as PIXI from 'pixi.js-legacy';
import '@pixi/unsafe-eval'; // self-installs on import (7.1+) and keeps strict-CSP shader builds
import type { ActiveView } from '../../../tools/pointer/runtime';
import type { EventBus } from '../../../core/commands/event-bus';
import type { GridState } from '../../../core/model/types';
import type { EditorEvents } from '../../../state/editing/events';
import { TILE_SIZE } from '../geometry/world';
import { Beats, FrameLoop, listenAll, type PlayBeat } from '../../shared/viewport/frame-loop';
import { WATER_COLOR } from '../../../core/game/palette';
import { getCell } from '../../../core/model/grid-model';
import { pageZoom } from '../../../platform/device/viewport/page-zoom';
import { hexStringToNumber } from '../../../core/base/color';
import { hasUsableWebGL, maxRenderScale } from '../../../platform/device/device-quality';
import { BaseLayer } from '../layers/base-layer';
import { resolveHistoryFlash } from '../../shared/overlay/error-flash';
import { hideLoupe, loupeFramePainted, releaseLoupeSource, showLoupe, type LoupeSource } from '../../shared/overlay/loupe';
import { LoupeRegion, type LoupeSquare } from './loupe-region';
import { LayerNumbers } from './layer-numbers';
import { TerrainLayer } from '../layers/terrain-layer';
import { ObjectLayer } from '../layers/object-layer';
import { AnnotationLayer } from '../layers/annotation-layer';
import { OverlayLayer } from '../layers/overlay-layer';
import { GridLayer } from '../layers/grid-layer';
import { LabelLayer } from '../layers/label-layer';
import { LiveCapture } from '../capture/live-capture';
import { mapPicturesReady } from '../capture/map-pictures';
import { holdAnisotropyCeiling } from './anisotropy-ceiling';
import { mapPictureFrame } from '../capture/thumbnail';
import { captureDetachedState, type DetachedCaptureOptions } from '../capture/detached-capture';
import type { MapCaptureOptions } from '../../map-capture';
import type { ContentView } from '../../../state/map/content-view';
import type { PassiveOverlays, ViewSettingsTarget } from '../../shared/viewport/view-settings';
import { Viewport } from '../camera/viewport';
import { type CameraTweenHandle } from '../camera/tween';
import { camera2d } from '../camera/camera-2d';
import { MISSED_RENDER_CHECK, MissedRenderCheck, viewFrameReader } from './missed-render-check';
import { MapRelease } from './map-release';
import { watchContextLoss } from '../../shared/gl/context-loss';
import { StagedArrival, arrivalSteps, stagedWithoutTerrain } from '../../shared/motion/staged-arrival';
import { TERRAIN_GRID } from '../../../core/game/profile';
import { cellSet, type GridId } from '../../../core/grid/grids';
import { cellsOn } from '../../../core/grid/grid-convert';

// Sprites snap to whole device pixels: at fractional zooms an icon otherwise samples between
// pixels, a uniform blur no texture LOD can fix.
PIXI.settings.ROUND_PIXELS = true;
// Nothing in the scene is a Pixi event target: the pointer machine listens on the container and
// hit-tests through state/objects/object-index. Without its event system Pixi adds no document listeners and
// keeps no callback on its system ticker, which otherwise requests an animation frame on every frame.
PIXI.extensions.remove(PIXI.EventSystem);
// Nor is anything in it an accessible target: the plugin would hear every key press and, on a
// phone, put a hidden button with an English title on the page. Named by its registration, since
// the Lite bundle's Pixi carries no such plugin to name.
PIXI.extensions.remove({
  name: 'accessibility',
  type: [PIXI.ExtensionType.RendererPlugin, PIXI.ExtensionType.CanvasRendererPlugin],
});

/** How long a zoom rests, in ms, before the grid's strokes are drawn again at its own scale. */
const GRID_SETTLE_MS = 120;

export class MapRenderer implements ViewSettingsTarget {
  public readonly app: PIXI.Application;
  public readonly viewport: Viewport;
  // The layers are this renderer's own: callers reach them through `asEditorView` and the verbs below.
  private readonly worldContainer: PIXI.Container;
  private readonly baseLayer: BaseLayer;
  private readonly terrainLayer: TerrainLayer;
  private readonly objectLayer: ObjectLayer;
  private readonly annotationLayer: AnnotationLayer;
  private readonly overlayLayer: OverlayLayer;
  private readonly gridLayer = new GridLayer();
  private readonly labelLayer = new LabelLayer(() => this.requestRender());
  /** The layer numbers' upkeep over the terrain and object layers. */
  private readonly numbers: LayerNumbers;

  private readonly eventBus: EventBus<EditorEvents>;
  private currentState: GridState | null = null;
  /** The map drawn is a still one (a stand-in, `state/map/map-stand-in.ts`): the bus's edits and their
   *  flashes belong to the live map, so they leave it as it is. */
  private still = false;
  /** The hold on the map's drawings (`map-release.ts`). While they are let go the base, terrain and
   *  object layers hold nothing and take no edit; the renderer, its context, its camera, the grid,
   *  the notes and the overlay stand. */
  private readonly hold = new MapRelease({
    drop: () => {
      this.arrival.drop();
      this.baseLayer.clear();
      this.terrainLayer.clear();
      this.objectLayer.clear();
    },
    draw: () => {
      if (!this.currentState) return;
      this.drawMap(this.currentState);
      this.numbers.mapChanged();
      // Culls the new chunks to the camera and gives the sprites its zoom.
      this.applyViewportTransform();
    },
  });
  /** The map the base, terrain and object layers draw: none while its drawings are let go. */
  private get drawnState(): GridState | null {
    return this.hold.released ? null : this.currentState;
  }
  /** Work that landed at once and is still arriving on screen. */
  private readonly arrival = new StagedArrival();

  /** Every canvas animation of this view, stepped by its frame loop. */
  private readonly beats = new Beats(() => this.requestRender());
  /** The ticker sleeps between requested frames. */
  private readonly frames = new FrameLoop(() => {
    this.restCheck?.cancel();
    if (this.presenting || this.frames.awaitingPaint) this.app.ticker.start();
  }, [() => this.currentState !== null && this.gridLayer.step(this.viewport.getZoom()), (now) => this.beats.step(now)]);
  private destroyed = false;
  /** The camera glide in flight (a zoom button, the fit), cancelled by the next and by `destroy`. */
  private readonly glide: CameraTweenHandle = { cancel: null };
  private readonly restCheck: MissedRenderCheck | null;
  /** Whether this canvas is the view on screen. Hidden under the 3D view the loop draws nothing,
   *  dirty chunks accumulate, and the first presented frame (or a capture) flushes them. */
  private presenting = true;

  /** This canvas as the magnifier's source while a touch press is on it. */
  private readonly loupeSource: LoupeSource;

  /** The loupe's own drawing of the scene, on WebGL only. */
  private readonly loupeRegion: LoupeRegion | null;

  /** Detaches this renderer's bus handlers. */
  private detachBus: () => void = () => {};

  /** Told when a lost WebGL context never comes back; the owner rebuilds the renderer on a fresh one. */
  onUnrecoverableLoss: (() => void) | null = null;
  private unwatchContext: () => void = () => {};

  /** Opens the render window (coalesced, spam-safe); every scene mutation calls it. */
  requestRender = (): void => {
    if (this.destroyed) return;
    this.frames.request();
  };

  /** Plays a canvas beat on this view's frame loop. A view off screen draws no frames, so a beat
   *  played there lands on its end state at once. */
  readonly play: PlayBeat = (beat) => {
    if (this.destroyed || !this.presenting) { beat.settle(); return () => {}; }
    return this.beats.play(beat);
  };

  private restTicker(): void {
    this.app.ticker.stop();
  }

  /** Presented or not, decided by `PixiCanvas` from the view mode. Coming back on screen opens the
   *  render window, which flushes whatever the hidden stretch accumulated. */
  setPresenting(on: boolean): void {
    if (this.presenting === on) return;
    this.presenting = on;
    if (on) {
      this.wakeBuffer();
      this.requestRender();
    } else {
      this.restCheck?.cancel();
      this.beats.settle();
      if (!this.frames.awaitingPaint) this.app.ticker.stop();
    }
  }

  /** Whether the canvas's drawing buffer is given back (`restBuffer`). */
  private bufferRested = false;

  /** Gives back the canvas's drawing buffer while this view is off screen: with its multisampling
   *  and its depth and stencil it is about 50 bytes a device pixel, some 400 MB of graphics memory
   *  on a 3840 by 2160 window, held under the 3D view for a canvas nobody sees. The canvas keeps its
   *  box, pictures of the map are baked into textures of their own size, and coming back on screen
   *  allocates the buffer and draws its frame before the view shows. */
  restBuffer(): void {
    if (this.destroyed || this.presenting || this.bufferRested) return;
    this.bufferRested = true;
    this.shrinkBuffer();
  }

  private shrinkBuffer(): void {
    const view = this.app.view as HTMLCanvasElement;
    view.width = 1;
    view.height = 1;
  }

  /** The drawing buffer at the canvas's size again. The allocation clears the canvas, so the frame
   *  is owed at once: `restoreMap`, which the canvas host calls next, draws it with the map's
   *  drawings back. */
  private wakeBuffer(): void {
    if (!this.bufferRested) return;
    this.bufferRested = false;
    this.frameOwed = true;
    const { width, height } = this.app.screen;
    this.app.renderer.resize(width, height);
  }
  private frameOwed = false;

  /** One frame: from the ticker, which passes its frame delta, or drawn synchronously (a resize). */
  private renderTick = (tickerDelta?: number): void => {
    if (!this.presenting && !this.frames.awaitingPaint) { this.restTicker(); return; }
    // The ticker's frame time for its own frames; a synchronous draw between frames reads the clock.
    const now = tickerDelta === undefined ? performance.now() : this.app.ticker.lastTime;
    const painted = this.frames.advance(now);
    if (painted) {
      this.flushFrame();
      // The loupe's own square renders before the frame, so its read-back does not also wait on
      // the screen frame's GPU work; lent pixels are read from the frame once drawn.
      if (this.loupeRegion) loupeFramePainted(this.loupeSource);
      this.app.render();
      if (!this.loupeRegion) loupeFramePainted(this.loupeSource);
      this.frames.painted();
    }
    if (!this.frames.isOpen) {
      this.restTicker();
      if (painted && this.presenting) this.restCheck?.rested();
    }
  };

  /** Everything owed to the frame about to be drawn: the dirty chunks, the layer numbers and the overlay's ghosts. */
  private flushFrame(): void {
    this.flushDirtyChunks();
    this.numbers.drawOwed();
    this.overlayLayer.flush();
  }

  /** Repaint what the edits since the last frame dirtied: zone colours, terrain and road surfaces. */
  private flushDirtyChunks(): void {
    const state = this.drawnState;
    if (!state) return;
    this.baseLayer.flushDirty(state);
    this.terrainLayer.flushDirty(state);
    this.objectLayer.flushQueuedRoadRegions();
  }

  /** Runs `cb` after the next frame this renderer draws. */
  onNextPaint(cb: () => void): void {
    this.frames.onNextPaint(cb);
  }

  constructor(
    eventBus: EventBus<EditorEvents>,
    container: HTMLElement,
    width: number,
    height: number,
    opts?: {
      /** Takes pixi's Canvas2D renderer without asking for WebGL: on a software rasterizer a GL
       *  context costs seconds per figure-sized canvas, and Canvas2D is the renderer a WebGL-less
       *  browser gets anyway. */
      preferCanvas?: boolean;
    },
  ) {
    this.eventBus = eventBus;

    const useCanvas = opts?.preferCanvas === true || !hasUsableWebGL();
    this.app = new PIXI.Application({
      width,
      height,
      background: hexStringToNumber(WATER_COLOR),
      antialias: true,
      resolution: maxRenderScale(),
      autoDensity: true,
      forceCanvas: useCanvas,
      preserveDrawingBuffer: true,
      autoStart: false,
    });
    container.appendChild(this.app.view as HTMLCanvasElement);
    // On WebGL the loupe's square is drawn at the loupe's resolution just before each frame; a moved
    // finger asks for the next frame, which a move draws anyway. The Canvas2D renderer lends the
    // pixels of its preserved frame.
    const gl = (this.app.renderer as { gl?: WebGLRenderingContext }).gl;
    if (gl) holdAnisotropyCeiling(this.app.renderer as PIXI.Renderer);
    this.loupeRegion = gl
      ? new LoupeRegion(this.app.renderer as PIXI.Renderer, this.app.stage, (square) => this.cullLoupe(square))
      : null;
    const loupeRegion = this.loupeRegion;
    this.loupeSource = loupeRegion
      ? {
        canvas: this.app.view as HTMLCanvasElement,
        requestFrame: () => this.requestRender(),
        renderRegion: (square, outPx) => loupeRegion.render(square, outPx),
        releaseRegion: () => loupeRegion.release(),
      }
      : { canvas: this.app.view as HTMLCanvasElement, requestFrame: () => this.requestRender() };
    // The Canvas2D renderer has no context to lose.
    if (gl) {
      this.unwatchContext = watchContextLoss(this.app.view as HTMLCanvasElement, {
        isLost: () => gl.isContextLost(),
        onUnrecovered: () => this.onUnrecoverableLoss?.(),
      });
    }

    this.worldContainer = new PIXI.Container();
    this.restCheck = MISSED_RENDER_CHECK
      ? new MissedRenderCheck(viewFrameReader(this.app.view as HTMLCanvasElement), () => { this.flushFrame(); this.app.render(); })
      : null;

    // Each layer opens this renderer's window, so a Help figure's animation never wakes the editor.
    this.baseLayer = new BaseLayer(this.requestRender);
    this.terrainLayer = new TerrainLayer(this.requestRender);
    this.objectLayer = new ObjectLayer({ state: () => this.drawnState, requestRender: this.requestRender, play: this.play });
    this.annotationLayer = new AnnotationLayer(this.requestRender, this.play);
    this.overlayLayer = new OverlayLayer(this.requestRender, () => this.currentState, this.play);
    this.overlayLayer.setShapeSource((x, y) =>
      (this.currentState ? getCell(this.currentState.cells, x, y)?.terrain : null) ?? null);
    this.numbers = new LayerNumbers({
      state: () => this.drawnState, terrain: this.terrainLayer, objects: this.objectLayer,
      world: this.worldContainer, requestRender: this.requestRender,
    });

    // Notes sit over the map and its grid and labels, under the tool feedback.
    this.worldContainer.addChild(
      this.baseLayer.container,
      this.terrainLayer.container,
      this.objectLayer.container,
      this.gridLayer.container,
      this.labelLayer.container,
      this.annotationLayer.container,
      this.overlayLayer.container,
    );

    this.app.stage.addChild(this.worldContainer);

    this.viewport = new Viewport(width, height);
    // Read at use: the dock slide moves the box without resizing it, so a recorded origin goes stale.
    this.viewport.setOriginSource(() => {
      const rect = viewportRect(container);
      return { x: rect.left, y: rect.top };
    });

    // The bus outlives any one renderer (StrictMode remounts the canvas), so destroy() detaches these.
    this.detachBus = listenAll(eventBus, {
      'cells-changed': (data) => {
        if (!this.drawnState || this.still) return;
        const cells = cellsOn(data.cells, TERRAIN_GRID);
        const show = (staged: boolean): void => {
          const state = this.drawnState;
          if (!state) return;
          this.baseLayer.redrawCells(cells, state);
          this.terrainLayer.redrawCells(cells, state);
          this.numbers.refresh(cells);
          if (staged && cells.length > 0) this.overlayLayer.flashCommit([cellSet(TERRAIN_GRID, cells)]);
          this.requestRender();
        };
        if (stagedWithoutTerrain(data.cause, cells)) show(false);
        else this.arrival.show(data.cause, show);
      },
      'objects-changed': (data) => {
        if (this.still || this.hold.released) return;
        for (const step of arrivalSteps(data)) {
          this.arrival.show(step.cause, (staged) => {
            if (this.hold.released) return;
            const numbers = this.numbers.shown();
            const masked = numbers ? this.numbers.maskedBy(step.removed ?? [], step.added ?? []) : null;
            if (step.removed) this.objectLayer.removeObjects(step.removed);
            if (staged) for (const added of step.added ?? []) this.objectLayer.requestPlop(added.id);
            if (step.added) this.objectLayer.addObjects(step.added);
            if (numbers) this.numbers.refresh(masked ?? undefined);
            this.requestRender();
          });
        }
      },
      'validation-failed': (data) => {
        if (this.still) return;
        this.overlayLayer.flashErrors(data.errors);
        this.requestRender();
      },
      // Latest-wins, so a burst of undos flashes once.
      'history-applied': ({ cells, objects }) => {
        if (this.still) return;
        this.arrival.land();
        this.overlayLayer.flashCommit(resolveHistoryFlash(cells, objects));
        this.requestRender();
      },
    });

    // Pixi adds its own ungated `app.render` to the ticker at construction, whatever `autoStart`
    // says; left there it draws every frame beside renderTick, which must be the only drawer.
    this.app.ticker.remove(this.app.render, this.app);
    this.app.ticker.add(this.renderTick);
    this.app.ticker.start();
    this.requestRender();
  }

  /** `grid` is the grid the cell lines draw on, or null for none; a `still` map takes none of the
   *  bus's edits. */
  initMap(state: GridState, grid: GridId | null, showChunks?: boolean, opts?: { labels?: boolean; still?: boolean }): void {
    this.arrival.drop();
    this.currentState = state;
    this.still = opts?.still ?? false;
    // Number rasters built so far are the previous map's, which the view settings may rebuild just before a swap.
    this.numbers.mapChanged();
    this.gridLayer.setMap(state.template, grid, showChunks ?? false);
    this.requestRender();
    if (!this.hold.released) this.drawMap(state);

    this.viewport.fitToMap(state.template.width, state.template.height);
    this.applyViewportTransform();

    // The grid and then the chunk labels follow the first paint, a frame apart, so no frame carries
    // their tessellation and text rasters together; a newer map or a teardown skips them.
    const current = (): boolean => !this.destroyed && this.currentState === state;
    requestAnimationFrame(() => {
      if (!current()) return;
      this.gridLayer.redraw(this.viewport.getZoom());
      this.requestRender();
      // A figure opts out: the labels sit outside the map, and their rasters are this pass's cost.
      if (opts?.labels === false) return;
      requestAnimationFrame(() => {
        if (!current()) return;
        this.labelLayer.build(state.template, current);
        this.requestRender();
      });
    });
  }

  /** The base, terrain and object layers' drawing of `state`, whole. */
  private drawMap(state: GridState): void {
    this.baseLayer.drawFull(state);
    this.terrainLayer.drawFull(state);
    this.objectLayer.sync(state.objects);
  }

  /** Lets go of what the base, terrain and object layers drew of the map, for a view that stays
   *  off screen: their Graphics, sprites and road surfaces are destroyed and edits pass them by.
   *  The map itself is the store's, so `restoreMap` draws it as it then stands. */
  releaseMap(): void {
    if (!this.destroyed) this.hold.release();
  }

  /** Draws the map let go by `releaseMap` again, under the camera and the settings as they stand;
   *  nothing where it was not let go. */
  restoreMap(): void {
    if (this.destroyed) return;
    this.hold.restore();
    // A canvas whose buffer was given back while it was off screen shows its frame before the view does.
    if (this.frameOwed) {
      this.frameOwed = false;
      this.renderTick();
    }
  }

  /** Reconciles the object layer with the map after a bulk commit (Generate, Clear, a macro press).
   *  Every mutation emits its own `objects-changed`, so this is a backstop. */
  resyncObjects(): void {
    if (!this.drawnState) return;
    this.objectLayer.sync(this.drawnState.objects);
    this.numbers.refresh();
    this.requestRender();
  }

  /** The passive overlays last given, so a toggle repaints only what it changed. */
  private passive: PassiveOverlays | null = null;

  /** The Settings choices: the grid and chunk bounds, and the layer numbers. */
  setPassiveOverlays(flags: PassiveOverlays): void {
    const prev = this.passive;
    this.passive = { ...flags };
    if (this.currentState && (!prev || prev.grid !== flags.grid || prev.chunks !== flags.chunks)) {
      this.gridLayer.setVisibility(flags.grid, flags.chunks, this.viewport.getZoom());
      this.requestRender();
    }
    if (!prev || prev.numbers !== flags.numbers) this.numbers.setShown(flags.numbers);
  }

  /** Layer visibility from the panel: only the affected cells redraw, and the number raster, which
   *  bakes visibility, is rebuilt. */
  setLayerVisibility(visibility: Readonly<Record<number, boolean>>): void {
    this.terrainLayer.applyLayerVisibility(this.drawnState, visibility);
    this.objectLayer.setLayerVisibility(visibility);
    this.numbers.layersChanged();
  }

  setContentView(view: ContentView): void {
    this.objectLayer.setContentView(view);
  }

  /** The notes layer's drawn extent (`AnnotationLayer.inkExtent`), its fades settled first. */
  annotationExtent(): ReturnType<AnnotationLayer['inkExtent']> {
    this.annotationLayer.settleFades();
    return this.annotationLayer.inkExtent();
  }

  /** End every note fade where it is heading, so a reset map holds none of the notes it dropped. */
  settleAnnotations(): void {
    this.annotationLayer.settleFades();
  }

  /** The plan-notes layer, drawn whole. */
  drawAnnotations(...args: Parameters<AnnotationLayer['draw']>): void {
    this.overlayLayer.setNoteInkScale(args[1].inkScale);
    this.annotationLayer.draw(...args);
  }

  /** This renderer as the tool layer's active view, built once: the viewport's projection, the Pixi
   *  overlay, and camera verbs that move the viewport and re-apply its transform. */
  asEditorView(): ActiveView {
    this.editorView ??= this.buildEditorView();
    return this.editorView;
  }

  private editorView: ActiveView | null = null;

  private buildEditorView(): ActiveView {
    return {
      projection: this.viewport,
      overlay: this.overlayLayer,
      rendersState: () => this.currentState,
      onNextPaint: (cb: () => void) => this.onNextPaint(cb),
      plopObject: (id: string) => this.objectLayer.requestPlop(id),
      animateRotation: (id, from, to, onFrame) => this.objectLayer.animateRotation(id, from, to, onFrame),
      animateGroupRotation: (turn, onFrame) => this.objectLayer.animateGroupRotation(turn, onFrame),
      animateRemove: (id: string) => this.objectLayer.animateRemove(id),
      showLoupe: (at) => showLoupe(this.loupeSource, at),
      hideLoupe,
      camera: camera2d({
        viewport: this.viewport,
        applyViewportTransform: () => this.applyViewportTransform(),
        play: this.play,
        mapSize: () => this.currentState?.template ?? null,
      }, this.glide),
    };
  }

  applyViewportTransform(): void {
    const zoom = this.viewport.getZoom();
    const stage = this.viewport.stageTransform();
    this.worldContainer.scale.set(stage.scale);
    this.worldContainer.pivot.set(stage.pivot.x, stage.pivot.y);
    this.worldContainer.position.set(stage.position.x, stage.position.y);
    this.worldContainer.rotation = stage.rotation;
    if (this.currentState && this.gridLayer.follow(zoom)) this.settleGridLater();
    const rect = this.cullLayers();
    this.numbers.follow(zoom, rect);
    this.objectLayer.updateLod(zoom, this.app.renderer.resolution);
    this.objectLayer.setNumberZoom(zoom);
    this.overlayLayer.setViewZoom(zoom);
    this.annotationLayer.setCellPixels(zoom * TILE_SIZE);
    this.eventBus.emit('viewport-changed', { zoom });
    this.requestRender();
  }

  private gridSettle: ReturnType<typeof setTimeout> | null = null;

  /** Draws the grid's strokes at the view's own scale once the zoom has rested `GRID_SETTLE_MS`. */
  private settleGridLater(): void {
    if (this.gridSettle !== null) clearTimeout(this.gridSettle);
    this.gridSettle = setTimeout(() => {
      this.gridSettle = null;
      if (this.destroyed || !this.currentState) return;
      this.gridLayer.follow(this.viewport.getZoom(), true);
      this.requestRender();
    }, GRID_SETTLE_MS);
  }

  /** Shows only the terrain and object chunks the camera rect reaches: Pixi has no culling of its
   *  own, and every frame would otherwise walk the whole map. */
  private cullLayers() {
    const rect = this.viewport.visibleWorldRect();
    this.terrainLayer.cull(rect);
    this.objectLayer.cull(rect);
    return rect;
  }

  private lastPageZoom = pageZoom();

  /**
   * Follows the box the interface gives the map, keeping the world point at the box centre where
   * it was, as the 3D camera does; the dock slide then moves nothing on screen. The anchor is read
   * before the page-zoom rebase, which redefines the css px. Where the box stands is read by the
   * projection at use.
   */
  resize(width: number, height: number): void {
    const centre = this.viewport.worldAtCentre();
    // A page-zoom step arrives as a resize; an ordinary window resize leaves the factor unchanged.
    const zoom = pageZoom();
    if (zoom !== this.lastPageZoom) {
      this.viewport.rebaseForPageZoom(zoom / this.lastPageZoom);
      this.lastPageZoom = zoom;
    }
    this.app.renderer.resize(width, height);
    this.viewport.resize(width, height);
    this.viewport.centreOn(centre);
    // The resize moved the camera (anchor, rebase, clamp), so the stage takes it now.
    this.applyViewportTransform();
    // A view off screen with its buffer given back keeps it so: it draws at the new size when it returns.
    if (this.bufferRested) { this.shrinkBuffer(); return; }
    // Buffer allocation clears the canvas; paint before ResizeObserver returns to the compositor.
    this.renderTick();
  }

  /** Reveals every culled chunk for a capture, which renders the whole map whatever the camera
   *  shows, after repainting pending edits and road surfaces. Returns the re-cull. */
  private uncullForCapture(): () => void {
    this.arrival.land();
    this.flushDirtyChunks();
    this.objectLayer.flushRoadRegions();
    const everything = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
    this.terrainLayer.cull(everything);
    this.objectLayer.cull(everything);
    return () => this.cullLayers();
  }

  /** The live-world captures (`capture/live-capture.ts`). */
  private liveCapture: LiveCapture | null = null;
  private get live(): LiveCapture {
    return this.liveCapture ??= new LiveCapture({
      app: this.app,
      worldContainer: this.worldContainer,
      annotationLayer: this.annotationLayer,
      overlayLayer: this.overlayLayer,
      gridLayer: this.gridLayer,
      labelLayer: this.labelLayer,
      mapLayers: [this.baseLayer.container, this.terrainLayer.container, this.objectLayer.container],
      state: () => this.currentState,
      settle: () => this.arrival.land(),
      withAllLayers: (state, capture) =>
        this.terrainLayer.withAllLayersVisible(state, () => this.objectLayer.withAllLayersVisible(capture)),
      withAllContent: (capture) => this.objectLayer.withAllContent(capture),
      uncull: () => this.uncullForCapture(),
      flushDirtyChunks: () => this.flushDirtyChunks(),
      flushNumbers: () => this.numbers.buildAll(),
      restoreGrid: () => { if (this.currentState) this.gridLayer.redraw(this.viewport.getZoom()); },
      requestRender: () => this.requestRender(),
    });
  }

  /** The live map as `options` describe it (`view/map-capture.ts`). A `complete` capture shows
   *  every layer, hidden ones included, as a saved map holds them. */
  capture(options: MapCaptureOptions = {}): HTMLCanvasElement | null {
    return this.hold.drawnFor(() => this.live.capture(options));
  }

  /** `capture` as a PNG data URL, or null when the capture or its encoding failed. */
  captureImage(options: MapCaptureOptions = {}): string | null {
    const canvas = this.capture(options);
    try { return canvas?.toDataURL('image/png') ?? null; } catch { return null; }
  }

  /** Longest side a render target may have here. */
  textureCap(): number {
    return this.live.textureCap();
  }

  /** Resolves once the pictures the live map's objects and roads draw from have arrived or failed to
   *  (`capture/map-pictures.ts`); at once with no map. */
  picturesReady(): Promise<void> {
    return this.currentState ? mapPicturesReady(this.currentState) : Promise.resolve();
  }

  /** A picture of `state` as its saved map holds it. The map this renderer shows, asked for with no
   *  notes and nothing drawn over it, is baked from the layers already drawn, in the frame the
   *  detached capture takes: building a large map's layers a second time for its own picture held
   *  several hundred megabytes more for a moment, enough for a phone to end the page. Any other
   *  state, and the live one while its drawings are let go, is built off stage: detached layers
   *  preserve the live camera, culling and sprites (`capture/detached-capture.ts`). */
  async captureState(state: GridState, capture: DetachedCaptureOptions = {}): Promise<HTMLCanvasElement | null> {
    const plain = capture.notes === null && !capture.flagged?.length && !capture.grid && capture.only === undefined;
    if (plain && state === this.currentState && !this.hold.released) {
      await mapPicturesReady(state);
      if (!this.destroyed && state === this.currentState && !this.hold.released) {
        return this.capture({ content: 'complete', annotations: false, maxPx: capture.maxPx ?? 640, frame: mapPictureFrame(state, capture.frame) });
      }
    }
    return captureDetachedState(this.app, () => this.destroyed, state, capture);
  }

  /** Shows only the chunks the loupe's `square` (css px of the canvas) reaches, or with null the
   *  camera's chunks again. */
  private cullLoupe(square: LoupeSquare | null): void {
    if (!square) { this.cullLayers(); return; }
    const rect = this.viewport.visibleWorldRect(square);
    this.terrainLayer.cull(rect);
    this.objectLayer.cull(rect);
  }

  destroy(): void {
    this.destroyed = true;
    this.arrival.drop();
    if (this.gridSettle !== null) clearTimeout(this.gridSettle);
    this.hold.stop();
    this.beats.clear();
    this.loupeRegion?.release();
    this.glide.cancel?.();
    this.unwatchContext();
    this.restCheck?.cancel();
    this.frames.painted();  // a destroyed renderer never draws again; a waiter must not hang on it
    releaseLoupeSource(this.loupeSource);
    this.detachBus();
    this.labelLayer.dispose();
    this.overlayLayer.dispose();
    this.objectLayer.releaseIcons();
    const canvas = this.app.view as HTMLCanvasElement;
    this.app.destroy(false, { children: true });
    canvas.parentElement?.removeChild(canvas);
  }
}
