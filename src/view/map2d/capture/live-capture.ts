/**
 * Captures of the live 2D world, as a capture's options name them: the whole map or an inclusive cell
 * rect in its capture frame, an export tile, and the plan notes or the grid alone on transparency. Every capture bakes the world
 * with the editor's transform reset and its chrome hidden, whatever the camera shows, and puts the
 * editor back as it stood.
 */
import * as PIXI from 'pixi.js-legacy';
import type { GridState } from '../../../core/model/types';
import type { CellEdges } from '../../../core/model/annotation/dimensions';
import { type MapFrame } from '../../../core/grid/map-chunks';
import { cellsCaptureFrame, mapCaptureFrame } from '../../../core/grid/capture-frame';
import { TILE_SIZE } from '../geometry/world';
import { DEFAULT_CAPTURE_PX, type MapCaptureOptions } from '../../map-capture';
import type { AnnotationLayer } from '../layers/annotation-layer';
import type { OverlayLayer } from '../layers/overlay-layer';
import type { GridLayer } from '../layers/grid-layer';
import type { LabelLayer } from '../layers/label-layer';

/** What the captures read from the renderer that holds them. */
interface LiveCaptureHost {
  readonly app: PIXI.Application;
  readonly worldContainer: PIXI.Container;
  readonly annotationLayer: AnnotationLayer;
  readonly overlayLayer: OverlayLayer;
  readonly gridLayer: GridLayer;
  readonly labelLayer: LabelLayer;
  /** The base, terrain and object layers' roots, which the single-layer captures hide. */
  readonly mapLayers: readonly PIXI.Container[];
  state(): GridState | null;
  /** Lands what is still arriving on screen, so a capture holds the map as it is. */
  settle(): void;
  /** Runs `capture` with every layer of `state` shown, hidden ones included, and puts them back. */
  withAllLayers<T>(state: GridState, capture: () => T): T;
  /** Repaint pending edits and reveal every culled chunk; returns the re-cull for the live camera. */
  uncull(): () => void;
  flushDirtyChunks(): void;
  /** Brings the layer numbers up to the map, in the detail that reads at `resolution`. */
  drawNumbersAt(resolution: number): void;
  /** Give the layer numbers the detail of the editor's own zoom back. */
  restoreNumbers(): void;
  /** Put the editor's own grid back after a bake drew it at its resolution. */
  restoreGrid(): void;
  requestRender(): void;
}

export class LiveCapture {
  constructor(private readonly host: LiveCaptureHost) {}

  /** Longest side a render target may have on this renderer (`textureCap`). */
  textureCap(): number {
    return textureCap(this.host.app.renderer);
  }

  /** The live map as `options` describe it (`view/map-capture.ts`). A `complete` capture shows
   *  every layer, hidden ones included, as a saved map holds them. */
  capture(options: MapCaptureOptions = {}): HTMLCanvasElement | null {
    this.host.settle();
    const { content = 'map', maxPx = DEFAULT_CAPTURE_PX, grid = false, annotations, rect, tile, frame } = options;
    switch (content) {
      case 'notes': return this.annotationsCanvas(maxPx);
      case 'grid': return this.gridCanvas(maxPx);
      case 'complete': {
        const state = this.host.state();
        if (!state) return null;
        return this.host.withAllLayers(state, () => this.capture({ ...options, content: 'map', annotations: annotations ?? true }));
      }
      case 'map':
        return tile
          ? this.regionCanvas(tile.region, tile.resolution, grid, annotations)
          : this.mapCanvas(maxPx, grid, rect, annotations, frame);
    }
  }

