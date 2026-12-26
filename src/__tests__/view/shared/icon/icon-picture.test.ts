// @vitest-environment jsdom
/**
 * A packed icon whose atlas failed to load draws once that atlas loads after all: when the icon is
 * asked for again, or when another icon of the same atlas is.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IconArt } from '../../../../assets/icon-urls';
import { retryHeldImages } from '../../../../platform/async/art-retry';
import { iconCut, loadIconPicture, onLateCuts } from '../../../../view/shared/icon/icon-picture';
import { stubCanvasContext } from '../../../_support/canvas-context';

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
/** Two packed icons in an atlas no earlier test has loaded. */
function packedPair(): [IconArt, IconArt] {
  atlases += 1;
  const url = `/catalog-atlas-${atlases}.png`;
  return [
    { url, frame: { x: 0, y: 0, w: 64, h: 48, sheetW: 256, sheetH: 256 } },
    { url, frame: { x: 64, y: 0, w: 32, h: 32, sheetW: 256, sheetH: 256 } },
  ];
}

/** The clock the failed loads are timed on, in milliseconds. */
let now = 0;
/** Lets pass the wait before a failed atlas is loaded again. */
function wait(): void { now += 60_000; }

/** The newest load, once the decode queue has started it. */
async function nextLoad(): Promise<FakeImage> {
  await vi.waitFor(() => { expect(loads.length).toBeGreaterThan(0); });
  return loads.pop()!;
}

describe('a packed icon whose atlas failed to load', () => {
  let told: IconArt[] = [];
  let unsubscribe = (): void => {};
  beforeEach(() => {
    loads = [];
    told = [];
    vi.stubGlobal('Image', FakeImage);
    stubCanvasContext({ drawImage: () => {}, getImageData: () => ({}), putImageData: () => {} });
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    unsubscribe = onLateCuts((arts) => { told.push(...arts); });
  });
  afterEach(() => { unsubscribe(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('draws when another icon of the same atlas loads it', async () => {
    const [first, second] = packedPair();
    const failed = loadIconPicture(first);
    (await nextLoad()).onerror?.();
    expect(await failed).toBeNull();
    expect(iconCut(first)).toBeUndefined();

    wait();
    const other = loadIconPicture(second);
    (await nextLoad()).onload?.();
    expect(await other).toBe(iconCut(second));
    const cut = iconCut(first);
    expect(cut && [cut.width, cut.height]).toEqual([64, 48]);
    expect(told).toEqual([first]);
    expect(await loadIconPicture(first)).toBe(cut);
  });

  it('loads its atlas again when asked again after a wait, onto the canvas it was first given', async () => {
    const [first] = packedPair();
    const failed = loadIconPicture(first);
    (await nextLoad()).onerror?.();
    expect(await failed).toBeNull();
    expect(await loadIconPicture(first)).toBeNull();
    expect(loads).toHaveLength(0);

    wait();
    const again = loadIconPicture(first);
    const retry = await nextLoad();
    expect(retry.url).toBe(first.url);
    retry.onload?.();
    const cut = await again;
    expect(cut).toBe(iconCut(first));
    expect(cut && [cut.width, cut.height]).toEqual([64, 48]);
    expect(told).toEqual([first]);
  });

  it('loads again in place when the art recovery retries, however often it was asked meanwhile', async () => {
    const [first] = packedPair();
    const asked = loadIconPicture(first);
    (await nextLoad()).onerror?.();
    expect(await asked).toBeNull();
    wait();
    const again = loadIconPicture(first);
    (await nextLoad()).onerror?.();
    expect(await again).toBeNull();

    retryHeldImages();
    const retried = loads.filter((load) => load.url === first.url);
    expect(retried).toHaveLength(1);
    retried[0]!.onload?.();
    expect(iconCut(first)?.width).toBe(64);
    expect(told).toEqual([first]);
  });

  it('is held for the retry when its atlas does not arrive as a bitmap either', async () => {
    const bitmaps = vi.fn(() => Promise.reject(new Error('unreachable')));
    vi.stubGlobal('createImageBitmap', bitmaps);
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    const [first] = packedPair();
    const failed = loadIconPicture(first);
    (await nextLoad()).onerror?.();
    expect(await failed).toBeNull();
    expect(bitmaps).not.toHaveBeenCalled();

    retryHeldImages();
    const retried = loads.filter((load) => load.url === first.url);
    expect(retried).toHaveLength(1);
    retried[0]!.onload?.();
    expect(iconCut(first)?.width).toBe(64);
    expect(told).toEqual([first]);
  });

  it('is told once when the failed picture itself loads later, as a recovery makes it', async () => {
    const [first] = packedPair();
    const failed = loadIconPicture(first);
    const image = await nextLoad();
    image.onerror?.();
    expect(await failed).toBeNull();

    image.onload?.();
    expect(iconCut(first)?.width).toBe(64);
    expect(told).toEqual([first]);
  });
});

describe('a packed icon whose atlas file arrives', () => {
  beforeEach(() => {
    loads = [];
    vi.stubGlobal('Image', FakeImage);
    stubCanvasContext({ drawImage: () => {}, getImageData: () => ({}), putImageData: () => {} });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('is cut from a bitmap that is closed once every icon asked for is cut, and loads no picture', async () => {
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', () => Promise.resolve({ width: 256, height: 256, close }));
    const fetched: string[] = [];
    vi.stubGlobal('fetch', (url: string) => { fetched.push(url); return Promise.resolve({ ok: true, blob: () => Promise.resolve(new Blob()) }); });
    const [first, second] = packedPair();
    const cuts = await Promise.all([loadIconPicture(first), loadIconPicture(second)]);
    expect(cuts.map((cut) => cut && [cut.width, cut.height])).toEqual([[64, 48], [32, 32]]);
    expect(fetched).toEqual([first.url]);
    expect(close).toHaveBeenCalledTimes(1);
    expect(loads).toHaveLength(0);
  });

  it('is still cut, and a later atlas after it, where an atlas cannot be read in memory', async () => {
    stubCanvasContext({ drawImage: () => {}, getImageData: () => { throw new Error('No canvas memory'); }, putImageData: () => {} });
    vi.stubGlobal('createImageBitmap', () => Promise.resolve({ width: 256, height: 256, close: () => {} }));
    vi.stubGlobal('fetch', () => Promise.resolve({ ok: true, blob: () => Promise.resolve(new Blob()) }));
    const [first] = packedPair();
    const [later] = packedPair();
    const cuts = await Promise.all([loadIconPicture(first), loadIconPicture(later)]);
    expect(cuts.map((cut) => cut && [cut.width, cut.height])).toEqual([[64, 48], [64, 48]]);
  });

  it('loads as a picture when the reply is an error page', async () => {
    const bitmaps = vi.fn();
    vi.stubGlobal('createImageBitmap', bitmaps);
    vi.stubGlobal('fetch', () => Promise.resolve({ ok: false, blob: () => Promise.resolve(new Blob()) }));
    const [first] = packedPair();
    const asked = loadIconPicture(first);
    (await nextLoad()).onload?.();
    const cut = await asked;
    expect(cut && [cut.width, cut.height]).toEqual([64, 48]);
    expect(bitmaps).not.toHaveBeenCalled();
  });
});
