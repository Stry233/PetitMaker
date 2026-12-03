// @vitest-environment jsdom
/**
 * Opened from the Home Screen, the editor covers the whole screen: the page lays itself out clear of
 * the status bar, notch and home indicator, and tells the surfaces drawn to the screen's edges, the map
 * first, how far past it they reach. In a browser tab, whose toolbars stand where those insets would,
 * the page keeps the viewport it was given. jsdom computes no `env()`, so the screen's insets are posed
 * where the page reads them, on the computed padding of its own probe.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1';
/** An iPhone 16 Pro held upright, in css px. */
const SCREEN = { width: 402, height: 874 };
const INSETS = { top: 62, right: 0, bottom: 34, left: 0 };

let meta: HTMLMetaElement;
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('CSS', { supports: () => false });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: SCREEN.width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: SCREEN.height });
  const computed = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const style = computed(el, pseudo);
    if (!(el as HTMLElement).style?.paddingTop.includes('safe-area-inset')) return style;
    const px = (side: keyof typeof INSETS) => `${INSETS[side]}px`;
    return { ...style, paddingTop: px('top'), paddingRight: px('right'), paddingBottom: px('bottom'), paddingLeft: px('left') } as CSSStyleDeclaration;
  });
  meta = document.head.appendChild(Object.assign(document.createElement('meta'), { name: 'viewport', content: 'width=device-width, initial-scale=1.0' }));
  document.body.removeAttribute('style');
  document.documentElement.removeAttribute('style');
});
afterEach(() => { meta.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Settles the viewport as the boot does, and reads what the interface lays itself out by. */
async function boot(installed: boolean) {
  const { settleViewport } = await import('../../../platform/device/viewport-meta');
  const space = await import('../../../platform/device/viewport-space');
  settleViewport(document, { browser: { userAgent: IPHONE, maxTouchPoints: 5 }, installed });
  return { room: space.viewportSize(), bleed: space.viewportBleed(), toLayout: space.toLayoutRect };
}

describe('the screen\'s edges', () => {
  spec('UI-77', 'opened from the Home Screen, the interface lays itself out clear of the status bar and home indicator', async () => {
    const { room, toLayout } = await boot(true);
    expect(meta.content).toContain('viewport-fit=cover');
    expect(room).toEqual({ width: 402, height: 874 - 62 - 34 });
    // A control drawn just under the status bar stands at the interface's top edge.
    const underStatusBar = { x: 0, y: 62, left: 0, top: 62, right: 402, bottom: 106, width: 402, height: 44 };
    expect(toLayout(underStatusBar)).toMatchObject({ left: 0, top: 0, width: 402, height: 44 });
  });

  spec('UI-77', 'opened from the Home Screen, the map\'s surfaces reach past the interface to every edge of the screen', async () => {
    const { bleed } = await boot(true);
    expect(bleed).toEqual(INSETS);
  });

  spec('UI-77', 'in a browser tab the page keeps the viewport the browser gives it', async () => {
    const { room, bleed } = await boot(false);
    expect(meta.content).not.toContain('viewport-fit');
    expect(room).toEqual(SCREEN);
    expect(bleed).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(document.body.getAttribute('style')).toBeNull();
  });
});
