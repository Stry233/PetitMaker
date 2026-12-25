// @vitest-environment jsdom
/** A picture of a map's plan notes alone: the notes layer drawn over nothing, in the frame the whole
 *  picture has, with none of the map's layers built and none of its pictures waited for. */
import '../../../_support/pixi-env';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as PIXI from 'pixi.js-legacy';
import { sampleNotes } from '../../../_support/picture-renderer';
import { workingMap } from '../../../_support/stored-maps';
import { captureDetachedState } from '../../../../view/map2d/capture/detached-capture';
import * as mapPictures from '../../../../view/map2d/capture/map-pictures';
import { BaseLayer } from '../../../../view/map2d/layers/base-layer';
import { TerrainLayer } from '../../../../view/map2d/layers/terrain-layer';
import { ObjectLayer } from '../../../../view/map2d/layers/object-layer';
import { AnnotationLayer } from '../../../../view/map2d/layers/annotation-layer';
import { frameEdges, frameRegion, straightAlpha } from '../../../../view/map2d/capture/live-capture';
import { mapPictureFrame } from '../../../../view/map2d/capture/thumbnail';

/** What the renderer was handed to rasterize: how many layers stood in the world, and the region. */
interface Baked { layers: number; region: PIXI.Rectangle }

/** An application whose renderer rasterizes nothing and keeps what it was asked for. */
function app(baked: Baked[]): PIXI.Application {
  const renderer = {
    generateTexture: (world: PIXI.Container, options: { region: PIXI.Rectangle }) => {
      baked.push({ layers: world.children.length, region: options.region });
      return { destroy: () => {} };
    },
    extract: { canvas: () => document.createElement('canvas') },
  };
  return { renderer } as unknown as PIXI.Application;
}

afterEach(() => { vi.restoreAllMocks(); });

describe('a picture of a map\'s notes alone', () => {
  it('draws the notes layer in the whole picture\'s frame and builds none of the map\'s layers', async () => {
    const waited = vi.spyOn(mapPictures, 'mapPicturesReady');
    const base = vi.spyOn(BaseLayer.prototype, 'drawFull');
    const terrain = vi.spyOn(TerrainLayer.prototype, 'drawFull');
    const objects = vi.spyOn(ObjectLayer.prototype, 'sync');
    const notes = vi.spyOn(AnnotationLayer.prototype, 'draw');
    const sized = vi.spyOn(AnnotationLayer.prototype, 'setPictureCellPixels');
    const map = workingMap();
    map.annotations = sampleNotes();
    const baked: Baked[] = [];

    const picture = await captureDetachedState(app(baked), () => false, map, { maxPx: 1024, only: 'notes' });

    expect(picture).not.toBeNull();
    expect(notes).toHaveBeenCalledTimes(1);
    expect(notes.mock.calls[0]![0]?.items).toHaveLength(4);
    expect(base).not.toHaveBeenCalled();
    expect(terrain).not.toHaveBeenCalled();
    expect(objects).not.toHaveBeenCalled();
    expect(waited, 'no icon or road tile is waited for').not.toHaveBeenCalled();
    // A ruler takes its share of the picture and keeps its badge inside it, so the notes are sized for
    // the picture's frame, not a view's.
    expect(sized).toHaveBeenCalledWith(expect.any(Number), frameEdges(mapPictureFrame(map)));
    expect(sized.mock.calls[0]![0]).toBeGreaterThan(0);
    const whole = frameRegion(mapPictureFrame(map));
    expect(baked).toEqual([{ layers: 1, region: expect.objectContaining({ x: whole.x, y: whole.y, width: whole.width, height: whole.height }) }]);
  });

  it('keeps a saturated colour at a part alpha when the GPU rounded it one step above that alpha', () => {
    // A wash of full red at three tenths, as WebKit hands it back: red 77 over alpha 76.
    const [r, g, b, a] = straightAlpha(new Uint8Array([77, 41, 37, 76]));
    expect([r, g, b, a]).toEqual([255, 138, 124, 76]);
    expect([...straightAlpha(new Uint8Array([0, 0, 0, 0, 255, 128, 0, 255]))]).toEqual([0, 0, 0, 0, 255, 128, 0, 255]);
  });

  it('is none for a map whose notes draw nothing', async () => {
    const hidden = workingMap();
    hidden.annotations = sampleNotes(false);
    const baked: Baked[] = [];
    expect(await captureDetachedState(app(baked), () => false, hidden, { only: 'notes' })).toBeNull();
    expect(await captureDetachedState(app(baked), () => false, workingMap(), { only: 'notes' })).toBeNull();
    expect(baked).toEqual([]);
  });
});