  /** The map, an inclusive saved-cell `rect` with terrain's half-cell bleed or the capture frame
   *  `framed` as given, at most `maxPx` on its long side. `annotations` overrides the notes layer's eye for this capture; omitted keeps
   *  the editor's. */
  private mapCanvas(
    maxPx: number, includeGrid: boolean, rect?: { x1: number; y1: number; x2: number; y2: number }, annotations?: boolean, framed?: MapFrame,
  ): HTMLCanvasElement | null {
    const state = this.host.state();
    if (!state) return null;
    return this.withLiveWorld(state, annotations, () => {
      const { width, height } = state.template;
      let frame: MapFrame;
      if (framed) {
        frame = framed;
      } else if (rect) {
        const x1 = Math.max(0, Math.min(rect.x1, rect.x2));
        const y1 = Math.max(0, Math.min(rect.y1, rect.y2));
        const x2 = Math.min(width - 1, Math.max(rect.x1, rect.x2));
        const y2 = Math.min(height - 1, Math.max(rect.y1, rect.y2));
        if (x2 < x1 || y2 < y1) return null;
        frame = cellsCaptureFrame({ x: x1, y: y1, width: x2 - x1 + 1, height: y2 - y1 + 1 });
      } else {
        frame = mapCaptureFrame(state.template);
      }
      const region = frameRegion(frame);
      if (region.width <= 0 || region.height <= 0) return null;
      return this.bake(region, regionResolution(this.host.app.renderer, region, maxPx), this.chrome(includeGrid), frame);
    });
  }

  /** An export tile: `region` in px relative to the capture frame, its sea margin or terrain bleed
   *  included, at `resolution`. */
  private regionCanvas(
    region: { x: number; y: number; w: number; h: number }, resolution: number, includeGrid: boolean, annotations?: boolean,
  ): HTMLCanvasElement | null {
    const state = this.host.state();
    if (!state) return null;
    return this.withLiveWorld(state, annotations, () => {
      const frame = mapCaptureFrame(state.template);
      const world = new PIXI.Rectangle(region.x + frame.x * TILE_SIZE, region.y + frame.y * TILE_SIZE, region.w, region.h);
      if (world.width <= 0 || world.height <= 0) return null;
      return this.bake(world, resolution, this.chrome(includeGrid), frame);
    });
  }

  /**
   * The plan-notes ink alone, for the stylize compose step that lays the user's ink back over a
   * redrawn map bitmap. Every other layer is hidden, and a fresh render target clears to
   * transparent (the paper only appears in other captures because the base layer fills the region
   * opaquely), so nothing but ink paints. An empty notes layer would capture as a blank sheet the
   * compose step cannot use, so a map without notes returns null.
   */
  private annotationsCanvas(maxPx: number): HTMLCanvasElement | null {
    const state = this.host.state();
    if (!state || (state.annotations?.items.length ?? 0) === 0) return null;
    const notes = this.host.annotationLayer.container;
    const prev = notes.visible;
    notes.visible = true;
    try {
      const { overlayLayer, gridLayer, labelLayer } = this.host;
      return this.layerCanvas(state, maxPx, [...this.host.mapLayers, gridLayer.container, overlayLayer.container, labelLayer.container]);
    } finally {
      notes.visible = prev;
    }
  }

  /** The grid alone (sub, cell and chunk lines), transparent everywhere else: the layer the stylize
   *  compose step lays over a redrawn map so a stylized export keeps the grid a plain one bakes in.
   *  Forced on for the bake whatever the editor shows; the chunk labels stay hidden, since the
   *  composition draws its own legend outside the map. */
  private gridCanvas(maxPx: number): HTMLCanvasElement | null {
    const state = this.host.state();
    if (!state) return null;
    const { annotationLayer, overlayLayer, labelLayer } = this.host;
    return this.layerCanvas(state, maxPx, [...this.host.mapLayers, annotationLayer.container, overlayLayer.container, labelLayer.container]);
  }

