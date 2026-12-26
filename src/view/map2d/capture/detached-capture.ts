/**
 * A capture of a state that is not the live map (a thumbnail, a candidate, a saved map): its own
 * base, terrain, object and notes layers, and any flags, built off stage, so the live camera, culling and sprites
 * stay untouched. Thumbnails frame the saved island and whatever it draws past it, or an explicit
 * crop, excluding the surrounding grid sea (`thumbnail.ts:mapPictureFrame`). Icons, road tiles and
 * the road-band clipper must be ready before this single-pass capture, so it waits for them
 * (`map-pictures.ts`). A capture of the notes alone builds the notes layer and nothing of the map.
 */
import { GridLayer } from '../layers/grid-layer';
import { PLACEMENT_GRID } from '../../../core/game/profile';
import * as PIXI from 'pixi.js-legacy';
import type { GridState, PlacedObject } from '../../../core/model/types';
import type { AnnotationsState } from '../../../core/model/annotation/annotations';
import { annotationInkScale } from '../../../core/model/annotation/text-metrics';
import { TILE_SIZE } from '../geometry/world';
import { noteTagLabel, pictureNotes } from '../../shared/annotation/draw-options';
import { BaseLayer } from '../layers/base-layer';
import { TerrainLayer } from '../layers/terrain-layer';
import { ObjectLayer } from '../layers/object-layer';
import { AnnotationLayer } from '../layers/annotation-layer';
import { OverlayFlagged } from '../layers/overlay/flagged';
import { mapPictureFrame } from './thumbnail';
import { mapPicturesReady } from './map-pictures';
import type { CellFrame } from '../../../core/grid/capture-frame';
import { bakeRegion, bakeRegionClear, frameEdges, frameRegion, regionResolution } from './live-capture';
import { settleAtOnce } from '../../shared/viewport/frame-loop';
import { maxRenderScale } from '../../../platform/device/device-quality';

/** A capture of a map no view shows: the longest side (640 px when omitted), the cells to frame
 *  (the whole map when omitted) and the plan notes drawn over it. */
export interface DetachedCaptureOptions {
  maxPx?: number;
  frame?: CellFrame;
  /** Omitted draws the map's own notes, hidden when its notes layer is; null draws none. */
  notes?: AnnotationsState | null;
  /** Objects drawn flagged over everything, as the live overlay flags them; they need not stand on
   *  the map. */
  flagged?: readonly PlacedObject[];
  /** Draws the reference grid's cell lines over the map, as the grid layer draws them for an export. */
  grid?: boolean;
  /** `notes` draws the plan notes alone, on transparency, in the frame the whole picture has: none
   *  of the map's base, terrain and object layers is built and none of its pictures is waited for,
   *  so the notes lie over a picture of the map without them as one picture of both shows them.
   *  Null where the notes draw nothing. */
  only?: 'notes';
}

export async function captureDetachedState(
app: PIXI.Application, destroyed: () => boolean, state: GridState, capture: DetachedCaptureOptions = {},
): Promise<HTMLCanvasElement | null> {
  const { maxPx = 640, frame } = capture;
  const whole = capture.only !== 'notes';
  // The plan notes as the map's notes layer shows them.
  const shown = pictureNotes(state, capture.notes);
  if (!whole && !shown) return null;
  if (whole) await mapPicturesReady(state, capture.flagged);
  if (destroyed()) return null;

  // A capture renders explicitly (generateTexture, below): no draw call here owes anyone a
  // render window, and with no frame loop every beat (a note's arrival) lands at once.
  const quiet = (): void => {};
  const world = new PIXI.Container();
  const map = whole
    ? { base: new BaseLayer(quiet), terrain: new TerrainLayer(quiet), objects: new ObjectLayer({ state: () => state, requestRender: quiet }) }
    : null;
  if (map) world.addChild(map.base.container, map.terrain.container, map.objects.container);
  const grid = whole && capture.grid ? new GridLayer() : null;
  if (grid) { grid.setMap(state.template, PLACEMENT_GRID, false); world.addChild(grid.container); }
  try {
    if (map) {
      map.base.drawFull(state);
      map.terrain.drawFull(state);
      map.objects.sync(state.objects);
      // sync only queues the road surfaces for the next frame, and this capture has none: the world
      // is rasterized below and destroyed on the way out. Draw them now, as every other capture does.
      map.objects.flushRoadRegions();
    }
    // The notes are drawn by the real annotation layer. No draft or selection: those are the editor's.
    let notes: AnnotationLayer | null = null;
    if (shown) {
      notes = new AnnotationLayer(quiet);
      world.addChild(notes.container);
      notes.draw(shown, {
        draft: null, selectionIds: [], inkScale: annotationInkScale(state.template),
        tagLabel: noteTagLabel({ annotations: shown }),
      });
    }

    // Thumbnail framing excludes the surrounding reference-grid sea and retains terrain bleed.
    const cells = mapPictureFrame(state, frame, capture.flagged);
    const region = frameRegion(cells);
    if (region.width <= 0 || region.height <= 0) return null;
    const resolution = regionResolution(app.renderer, region, maxPx);
    notes?.setPictureCellPixels(resolution * TILE_SIZE, frameEdges(cells));
    grid?.drawForCapture(resolution, false);
    if (whole && capture.flagged?.length) {
      // The live overlay's own flags, above the notes as the overlay stands above them. A picture
      // pixel is about a device pixel where it is shown, so an edge keeps its css width.
      const flags = new OverlayFlagged({ requestRender: quiet, play: settleAtOnce, viewZoom: resolution / maxRenderScale(), disposed: false });
      world.addChild(flags.washGraphics, flags.spriteSlot, flags.edgeGraphics);
      flags.show(capture.flagged);
    }
    return (whole ? bakeRegion : bakeRegionClear)(app.renderer, world, region, resolution);
  } catch {
    return null;
  } finally {
    // The icon textures are shared with the live scene and with the next capture, so only the
    // nodes go.
    map?.objects.releaseIcons();
    world.destroy({ children: true, texture: false, baseTexture: false });
  }
}
