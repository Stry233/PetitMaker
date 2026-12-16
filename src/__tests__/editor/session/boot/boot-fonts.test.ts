// @vitest-environment jsdom
/**
 * A cold visit downloads only the font files its language's interface shows, each once: the boot's
 * own download, which moves the loading bar, is the file the face is made from, so no engine fetches
 * it a second time to register the face, and the files of characters the interface never shows wait
 * for text that shows them.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../editor/session/boot/boot-asset-list', () => ({ splashAssetUrls: () => [] }));
vi.mock('../../../../editor/session/boot/boot-icons', () => ({ bootIconUrls: () => [] }));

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
  async function coldBoot(locale: 'en' | 'zh'): Promise<{ requests: string[]; fonts: readonly { url: string; unicodeRange?: string }[] }> {
    const requests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requests.push(url);
      return url.endsWith('.json') ? new Response('{}') : new Response(new Uint8Array(64));
    }));
    vi.stubGlobal('FontFace', StubFontFace);
    Object.defineProperty(document, 'fonts', { configurable: true, value: { add: () => undefined } });
    const { useEditorStore } = await import('../../../../state/store');
    useEditorStore.setState({ locale });
    const { FONT_FILES } = await import('../../../../assets/fonts/faces');
    const { INTERFACE_FACE } = await import('../../../../assets/fonts/family');
    const { warmBootAssets } = await import('../../../../editor/session/boot/boot-assets');
    const done = Promise.resolve();
    await warmBootAssets(() => ({
      items: () => [], settledItems: () => [], planned: done, settled: done,
      subscribe: () => () => undefined, rush: () => () => undefined,
    }), () => undefined);
    return { requests, fonts: FONT_FILES.filter(({ family }) => family === INTERFACE_FACE) };
  }

  /** Whether `range` (a `unicode-range` list) holds `char`. */
  function holds(range: string | undefined, char: string): boolean {
    const point = char.codePointAt(0)!;
    return (range ?? 'U+0-10FFFF').split(',').some((part) => {
      const [first, last] = part.trim().slice(2).split('-').map((hex) => parseInt(hex, 16));
      return point >= first! && point <= (last ?? first!);
    });
  }

  it('makes each first-screen face from the one download the bar counted, and leaves the other files alone', async () => {
    vi.resetModules();
    const { requests, fonts } = await coldBoot('zh');
    const fetched = fonts.filter((face) => requests.includes(face.url));
    for (const face of fetched) expect(requests.filter((url) => url === face.url)).toHaveLength(1);
    const binary = sources.filter((source) => source instanceof ArrayBuffer || ArrayBuffer.isView(source));
    expect(binary).toHaveLength(fetched.length);
    // 蓝 and 图 are interface text; 龘 is in no interface, so its file is never fetched by the boot.
    for (const char of ['A', '蓝', '图']) expect(fetched.filter((face) => holds(face.unicodeRange, char))).toHaveLength(1);
    expect(fonts.filter((face) => holds(face.unicodeRange, '龘'))).toHaveLength(1);
    expect(fetched.filter((face) => holds(face.unicodeRange, '龘'))).toHaveLength(0);
    expect(fetched.length).toBeLessThan(fonts.length / 4);
  });

  it('downloads no Chinese file for an English interface', async () => {
    vi.resetModules();
    const { requests, fonts } = await coldBoot('en');
    const fetched = fonts.filter((face) => requests.includes(face.url));
    expect(fetched).toHaveLength(1);
    expect(holds(fetched[0]!.unicodeRange, 'A')).toBe(true);
  });
});
