// @vitest-environment jsdom
/**
 * An icon drawn smaller than its picture keeps no copy of that smaller picture on the page: it is
 * drawn again whenever the renderer uploads it, so it still shows after its texture was unloaded or
 * the graphics context was restored. A level no sprite draws any more gives its GPU copy back.
 */
import '../../../_support/pixi-env';
import * as PIXI from 'pixi.js-legacy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IconArt } from '../../../../assets/icon-urls';
import { loadIconPicture } from '../../../../view/shared/icon/icon-picture';
import { getIconTexture } from '../../../../view/map2d/draw/icon-texture';
import { IconLod } from '../../../../view/map2d/layers/icon-lod';

/** Every picture the page started loading, in order. */
let loads: FakeImage[] = [];

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  url = '';
  set src(url: string) { this.url = url; loads.push(this); }
  get src(): string { return this.url; }
}

let atlases = 0;
/** A packed icon 512 by 256 px whose atlas has loaded and whose cut is made. */
async function packedIcon(): Promise<IconArt> {
  atlases += 1;
  const art: IconArt = { url: `/icon-texture-atlas-${atlases}.png`, frame: { x: 0, y: 0, w: 512, h: 256, sheetW: 1024, sheetH: 1024 } };
  const cut = loadIconPicture(art);
  await vi.waitFor(() => { expect(loads.length).toBeGreaterThan(0); });
  loads.pop()!.onload?.();
  await cut;
  return art;
}

/** The sizes of the pictures a renderer was handed, each read at its upload, where `atUpload` runs too. */
function uploadsOf(tex: PIXI.Texture, times: number, atUpload: () => void = () => {}): Array<[number, number]> {
  const sizes: Array<[number, number]> = [];
  const gl = {
    TEXTURE_2D: 3553,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 37441,
    pixelStorei: () => {},
    texSubImage2D: () => {},
    texImage2D: (...args: unknown[]) => { const source = args[5] as HTMLCanvasElement; sizes.push([source.width, source.height]); atUpload(); },
  };
  const base = tex.baseTexture;
  for (let i = 0; i < times; i++) {
    const glTexture = { width: -1, height: -1, internalFormat: 6408, type: 5121 };
    const uploaded = base.resource!.upload({ gl } as unknown as PIXI.Renderer, base, glTexture as unknown as PIXI.GLTexture);
    expect(uploaded).toBe(true);
  }
  return sizes;
}

describe('an icon drawn smaller than its picture', () => {
  beforeEach(() => {
    loads = [];
    vi.stubGlobal('Image', FakeImage);
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('is drawn again for each later upload and keeps no picture of its level between them', async () => {
    const art = await packedIcon();
    const made = vi.spyOn(document, 'createElement');
    const canvases = (): HTMLCanvasElement[] => made.mock.results
      .map((result) => result.value as HTMLElement)
      .filter((el): el is HTMLCanvasElement => el instanceof HTMLCanvasElement);
    const tex = getIconTexture(art, 128);
    expect([tex.width, tex.height]).toEqual([128, 64]);

    // WebKit draws one canvas onto another late: a halving step emptied before the upload reads the level changes the picture.
    const handed: HTMLCanvasElement[] = [];
    const drawnThrough: number[][] = [];
    const sizes = uploadsOf(tex, 3, () => {
      handed.push(canvases().at(-1)!);
      drawnThrough.push(canvases().slice(-2).map((canvas) => canvas.width));
    });
    expect(sizes).toEqual([[128, 64], [128, 64], [128, 64]]);
    expect(drawnThrough).toEqual([[256, 128], [256, 128], [256, 128]]);
    expect(new Set(handed).size).toBe(3);
    expect(handed.map((canvas) => canvas.width + canvas.height)).toEqual([0, 0, 0]);
  });

  it('gives back the GPU copy of a level its sprites have left, and keeps one they return to', async () => {
    vi.useFakeTimers();
    const art = await packedIcon();
    const far = getIconTexture(art, 64);
    const near = getIconTexture(art, 128);
    const unloadedFar = vi.spyOn(far.baseTexture, 'dispose');
    const unloadedNear = vi.spyOn(near.baseTexture, 'dispose');
    const sprite = new PIXI.Sprite(far);
    const lod = new IconLod();
    lod.track('a', sprite, art, 64);
    lod.update(1, 1);
    expect(sprite.texture).toBe(far);

    lod.update(2, 1);
    expect(sprite.texture).toBe(near);
    lod.update(1, 1);
    lod.update(2, 1);
    vi.advanceTimersByTime(60_000);
    expect(unloadedFar).toHaveBeenCalledTimes(1);
    expect(unloadedNear).not.toHaveBeenCalled();

    lod.forget('a');
    vi.advanceTimersByTime(60_000);
    expect(unloadedNear).toHaveBeenCalledTimes(1);
  });
});
