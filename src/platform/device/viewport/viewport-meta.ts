/**
 * The viewport the page settles at boot, before the first render.
 *
 * iOS WebKit zooms the page in when a field set under 16 css px takes focus and leaves it zoomed;
 * `maximum-scale=1` holds that off, and since iOS 10 no longer holds off the reader's own pinch.
 * Android's browsers would refuse the pinch too, so the limit is written on iOS alone.
 *
 * An installed app covers the whole screen (`viewport-fit=cover`), under its status bar, notch and home
 * indicator, and fits the page inside the safe areas, so only the map reaches past them. A browser tab
 * keeps the default: its own toolbars stand where those insets would be.
 */
import { browserEnv, isAppleTouchOs, type BrowserEnv } from '../browser-env';
import { isInstalledApp } from '../fullscreen';
import { fitToSafeArea } from './safe-area';

interface ViewportEnv {
  /** The browser, null where there is no navigator. */
  browser: BrowserEnv | null;
  /** Whether the page runs as an installed app (`fullscreen.ts:isInstalledApp`). */
  installed: boolean;
}

const liveEnv = (): ViewportEnv => ({ browser: browserEnv(), installed: isInstalledApp() });

export function settleViewport(doc: Document, env: ViewportEnv = liveEnv()): void {
  const meta = doc.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) return;
  const appleTouch = env.browser !== null && isAppleTouchOs(env.browser);
  const extra = [appleTouch && 'maximum-scale=1', env.installed && 'viewport-fit=cover'].filter(Boolean);
  if (extra.length) meta.content = [meta.content, ...extra].join(', ');
  if (env.installed) fitToSafeArea();
}
