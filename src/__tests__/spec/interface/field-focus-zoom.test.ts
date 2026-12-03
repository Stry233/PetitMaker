// @vitest-environment jsdom
/**
 * iOS WebKit zooms the page in when a field set under 16 css px takes focus, and leaves it zoomed. The
 * viewport the page settles at boot holds that off there, and leaves the pinch of every other browser,
 * which would obey the same hold, alone.
 */
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { settleViewport } from '../../../platform/device/viewport-meta';

const AUTHORED = 'width=device-width, initial-scale=1.0';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1';
const IPAD_AS_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36';

let meta: HTMLMetaElement;
beforeEach(() => {
  meta = document.head.appendChild(Object.assign(document.createElement('meta'), { name: 'viewport', content: AUTHORED }));
});
afterEach(() => meta.remove());

/** The viewport's scale limit after the boot settled it for a browser. */
function maximumScale(userAgent: string, maxTouchPoints: number): string | undefined {
  settleViewport(document, { browser: { userAgent, maxTouchPoints }, installed: false });
  return /maximum-scale=([\d.]+)/.exec(meta.content)?.[1];
}

describe('a field taking focus', () => {
  spec('UI-13', 'on an iPhone a field taking focus leaves the page unzoomed', () => {
    expect(maximumScale(IPHONE, 5)).toBe('1');
  });

  spec('UI-13', 'on an iPad asking for desktop sites a field taking focus leaves the page unzoomed', () => {
    expect(maximumScale(IPAD_AS_MAC, 5)).toBe('1');
  });

  spec('UI-13', 'on Android and on a Mac the viewport leaves the reader free to pinch the page', () => {
    expect(maximumScale(ANDROID, 5)).toBeUndefined();
    expect(maximumScale(IPAD_AS_MAC, 0)).toBeUndefined();
    expect(meta.content).toBe(AUTHORED);
  });
});
