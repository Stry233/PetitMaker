/** The check of an order's pictures before they are sent: what blocks one, and what lets one through. */
import { afterEach, describe, expect, it, vi } from 'vitest';

const check = vi.hoisted(() => ({ verdict: { status: 'clear' } as { status: string; kind?: string }, fail: false, read: [] as unknown[][] }));
// The check reads decoded pictures in a worker; here the decoding is a stand-in and the verdict a lookup.
vi.mock('../../../platform/async/load-image', () => ({ loadImage: async (url: string) => ({ url }) }));
vi.mock('../../../editor/review/map-capture', () => ({ reviewRaster: (source: { url: string }) => ({ width: 1, height: 1, pixels: source.url }) }));
vi.mock('../../../editor/review/edition-review', () => ({
  liveMapCheck: {
    pictures: async (rasters: unknown[]) => {
      check.read.push(rasters);
      if (check.fail) throw new Error('the worker could not start');
      return check.verdict;
    },
  },
}));

import { screenPictures } from '../../../agent/exec/content-check';
import { translateFor } from '../../../i18n/context';

const PICTURE = 'data:image/jpeg;base64,AAAA';
const asked = (): Promise<string | null> => screenPictures([PICTURE], 'zh', new AbortController().signal);

afterEach(() => { check.verdict = { status: 'clear' }; check.fail = false; check.read = []; });

describe('the check of a picture given with an order', () => {
  it('[ASST-130] refuses, in the interface\'s language, a picture the check blocks for what it shows or what is written in it', async () => {
    for (const kind of ['image', 'text']) {
      check.verdict = { status: 'blocked', kind };
      expect(await asked()).toBe(translateFor('zh', 'agent.refusal.picture'));
    }
    expect(check.read[0]).toEqual([{ width: 1, height: 1, pixels: PICTURE }]);
  });

  it('[ASST-130] reads several pictures together and refuses them in the words for several', async () => {
    check.verdict = { status: 'blocked', kind: 'image' };
    const said = await screenPictures([PICTURE, `${PICTURE}B`], 'zh', new AbortController().signal);
    expect(said).toBe(translateFor('zh', 'agent.refusal.pictures'));
    expect(said).not.toBe(translateFor('zh', 'agent.refusal.picture'));
    expect(check.read).toEqual([[{ width: 1, height: 1, pixels: PICTURE }, { width: 1, height: 1, pixels: `${PICTURE}B` }]]);
  });

  it('[ASST-130] lets through a picture the check clears, cannot finish on or cannot run for', async () => {
    expect(await asked()).toBeNull();
    check.verdict = { status: 'unavailable' };
    expect(await asked()).toBeNull();
    check.fail = true;
    expect(await asked()).toBeNull();
    expect(check.read).toHaveLength(3);
  });
});
