/**
 * A capture of a state that is not the live map (a thumbnail, a candidate, a saved map): its own
 * base, terrain, object and notes layers, and any flags, built off stage, so the live camera, culling and sprites
 * stay untouched. Thumbnails frame the saved island and whatever it draws past it, or an explicit
 * crop, excluding the surrounding grid sea (`thumbnail.ts:mapPictureFrame`). Icons, road tiles and
 * the road-band clipper must be ready before this single-pass capture, so it waits for them.
 */
import { GridLayer } from '../layers/grid-layer';
import { PLACEMENT_GRID } from '../../../core/game/profile';
import * as PIXI from 'pixi.js-legacy';
import type { GridState, PlacedObject } from '../../../core/model/types';
import type { AnnotationsState } from '../../../core/model/annotations';
import { isCoatingItem } from '../../../core/model/traits';
import { getCatalogItem } from '../../../state/catalog';
import { iconArt, type IconArt } from '../../../assets/icon-urls';
import { annotationInkScale } from '../../../core/model/annotation/text-metrics';
import { TILE_SIZE } from '../geometry/world';
import { surfaceImagesReady } from '../../shared/road/surface-image';
import { roadTileReady } from '../../shared/road/tile-texture';
import { roadMaterialSettled } from '../../shared/road/material';
import { noteTagLabel, pictureNotes } from '../../shared/annotation/draw-options';
import { decodeIcons } from '../draw/icon-texture';
import { objectSpriteArt } from '../draw/object-sprite';
import { BaseLayer } from '../layers/base-layer';
import { TerrainLayer } from '../layers/terrain-layer';
import { ObjectLayer } from '../layers/object-layer';
import { AnnotationLayer } from '../layers/annotation-layer';
import { OverlayFlagged } from '../layers/overlay/flagged';
import { mapPictureFrame, type CellFrame } from './thumbnail';
import { bakeRegion, frameRegion, regionResolution } from './live-capture';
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
}

export async function captureDetachedState(
app: PIXI.Application, destroyed: () => boolean, state: GridState, capture: DetachedCaptureOptions = {},
): Promise<HTMLCanvasElement | null> {
  const { maxPx = 640, frame } = capture;
  const icons = new Set<IconArt>();
  const tiles = new Set<IconArt>();

  let banded = false;
  for (const obj of state.objects.values()) {
    const item = getCatalogItem(obj.catalogId);
    if (item?.roadMaterial) banded = true;

    const art = objectSpriteArt(obj, item);
    if (art) icons.add(art);
    // A road carries a colour, so it has no sprite — its art reaches the map as the fill of
    // its surface instead, one tile per material.
    const tile = isCoatingItem(item) ? item!.icon : undefined;
    const tileArt = tile ? iconArt(tile) : undefined;
    if (tileArt) tiles.add(tileArt);
  }
  // A flag carries the object's own picture (`overlay/ghost.ts:paintItemSprite`).
  for (const obj of capture.flagged ?? []) {
    const art = objectSpriteArt(obj, getCatalogItem(obj.catalogId));
    if (art) icons.add(art);
  }
  await Promise.all([
    surfaceImagesReady(Array.from(state.objects.values(), obj => getCatalogItem(obj.catalogId))), decodeIcons(icons),
    ...[...tiles].map((art) => roadTileReady(art)), ...(banded ? [roadMaterialSettled()] : []),
  ]);
  if (destroyed()) return null;

  // A capture renders explicitly (generateTexture, below): no draw call here owes anyone a
  // render window, and with no frame loop every beat (a note's arrival) lands at once.
  const quiet = (): void => {};
  const base = new BaseLayer(quiet);
  const terrain = new TerrainLayer(quiet);
  const objects = new ObjectLayer({ state: () => state, requestRender: quiet });
  const world = new PIXI.Container();
  world.addChild(base.container, terrain.container, objects.container);
  const grid = capture.grid ? new GridLayer() : null;
  if (grid) { grid.setMap(state.template, PLACEMENT_GRID, false); world.addChild(grid.container); }
  try {
    base.drawFull(state);
    terrain.drawFull(state);
    objects.sync(state.objects);
    // sync only queues the road surfaces for the next frame, and this capture has none: the world
    // is rasterized below and destroyed on the way out. Draw them now, as every other capture does.
    objects.flushRoadRegions();
    // The plan notes as the map's notes layer shows them, drawn by the real annotation layer. No
    // draft or selection: those are the editor's.
    const shown = pictureNotes(state, capture.notes);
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
    const region = frameRegion(mapPictureFrame(state, frame, capture.flagged));
    if (region.width <= 0 || region.height <= 0) return null;
    const resolution = regionResolution(app.renderer, region, maxPx);
    notes?.setCellPixels(resolution * TILE_SIZE, true);
    grid?.drawForCapture(resolution, false);
    if (capture.flagged?.length) {
      // The live overlay's own flags, above the notes as the overlay stands above them. A picture
      // pixel is about a device pixel where it is shown, so an edge keeps its css width.
      const flags = new OverlayFlagged({ requestRender: quiet, play: settleAtOnce, viewZoom: resolution / maxRenderScale(), disposed: false });
      world.addChild(flags.washGraphics, flags.spriteSlot, flags.edgeGraphics);
      flags.show(capture.flagged);
    }
    return bakeRegion(app.renderer, world, region, resolution);
  } catch {
    return null;
  } finally {
    // The icon textures are shared with the live scene and with the next capture, so only the
    // nodes go.
    world.destroy({ children: true, texture: false, baseTexture: false });
  }
}
