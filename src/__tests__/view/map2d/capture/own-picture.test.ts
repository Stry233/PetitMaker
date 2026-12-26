// @vitest-environment jsdom
/** A picture of the map the 2D view shows is baked from the layers already drawn: building a large
 *  map's layers a second time for its own picture held enough more memory for a phone to end the page. */
import '../../../_support/pixi-env';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as PIXI from 'pixi.js-legacy';
import { workingMap } from '../../../_support/stored-maps';
import * as mapPictures from '../../../../view/map2d/capture/map-pictures';
import { TerrainLayer } from '../../../../view/map2d/layers/terrain-layer';
import { ObjectLayer } from '../../../../view/map2d/layers/object-layer';
import { mapPictureFrame } from '../../../../view/map2d/capture/thumbnail';
import { MapRenderer } from '../../../../view/map2d/scene/map-renderer';
import type { MapCaptureOptions } from '../../../../view/map-capture';
import type { GridState } from '../../../../core/model/types';

/** The parts of a 2D renderer a picture of a state reads: the map it shows, whether its drawings are
 *  let go, and its live capture, which records what it was asked for. */
function renderer(shown: GridState, released = false): { self: MapRenderer; asked: MapCaptureOptions[] } {
  const asked: MapCaptureOptions[] = [];
  const app = { renderer: { generateTexture: () => ({ destroy: () => {} }), extract: { canvas: () => document.createElement('canvas') } } } as unknown as PIXI.Application;
  const self = {
    app, destroyed: false, currentState: shown, hold: { released },
    capture: (options: MapCaptureOptions) => { asked.push(options); return document.createElement('canvas'); },
  } as unknown as MapRenderer;
  return { self, asked };
}
const picture = (r: MapRenderer, state: GridState, options: Parameters<MapRenderer['captureState']>[1]) => MapRenderer.prototype.captureState.call(r, state, options);

afterEach(() => { vi.restoreAllMocks(); });

describe('a picture of the map the 2D view shows', () => {
  it('is baked from the drawn layers, in the frame and at the size a picture of a saved map has', async () => {
    vi.spyOn(mapPictures, 'mapPicturesReady').mockResolvedValue();
    const terrain = vi.spyOn(TerrainLayer.prototype, 'drawFull');
    const objects = vi.spyOn(ObjectLayer.prototype, 'sync');
    const map = workingMap();
    const { self, asked } = renderer(map);

    expect(await picture(self, map, { maxPx: 1024, notes: null })).not.toBeNull();

    expect(terrain, 'no second terrain layer is built').not.toHaveBeenCalled();
    expect(objects, 'no second object layer is built').not.toHaveBeenCalled();
    expect(asked).toEqual([{ content: 'complete', annotations: false, maxPx: 1024, frame: mapPictureFrame(map) }]);
  });

  it.each([
    ['another map', (map: GridState) => ({ shown: workingMap(), state: map, released: false, options: { notes: null } })],
    ['the shown map with its notes', (map: GridState) => ({ shown: map, state: map, released: false, options: {} })],
    ['the shown map while its drawings are let go', (map: GridState) => ({ shown: map, state: map, released: true, options: { notes: null } })],
  ])('builds its own layers for %s', async (_name, make) => {
    vi.spyOn(mapPictures, 'mapPicturesReady').mockResolvedValue();
    const terrain = vi.spyOn(TerrainLayer.prototype, 'drawFull');
    const { shown, state, released, options } = make(workingMap());
    const { self, asked } = renderer(shown, released);

    await picture(self, state, options);

    expect(terrain).toHaveBeenCalledTimes(1);
    expect(asked).toEqual([]);
  });
});
