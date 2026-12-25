// @vitest-environment jsdom
/** The share picture's map is captured once the pictures the live map draws from have arrived: a
 *  capture taken before then shows the map without the items whose pictures are still on their way. */
import { describe, expect, it, vi } from 'vitest';
import { ShareTooLargeError } from '../../../../io/share';
import { captureMapBase } from '../../../../io/export/run/composition-assets';
import { runImageExport } from '../../../../io/export/run/run-image-export';
import { openingExportOptions } from '../../../../editor/export/picture/image-export';
import { world } from '../../../spec/_world';

/** A capture host whose pictures arrive when `arrive` is called, and what it was asked, in order. */
function lateHost() {
  const asked: string[] = [];
  let arrive = (): void => {};
  const ready = new Promise<void>((resolve) => { arrive = () => { asked.push('arrived'); resolve(); }; });
  const host = {
    capture2dReady: () => ready,
    capture2dImage: () => { asked.push('captured'); return null; },
    capture2d: () => { asked.push('captured'); return null; },
    capture2dTextureCap: () => 4096,
    capture3dStills: async () => [],
  };
  return { host, asked, arrive: () => arrive() };
}

/** Lets every promise already settled run its continuations. */
const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('the share picture waits for the map\'s pictures', () => {
  it('[FILE-47] captures the map band only after the pictures it draws from have arrived', async () => {
    const { host, asked, arrive } = lateHost();
    const base = captureMapBase(host, { px: 720, grid: true, stylized: null });
    await turn();
    expect(asked, 'nothing is captured while pictures are on their way').toEqual([]);
    arrive();
    await base;
    expect(asked).toEqual(['arrived', 'captured']);
  });

  it('[FILE-47] an export pressed before the pictures arrive waits for them too', async () => {
    const { host, asked, arrive } = lateHost();
    const state = world().state;
    const run = runImageExport(host, {
      state, summary: null as never, options: { ...openingExportOptions(), preset: 'plain', resolution: 'standard', card3d: false },
      stylized: null, shots: [], footerTokens: {}, brand: { lockup: null, url: '', label: '', powerText: '' }, translate: (key: string) => key,
      shareCode: async () => null, limits: { maxSide: 8192, maxArea: 8192 * 8192 } as never,
    }, new AbortController().signal, () => {});
    await turn();
    expect(asked).toEqual([]);
    arrive();
    expect(await run).toEqual({ status: 'no-capture' });
    expect(asked).toEqual(['arrived', 'captured']);
  });
});

describe('a share picture without its code', () => {
  it('[FILE-24] is refused when its code cannot be built, never exported without it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const host = {
      capture2dReady: async () => {}, capture2dImage: () => null, capture2d: () => null,
      capture2dTextureCap: () => 4096, capture3dStills: async () => [],
    };
    const picture = document.createElement('canvas');
    picture.width = 800; picture.height = 600;
    const result = await runImageExport(host, {
      state: world().state, summary: null as never,
      options: { ...openingExportOptions(), preset: 'share', resolution: 'standard', card3d: false, grid: false, annotations: false },
      stylized: () => picture, shots: [], footerTokens: {}, brand: { lockup: null, url: '', label: '', powerText: '' }, translate: (key: string) => key,
      shareCode: async () => { throw new ShareTooLargeError('Map payload exceeds the densest PetitGlyph profile.'); },
      limits: { maxDim: 8192, maxArea: 8192 * 8192 },
    }, new AbortController().signal, () => {});
    expect(result).toMatchObject({ status: 'code-failed' });
  });
});
