// @vitest-environment jsdom
import '../../../_support/pixi-env';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as PIXI from 'pixi.js-legacy';
import { getIconTexture } from '../../../../view/map2d/draw/icon-texture';
import { __resetHeldImages, imagesHeld, retryHeldImages } from '../../../../platform/async/art-retry';
import { __resetIconPictures } from '../../../../view/shared/icon/icon-picture';

/** The element a Pixi texture loads its picture through. */
const source = (texture: PIXI.Texture): HTMLImageElement => (texture.baseTexture.resource as unknown as { source: HTMLImageElement }).source;

/** Lands a picture on `image` as a browser does once its bytes decode. */
function land(image: HTMLImageElement, width: number, height: number): void {
  Object.defineProperty(image, 'complete', { configurable: true, value: true });
  Object.defineProperty(image, 'naturalWidth', { configurable: true, value: width });
  Object.defineProperty(image, 'naturalHeight', { configurable: true, value: height });
  image.dispatchEvent(new Event('load'));
}

afterEach(() => { __resetHeldImages(); __resetIconPictures(); vi.unstubAllGlobals(); });

describe('a map icon whose picture failed to load', () => {
  it('appears on the texture already handed out once a retry loads it', () => {
    const url = 'https://package.test/assets/retry-icon.webp';
    const texture = getIconTexture({ url }, 64);
    const image = source(texture);
    image.dispatchEvent(new Event('error'));
    expect(texture.baseTexture.valid).toBe(false);
    expect(imagesHeld()).toBe(true);

    const requested: string[] = [];
    const set = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!.set!;
    Object.defineProperty(image, 'src', { configurable: true, get: () => url, set: (value: string) => { requested.push(value); set.call(image, value); } });
    retryHeldImages();
    expect(requested).toEqual([url]);
    land(image, 64, 64);
    expect(texture.baseTexture.valid).toBe(true);
    expect(imagesHeld()).toBe(false);
  });

  it('waits for the next retry when the retried load fails again', () => {
    const texture = getIconTexture({ url: 'https://package.test/assets/retry-twice.webp' }, 64);
    const image = source(texture);
    image.dispatchEvent(new Event('error'));
    retryHeldImages();
    expect(imagesHeld()).toBe(false);
    image.dispatchEvent(new Event('error'));
    expect(imagesHeld()).toBe(true);
  });
});

describe('a map icon whose bytes are in the bundle', () => {
  it('is not held for a retry when its data URI fails, since it would fail the same way', () => {
    const texture = getIconTexture({ url: 'data:image/webp;base64,AAAA' }, 64);
    source(texture).dispatchEvent(new Event('error'));
    expect(texture.baseTexture.valid).toBe(false);
    expect(imagesHeld()).toBe(false);
  });

  it('never loads a packed icon\'s atlas again once its decode failed', async () => {
    const loads: Array<{ onerror?: () => void }> = [];
    vi.stubGlobal('Image', class { onload?: () => void; onerror?: () => void; set src(_url: string) { loads.push(this); } });
    const art = { url: 'data:image/webp;base64,AAAA', frame: { x: 4, y: 0, w: 40, h: 20, sheetW: 64, sheetH: 32 } };
    const texture = getIconTexture(art, 64);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(loads).toHaveLength(1);
    loads[0]!.onerror!();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(texture.baseTexture.valid).toBe(false);
    expect(imagesHeld()).toBe(false);
    retryHeldImages();
    expect(getIconTexture(art, 128)).toBe(texture);
    expect(loads, 'neither a retry nor another ask decodes the atlas again').toHaveLength(1);
  });
});
