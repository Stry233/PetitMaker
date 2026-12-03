/**
 * How the page can be installed where the browser makes no install offer: on iPhone and iPad only a
 * real browser has the Share menu's Add to Home Screen, which an app's built-in browser lacks.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installWay } from '../../../platform/device/app-install';

/** The answer under a browser reporting `userAgent` on a screen taking `maxTouchPoints`. */
function wayUnder(userAgent: string, maxTouchPoints: number): ReturnType<typeof installWay> {
  vi.stubGlobal('navigator', { userAgent, maxTouchPoints });
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
  return installWay();
}

afterEach(() => { vi.unstubAllGlobals(); });

const IPAD_SAFARI_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const IPAD_APP_BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const IPHONE_GOOGLE_APP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/290.0.584633228 Mobile/15E148 Safari/604.1';

describe('installing without the browser\'s offer', () => {
  it('shows the Share menu\'s steps in Safari on iPhone and on an iPad asking for desktop sites', () => {
    expect(wayUnder(IPHONE_SAFARI, 5)).toBe('steps');
    expect(wayUnder(IPAD_SAFARI_DESKTOP, 5)).toBe('steps');
  });

  it('offers nothing in an iPad app\'s built-in browser asking for desktop sites', () => {
    expect(wayUnder(IPAD_APP_BROWSER, 5)).toBeNull();
  });

  it('offers nothing in the Google app on iPhone, which has no Add to Home Screen', () => {
    expect(wayUnder(IPHONE_GOOGLE_APP, 5)).toBeNull();
  });

  it('offers nothing on a computer that made no offer', () => {
    expect(wayUnder(IPAD_SAFARI_DESKTOP, 0)).toBeNull();
  });
});
