/**
 * The Lite page fit: the page, body portals included, inside the container's safe areas and visual
 * viewport, or inside the room the container reports while it holds the screen mode the host bridge
 * asks for (`host/host-bridge.ts:watchHostScreen`).
 */
import { fitPage, safeAreaInsets } from './safe-area';
import { watchHostScreen, type HostScreenSpace } from '../host/host-bridge';
import { raisesKeyboard } from '../input/text-entry';

/** Fits the page now and whenever the container's viewport or screen mode changes; a refit that
 *  changes the page's size reaches readers through `viewport-space.ts:subscribeViewportSize`. */
export function fitToContainer(): void {
  const insets = safeAreaInsets();
  let host: HostScreenSpace | null = null;
  const update = fitPage(() => {
    const viewport = window.visualViewport;
    if (host) {
      // The container's own viewport, which a window may lag behind after the mode changes; a software
      // keyboard shrinks only the visual viewport.
      const keyboard = raisesKeyboard(document.activeElement) && viewport ? viewport : null;
      return {
        width: host.width, height: Math.min(host.height, keyboard?.height ?? host.height),
        x: keyboard?.offsetLeft ?? 0, y: keyboard?.offsetTop ?? 0, ...host.insets,
      };
    }
    return {
      width: viewport?.width ?? window.innerWidth, height: viewport?.height ?? window.innerHeight,
      x: viewport?.offsetLeft ?? 0, y: viewport?.offsetTop ?? 0, ...insets(),
    };
  });
  // A software keyboard can move only the visual viewport, which the window's resize misses.
  const refit = (): void => { update(); };
  window.visualViewport?.addEventListener('resize', refit);
  window.visualViewport?.addEventListener('scroll', refit);
  // Where the host has a screen mode, its room replaces the window's once a state shows the mode, and
  // gives way to the window's again whenever none does.
  watchHostScreen?.((space) => { host = space; refit(); });
}
