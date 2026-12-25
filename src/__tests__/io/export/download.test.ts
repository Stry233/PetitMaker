// @vitest-environment jsdom
/** A download's link outlives the click: a browser that asks before saving, or a download manager
 *  that takes the file over, reads it well after the page handed it out. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadBlob, downloadJSON, downloadsReach, downloadsUntold } from '../../../io/export/download';
import { __setPlaceTraits } from '../../../platform/host/web-host-place';

describe('downloadBlob', () => {
  const created: string[] = [];
  const revoked: string[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    created.length = 0;
    revoked.length = 0;
    URL.createObjectURL = vi.fn(() => { created.push(`blob:file-${created.length}`); return created.at(-1)!; });
    URL.revokeObjectURL = vi.fn((url: string) => { revoked.push(url); });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    __setPlaceTraits(null);
  });

  it('[FILE-57] starts no download where one never reaches the player, and says none reaches them', () => {
    __setPlaceTraits({ downloads: 'never', pictureCopy: true, textCopy: true });
    expect(downloadsReach()).toBe(false);
    downloadBlob(new Blob(['png']), 'petitmaker-map.png');
    downloadJSON('{}', 'petitmaker-map.json');
    expect(created).toEqual([]);
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });

  it('[FILE-57] starts a download where one reaches the player', () => {
    expect(downloadsReach()).toBe(true);
    expect(downloadsUntold()).toBe(false);
    downloadBlob(new Blob(['png']), 'petitmaker-map.png');
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
  });

  it('[FILE-57] starts a download where the page cannot tell that one arrives, and says it cannot tell', () => {
    __setPlaceTraits({ downloads: 'untold', pictureCopy: false, textCopy: true });
    expect(downloadsReach()).toBe(true);
    expect(downloadsUntold()).toBe(true);
    downloadBlob(new Blob(['png']), 'petitmaker-map.png');
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
  });

  it('[FILE-31] keeps the file readable for half a minute after the click, then lets it go, one link per download', () => {
    downloadBlob(new Blob(['png']), 'petitmaker-map.png');
    expect(created).toHaveLength(1);
    vi.advanceTimersByTime(30_000);
    expect(revoked).toEqual([]);
    expect(document.querySelectorAll('a[download]')).toHaveLength(0);
    vi.advanceTimersByTime(60_000);
    expect(revoked).toEqual(created);
  });
});
