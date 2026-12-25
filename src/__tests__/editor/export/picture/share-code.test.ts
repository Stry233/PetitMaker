/** The share picture's code band as a preview asks for it: when a band is built at all, the wait for
 *  changes to settle, and what a failed build says. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { spec } from '../../../_support/spec';
import { createGridState } from '../../../../core/model/planet/template';
import { getMapTemplate } from '../../../../config/maps';
import type { GridState } from '../../../../core/model/types';
import { codeStopsExport, createShareCodeBand, type ShareCodeRequest } from '../../../../editor/export/picture/share-code';
import { ShareTooLargeError } from '../../../../io/share';
import { recordTextVerdict } from '../../../../state/text-check/text-verdicts';

vi.mock('../../../../io/share', async (orig) => ({ ...(await orig<typeof import('../../../../io/share')>()), buildShareCode: vi.fn(async () => null) }));
import { buildShareCode } from '../../../../io/share';

/** A map with `n` dirt roads stacked on one cell. */
function stacked(n: number): GridState {
  const s = createGridState(getMapTemplate('hexia'));
  for (let i = 0; i < n; i++) {
    s.objects.set(`r${i}`, { id: `r${i}`, catalogId: 'path-overgrown-dirt', position: { x: 29, y: 108 }, rotation: 0, elevation: 0 });
  }
  return s;
}

const ask = (over: Partial<ShareCodeRequest> = {}): ShareCodeRequest => ({
  state: stacked(1), summary: () => null, importable: true, resolution: 'standard', createdAt: '2026-11-07T00:00:00.000Z', ...over,
});

beforeEach(() => { vi.useFakeTimers(); vi.mocked(buildShareCode).mockClear(); });
afterEach(() => { vi.useRealTimers(); });

describe('the share code band', () => {
  spec('FILE-24', 'an image size too small for a code, or a picture that carries none, builds no band and waits for none', () => {
    const band = createShareCodeBand();
    for (const request of [ask({ resolution: 'compact' }), ask({ importable: false }), null]) {
      band.request(request);
      expect(band.snapshot()).toEqual({ asset: null, pending: false, issue: null });
    }
    vi.runAllTimers();
    expect(buildShareCode).not.toHaveBeenCalled();
  });

  spec('FILE-24', 'a failed build says why, naming stacked objects where they stopped it, a map too large for any code, and the annotations where only they do not fit', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(buildShareCode).mockRejectedValueOnce(new Error('overlap')).mockRejectedValueOnce(new Error('other'))
      .mockRejectedValueOnce(new ShareTooLargeError('Map payload exceeds the densest PetitGlyph profile.'))
      .mockRejectedValueOnce(new ShareTooLargeError('Annotations exceed the densest PetitGlyph profile.', true));
    const band = createShareCodeBand();
    band.request(ask({ state: stacked(10) }));
    await vi.runAllTimersAsync();
    expect(band.snapshot().issue).toBe('export.code_overlap');
    band.request(ask());
    await vi.runAllTimersAsync();
    expect(band.snapshot().issue).toBe('export.code_failed');
    band.request(ask({ notesKey: 'again' }));
    await vi.runAllTimersAsync();
    expect(band.snapshot().issue).toBe('export.code_too_large');
    band.request(ask({ notesKey: 'once more' }));
    await vi.runAllTimersAsync();
    expect(band.snapshot().issue).toBe('export.code_annotations_too_large');
  });

  spec('FILE-24', 'a band that could not be built stops the share picture\'s export, and a notice about a built band does not', async () => {
    for (const issue of ['export.code_too_large', 'export.code_annotations_too_large', 'export.code_overlap', 'export.code_failed'] as const) expect(codeStopsExport(issue)).toBe(true);
    expect(codeStopsExport(null)).toBe(false);
    // A built band brings its notices on itself and no issue: the words left out, and nothing for a code of the ordinary class.
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ({ putImageData: () => {} }) }) });
    vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
    try {
      vi.mocked(buildShareCode).mockResolvedValueOnce({ rgba: new Uint8Array(16), width: 2, height: 2, survives: 'ordinary', notesOmitted: true } as unknown as Awaited<ReturnType<typeof buildShareCode>>);
      const band = createShareCodeBand();
      band.request(ask({ notesKey: 'built' }));
      await vi.runAllTimersAsync();
      expect(band.snapshot().issue).toBeNull();
      expect(band.snapshot().asset?.notices).toEqual(['export.notes_omitted']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('plans the band for the page it is asked for, and builds again when the page\'s height moved', async () => {
    const band = createShareCodeBand();
    const createdAt = '2026-11-09T00:00:00.000Z';
    const pages = (): unknown[] => vi.mocked(buildShareCode).mock.calls
      .filter(([, , meta]) => (meta as { createdAt: string }).createdAt === createdAt).map((call) => call[4]);
    const request = ask({ createdAt, page: { width: 1600, rest: 1404 } });
    band.request(request);
    await vi.runAllTimersAsync();
    band.request({ ...request, page: { width: 1600, rest: 1404 } });
    await vi.runAllTimersAsync();
    band.request({ ...request, page: { width: 1600, rest: 1560 } });
    await vi.runAllTimersAsync();
    expect(pages()).toEqual([{ width: 1600, rest: 1404 }, { width: 1600, rest: 1560 }]);
  });

  it('builds again only when what the band carries moved: its words, or a tag\'s verdict landing', async () => {
    const band = createShareCodeBand();
    // Bands other tests left asked for hear the verdicts too; this one's builds carry its own timestamp.
    const createdAt = '2026-11-08T00:00:00.000Z';
    const builds = (): number => vi.mocked(buildShareCode).mock.calls.filter(([, , meta]) => (meta as { createdAt: string }).createdAt === createdAt).length;
    const request = ask({ createdAt, notesKey: 'one' });
    band.request(request);
    await vi.runAllTimersAsync();
    band.request({ ...request });
    await vi.runAllTimersAsync();
    expect(builds()).toBe(1);

    band.request({ ...request, notesKey: 'two' });
    await vi.runAllTimersAsync();
    expect(builds()).toBe(2);

    recordTextVerdict('a tag the map carries', true);
    await vi.runAllTimersAsync();
    expect(builds()).toBe(3);

    band.release();
    recordTextVerdict('another tag', true);
    await vi.runAllTimersAsync();
    expect(builds()).toBe(3);
  });

});
