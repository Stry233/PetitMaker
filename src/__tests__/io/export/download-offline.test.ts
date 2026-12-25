// @vitest-environment jsdom
/** The offline edition hands out no files of its own, yet a host of it saves a picture as a download
 *  where it has no album (the Bilibili Toy opened in a browser): that download still starts. */
import { afterEach, expect, it, vi } from 'vitest';

vi.hoisted(() => { Object.assign(globalThis, { __PETIT_LITE__: true, __PETIT_LITE_HOST__: 'bilibili' }); });

import { downloadBlob, downloadsReach } from '../../../io/export/download';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('[UI-72] starts the picture\'s download in the offline edition, which offers no file downloads', () => {
  vi.useFakeTimers();
  URL.createObjectURL = vi.fn(() => 'blob:picture');
  URL.revokeObjectURL = vi.fn();
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  expect(downloadsReach()).toBe(false);
  downloadBlob(new Blob(['png']), 'petitmaker-1.png');
  expect(click).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(60_000);
});