  /** Runs a capture of the live world as it is: every chunk revealed and repainted, the notes'
   *  eye overridden when asked, and both put back however the capture ends. */
  private withLiveWorld(state: GridState, annotations: boolean | undefined, capture: () => HTMLCanvasElement | null): HTMLCanvasElement | null {
    const recull = this.host.uncull();
    const notes = this.host.annotationLayer.container;
    const prevAnnotations = notes.visible;
    if (annotations !== undefined) notes.visible = annotations && (state.annotations?.items.length ?? 0) > 0;
    try {
      // The live containers again: a hidden canvas holds its chunk repaints, and this bake must
      // show the map as it is.
      this.host.flushDirtyChunks();
      return capture();
    } catch {
      return null;
    } finally {
      notes.visible = prevAnnotations;
      recull();
    }
  }

  /** The whole capture frame with `hidden` layers off, on transparency. */
  private layerCanvas(state: GridState, maxPx: number, hidden: PIXI.Container[]): HTMLCanvasElement | null {
    const recull = this.host.uncull();
    try {
      const frame = mapCaptureFrame(state.template);
      const region = frameRegion(frame);
      if (region.width <= 0 || region.height <= 0) return null;
      return this.bake(region, regionResolution(this.host.app.renderer, region, maxPx), hidden, frame);
    } catch {
      return null;
    } finally {
      recull();
    }
  }

  /** The editor chrome a map capture hides: the tool overlay and the chunk labels always, and the
   *  reference grid unless the export bakes it. */
  private chrome(includeGrid: boolean): PIXI.Container[] {
    const { overlayLayer, gridLayer, labelLayer } = this.host;
    return includeGrid
      ? [overlayLayer.container, labelLayer.container]
      : [gridLayer.container, overlayLayer.container, labelLayer.container];
  }

  /**
   * Renders `region` of the world at `resolution` into a canvas with `hidden` off. A capture that
   * keeps the reference grid bakes the same grid the editor draws (sub, cell and chunk lines) at
   * the capture's resolution, and the editor's own grid is put back after. `frame` is the whole
   * picture's, of which `region` may be one tile: the notes keep their badges inside it.
   */
  private bake(region: PIXI.Rectangle, resolution: number, hidden: PIXI.Container[], frame: MapFrame): HTMLCanvasElement | null {
    const { app, worldContainer: world, annotationLayer, gridLayer } = this.host;
    const grid = !hidden.includes(gridLayer.container);
    if (grid) gridLayer.drawForCapture(resolution);
    this.host.drawNumbersAt(resolution);
    const prevVisible = hidden.map((c) => c.visible);
    // generateTexture bakes the container's current transform, so the editor's pan, zoom and turn
    // would render the map small, off-corner and turned inside the region. Reset to identity for the
    // capture (the map's local content then fills the template region), restore after.
    const live = {
      x: world.position.x, y: world.position.y, sx: world.scale.x, sy: world.scale.y,
      rotation: world.rotation, pivotX: world.pivot.x, pivotY: world.pivot.y,
    };
    hidden.forEach((c) => { c.visible = false; });
    annotationLayer.setPictureCellPixels(resolution * TILE_SIZE, frameEdges(frame));
    world.setTransform();
    world.updateTransform(); // ensure the identity matrix is current before generateTexture bakes it
    try {
      return bakeRegion(app.renderer, world, region, resolution);
    } finally {
      world.setTransform(live.x, live.y, live.sx, live.sy, live.rotation, 0, 0, live.pivotX, live.pivotY);
      annotationLayer.setCellPixels(live.sx * TILE_SIZE, true);
      hidden.forEach((c, i) => { c.visible = prevVisible[i]!; });
      if (grid) this.host.restoreGrid();
      this.host.restoreNumbers();
      this.host.requestRender();
    }
  }
}

/** A capture frame as its edges in cells. */
export function frameEdges(frame: MapFrame): CellEdges {
  return { left: frame.x, top: frame.y, right: frame.x + frame.width, bottom: frame.y + frame.height };
}

/** A capture frame in cells as the world px rectangle a bake renders. */
export function frameRegion(frame: MapFrame): PIXI.Rectangle {
  return new PIXI.Rectangle(frame.x * TILE_SIZE, frame.y * TILE_SIZE, frame.width * TILE_SIZE, frame.height * TILE_SIZE);
}

