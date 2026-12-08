// @vitest-environment jsdom
/**
 * A cold visit downloads each font file once: the boot's own download, which moves the loading bar,
 * is the file the face is made from, so no engine fetches it a second time to register the face.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../editor/session/boot-asset-list', () => ({ splashAssetUrls: () => [] }));
vi.mock('../../../editor/session/boot-icons', () => ({ bootIconUrls: () => [] }));

const sources: unknown[] = [];

class StubFontFace {
  status = 'unloaded';
  constructor(readonly family: string, source: unknown) { sources.push(source); }
  load(): Promise<this> { this.status = 'loaded'; return Promise.resolve(this); }
}

afterEach(() => {
  vi.unstubAllGlobals();
  sources.length = 0;
});

describe('boot font download', () => {
  it('makes each first-screen face from the one download the bar counted', async () => {
    const requests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requests.push(url);
      return url.endsWith('.json') ? new Response('{}') : new Response(new Uint8Array(64));
    }));
    vi.stubGlobal('FontFace', StubFontFace);
    Object.defineProperty(document, 'fonts', { configurable: true, value: { add: () => undefined } });
    const { FONT_FILES } = await import('../../../assets/fonts/faces');
    const { INTERFACE_FACE } = await import('../../../assets/fonts/family');
    const { warmBootAssets } = await import('../../../editor/session/boot-assets');
    const done = Promise.resolve();
    await warmBootAssets(() => ({
      items: () => [], settledItems: () => [], planned: done, settled: done,
      subscribe: () => () => undefined, rush: () => () => undefined,
    }), () => undefined);

    const firstScreen = FONT_FILES.filter(({ family }) => family === INTERFACE_FACE);
    expect(firstScreen.length).toBeGreaterThan(0);
    for (const face of firstScreen) expect(requests.filter((url) => url === face.url)).toHaveLength(1);
    const binary = sources.filter((source) => source instanceof ArrayBuffer || ArrayBuffer.isView(source));
    expect(binary).toHaveLength(firstScreen.length);
  });
});
