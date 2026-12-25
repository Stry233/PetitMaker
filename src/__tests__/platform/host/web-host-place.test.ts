// @vitest-environment jsdom
/** A host serves one package to its website and to its own clients, which let a page do different
 *  things; the page tells the place by its marks and takes the traits measured there. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { __setPlaceTraits, placeTraits } from '../../../platform/host/web-host-place';

const DESKTOP_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 26_7_3) AppleWebKit/537.36 (KHTML, like Gecko) TapPC/2026.12.8-rel.6 EpicGamesLauncher/20.1.3 Chrome/108.0.5359.215 Safari/537.36';
const SYSTEM_VIEW_AGENT = 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/113.0.5672.136 Mobile Safari/537.36';
const PHONE_AGENT = 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/121.0.6167.71 MQQBrowser/6.2 TBS/048919 Mobile Safari/537.36';

/** Stages the package of `host` in a page with `agent`, in a frame of another page or at the top
 *  level, with `globals` standing on it as a client's own objects would. */
function stage(host: string, agent: string, { framed = false, globals = [] as string[] } = {}): void {
  vi.stubGlobal('__PETIT_WEB_HOST__', host);
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent);
  vi.stubGlobal('top', framed ? {} : window.self);
  for (const name of globals) vi.stubGlobal(name, {});
  __setPlaceTraits(null);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  __setPlaceTraits(null);
});

describe('where a web host\'s package runs', () => {
  it('[UI-122] takes a browser\'s traits on the host\'s website: a frame, and a user agent that names no client', () => {
    stage('taptap', navigator.userAgent, { framed: true });
    expect(placeTraits()).toEqual({ downloads: 'arrives', pictureCopy: true, textCopy: true });
  });

  it('[UI-122] knows the desktop client by its user agent: no download reaches the player, text and pictures copy', () => {
    stage('taptap', DESKTOP_AGENT, { framed: true });
    expect(placeTraits()).toEqual({ downloads: 'never', pictureCopy: true, textCopy: true });
  });

  it('[UI-122] cannot tell what becomes of a download anywhere else: the Android app in either kernel, a direct visit to the tool\'s address', () => {
    for (const agent of [PHONE_AGENT, SYSTEM_VIEW_AGENT, navigator.userAgent]) {
      stage('taptap', agent);
      expect(placeTraits()).toEqual({ downloads: 'untold', pictureCopy: false, textCopy: true });
    }
  });

  it('[UI-122] asks for no object a client puts on the page: with them or without, the reading is the same', () => {
    stage('taptap', PHONE_AGENT, { globals: ['urlResource', 'TapTapAPI'] });
    expect(placeTraits().downloads).toBe('untold');
    stage('taptap', navigator.userAgent, { framed: true, globals: ['urlResource', 'TapTapAPI'] });
    expect(placeTraits().downloads).toBe('arrives');
  });

  it('[UI-122] reads no place of a host on the app\'s own site, whatever the page carries', () => {
    stage('', DESKTOP_AGENT, { globals: ['TapTapAPI', 'urlResource'] });
    expect(placeTraits().downloads).toBe('arrives');
    stage('', DESKTOP_AGENT, { framed: true });
    expect(placeTraits().downloads).toBe('arrives');
  });
});
