// @vitest-environment jsdom
/**
 * Where a package packs catalog icons into atlases, a placed object's 2D sprite draws from a texture
 * of its own frame's size, cut from the atlas, so no zoom or mip level shows a neighbour; the atlas
 * decodes once for every icon asked for meanwhile.
 */
import '../../../_support/pixi-env';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as PIXI from 'pixi.js-legacy';
import { ObjectLayer } from '../../../../view/map2d/layers/object-layer';
import { getIconTexture } from '../../../../view/map2d/draw/icon-texture';
import { iconArt } from '../../../../assets/icon-urls';
import { __resetIconPictures } from '../../../../view/shared/icon/icon-picture';
import type { PlacedObject } from '../../../../core/model/types';

vi.mock('../../../../assets/catalog-icons', () => ({
  CATALOG_PICTURES: {
    files: {},
    sheets: [{ url: 'data:image/webp;base64,c2hlZXQ=', w: 512, h: 256 }],
    frames: { 'tree-apple': [0, 200, 40, 100, 160], 'tree-fir': [0, 0, 0, 120, 120], 'tree-baobab': [0, 320, 0, 100, 160] },
  },
}));

/** Every picture load the page starts, landing only when the test says so. */
function stubImages(): Array<{ src: string; land: () => void }> {
  const loads: Array<{ src: string; land: () => void }> = [];
  vi.stubGlobal('Image', class {
    width = 0;
    height = 0;
    onload?: () => void;
    onerror?: () => void;
    set src(url: string) { loads.push({ src: url, land: () => { this.width = 512; this.height = 256; this.onload?.(); } }); }
  });
  return loads;
}
const settled = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

afterEach(() => { vi.unstubAllGlobals(); __resetIconPictures(); });

const tree = (catalogId: string): PlacedObject => ({ id: catalogId, catalogId, position: { x: 2, y: 3 }, rotation: 0, elevation: 0 });

/** The picture a placed object's wrapper draws. */
function objectSprite(layer: ObjectLayer, id: string): PIXI.Sprite {
  const wrapper = (layer as unknown as { objectMap: Map<string, PIXI.Container> }).objectMap.get(id)!;
  return wrapper.children.find((c): c is PIXI.Sprite => c instanceof PIXI.Sprite && !(c instanceof PIXI.Text))!;
}

describe('a packed icon on the 2D map', () => {
  it('draws a texture its frame\'s size, cut from one decode of the atlas', async () => {
    const loads = stubImages();
    const layer = new ObjectLayer({ state: () => null, requestRender: () => {} });
    layer.addObjects([tree('tree-apple'), tree('tree-fir')]);
    await settled();
    expect(loads.map((l) => l.src), 'both icons wait on one decode of their atlas').toEqual(['data:image/webp;base64,c2hlZXQ=']);
    const apple = objectSprite(layer, 'tree-apple');
    expect(apple.visible, 'nothing shows before the atlas decodes').toBe(false);

    loads[0]!.land();
    await settled();
    expect(apple.texture.baseTexture.valid).toBe(true);
    expect([apple.texture.width, apple.texture.height]).toEqual([100, 160]);
    const source = (apple.texture.baseTexture.resource as unknown as { source: unknown }).source;
    expect(source, 'its own canvas, not the atlas').toBeInstanceOf(HTMLCanvasElement);
    expect(apple.visible).toBe(true);
    expect([objectSprite(layer, 'tree-fir').texture.width, objectSprite(layer, 'tree-fir').texture.height]).toEqual([120, 120]);
  });

  it('downscales the cut, never the atlas, for a smaller level of detail', async () => {
    const loads = stubImages();
    const art = iconArt('tree-baobab')!;
    getIconTexture(art, 64);
    await settled();
    loads[0]!.land();
    await settled();
    const small = getIconTexture(art, 64);
    expect(small.baseTexture.valid).toBe(true);
    expect([small.width, small.height]).toEqual([40, 64]);
    expect(loads, 'no second decode of the atlas').toHaveLength(1);
  });
});