/** Longest side a render target may have on `renderer`: the texture and the multisample renderbuffer
 *  ceilings both bound it, and the smaller one is what fails first on huge maps. */
function textureCap(renderer: PIXI.IRenderer): number {
  const glr = renderer as unknown as { gl?: WebGLRenderingContext };
  const gl = glr.gl && typeof glr.gl.getParameter === 'function' ? glr.gl : null;
  const maxTex = gl ? (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) : 0;
  const maxRb = gl ? (gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number) : 0;
  const hardMax = Math.min(...[maxTex, maxRb].filter((v) => v && v > 0));
  return Number.isFinite(hardMax) ? hardMax : Infinity;
}

/** The resolution that bakes `region` at most `maxPx` on its long side and within `renderer`'s
 *  render-target ceiling: past it the upload comes back black. */
export function regionResolution(renderer: PIXI.IRenderer, region: PIXI.Rectangle, maxPx: number): number {
  return Math.min(1, Math.min(maxPx, textureCap(renderer)) / Math.max(region.width, region.height));
}

/** `region` of `world`, under the transform it stands at, rendered at `resolution` into a canvas. No
 *  multisample: MSAA is invisible on a capture and its renderbuffer has the smaller ceiling. */
export function bakeRegion(renderer: PIXI.IRenderer, world: PIXI.Container, region: PIXI.Rectangle, resolution: number): HTMLCanvasElement {
  const rt = renderer.generateTexture(world, { resolution, region, multisample: PIXI.MSAA_QUALITY.NONE });
  try { return renderer.extract.canvas(rt) as HTMLCanvasElement; }
  finally { rt.destroy(true); }
}

/** Premultiplied RGBA bytes as straight ones, each colour held to 255. A GPU may round a saturated
 *  colour one step above its alpha; a division that lets that wrap round turns the colour to
 *  nothing, as the renderer's own extract does in WebKit with a zone's wash. */
export function straightAlpha(premultiplied: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(premultiplied.length);
  for (let i = 0; i < premultiplied.length; i += 4) {
    const alpha = premultiplied[i + 3]!;
    if (alpha === 0) continue;
    const k = 255 / alpha;
    out[i] = premultiplied[i]! * k;
    out[i + 1] = premultiplied[i + 1]! * k;
    out[i + 2] = premultiplied[i + 2]! * k;
    out[i + 3] = alpha;
  }
  return out;
}

/** `bakeRegion` for a world drawn over nothing, its transparency kept for a picture laid over
 *  another: the render target is read back and taken out of premultiplied form here
 *  (`straightAlpha`). A renderer without a GL context keeps straight colour and extracts as ever. */
export function bakeRegionClear(renderer: PIXI.IRenderer, world: PIXI.Container, region: PIXI.Rectangle, resolution: number): HTMLCanvasElement {
  const rt = renderer.generateTexture(world, { resolution, region, multisample: PIXI.MSAA_QUALITY.NONE });
  try {
    const gl = (renderer as unknown as { gl?: WebGLRenderingContext }).gl;
    if (!gl || typeof gl.readPixels !== 'function') return renderer.extract.canvas(rt) as HTMLCanvasElement;
    (renderer as PIXI.Renderer).renderTexture.bind(rt);
    const scale = rt.baseTexture.resolution;
    const width = Math.max(Math.round(rt.frame.width * scale), 1);
    const height = Math.max(Math.round(rt.frame.height * scale), 1);
    const pixels = new Uint8Array(4 * width * height);
    gl.readPixels(Math.round(rt.frame.x * scale), Math.round(rt.frame.y * scale), width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return renderer.extract.canvas(rt) as HTMLCanvasElement;
    ctx.putImageData(new ImageData(straightAlpha(pixels), width, height), 0, 0);
    return canvas;
  } finally {
    rt.destroy(true);
  }
}
