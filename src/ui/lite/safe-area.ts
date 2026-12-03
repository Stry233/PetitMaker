import { fitPage, safeAreaInsets } from '../../platform/device/safe-area';
import { watchHostScreen, type HostScreenSpace } from '../../platform/host/host-bridge';

/** Whether a text field has focus, so a software keyboard may cover part of the container's viewport. */
const typing = (): boolean => {
  const el = document.activeElement;
  return el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !el.readOnly);
};

/** Fit the page, including body portals, inside the container's safe areas and visual viewport, or
 *  inside the room the container reports while it holds the screen mode the host bridge asks for. */
export function installLiteSafeArea(): void {
  const insets = safeAreaInsets();
  let host: HostScreenSpace | null = null;
  const update = fitPage(() => {
    const viewport = window.visualViewport;
    if (host) {
      // The container's own viewport, which a window may lag behind after the mode changes; a software
      // keyboard shrinks only the visual viewport.
      const keyboard = typing() && viewport ? viewport : null;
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
  // A software keyboard can move only the visual viewport; the layout listeners hear it as a resize.
  const onVisualViewport = () => { if (update()) window.dispatchEvent(new Event('resize')); };
  window.visualViewport?.addEventListener('resize', onVisualViewport);
  window.visualViewport?.addEventListener('scroll', onVisualViewport);
  // Where the host has a screen mode, its room replaces the window's once a state shows the mode, and
  // gives way to the window's again whenever none does.
  watchHostScreen?.((space) => { host = space; onVisualViewport(); });
}
