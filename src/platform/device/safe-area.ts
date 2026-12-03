/**
 * The page fitted inside a room of the window: the body takes the room's size and offset and becomes
 * the containing block of every fixed surface, portals included, and `viewport-space.ts` reports the
 * room, so the interface lays itself out inside it. The room is the window less its safe areas, the
 * strips a notch, a status bar or a home indicator takes, or a room an edition reads from its host.
 */
import { setViewportSpace, type Insets } from './viewport-space';

/** A room of the layout viewport: its size and offset, and the insets it keeps clear of. */
interface PageRoom extends Insets {
  width: number;
  height: number;
  x: number;
  y: number;
}

/** A reader of the screen's safe-area insets, as `env()` gives them, or as a host's
 *  `--safe-area-inset-*` variables override them. */
export function safeAreaInsets(): () => Insets {
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:0;padding-top:var(--safe-area-inset-top,0px);padding-right:var(--safe-area-inset-right,0px);padding-bottom:var(--safe-area-inset-bottom,0px);padding-left:var(--safe-area-inset-left,0px)';
  if (CSS.supports('padding-top', 'env(safe-area-inset-top)')) {
    for (const side of ['top', 'right', 'bottom', 'left']) probe.style.setProperty(`padding-${side}`, `var(--safe-area-inset-${side},env(safe-area-inset-${side},0px))`);
  }
  document.documentElement.appendChild(probe);
  return () => {
    const safe = getComputedStyle(probe);
    return {
      top: parseFloat(safe.paddingTop) || 0, right: parseFloat(safe.paddingRight) || 0,
      bottom: parseFloat(safe.paddingBottom) || 0, left: parseFloat(safe.paddingLeft) || 0,
    };
  };
}

/**
 * Fits the page inside `room()` now and on every window resize; returns the refit, which answers
 * whether anything moved. With `bleed`, the room's insets are published as how far a surface drawn to
 * the screen's edges reaches past it (`viewport-space.ts:viewportBleed`).
 */
export function fitPage(room: () => PageRoom, { bleed = false } = {}): () => boolean {
  let fitted = '';
  const update = (): boolean => {
    const r = room();
    const width = Math.max(1, r.width - r.left - r.right);
    const height = Math.max(1, r.height - r.top - r.bottom);
    const x = r.x + r.left, y = r.y + r.top;
    const reach = bleed ? { top: r.top, right: r.right, bottom: r.bottom, left: r.left } : undefined;
    const key = `${width},${height},${x},${y},${reach ? Object.values(reach).join(',') : ''}`;
    if (key === fitted) return false;
    fitted = key;
    setViewportSpace({ width, height, left: x, top: y, ...(reach ? { bleed: reach } : null) });
    // The transform makes the body the containing block of its fixed descendants.
    Object.assign(document.body.style, {
      position: 'fixed', top: '0', left: '0', margin: '0', width: `${width}px`, height: `${height}px`, transformOrigin: '0 0',
      transform: `translate(${x}px,${y}px)`,
    });
    return true;
  };
  update();
  // Fixed chrome parked outside the window overflows the transformed body, which focus and
  // scrollIntoView then scroll despite `overflow: hidden`; the editor never scrolls the page.
  document.body.addEventListener('scroll', () => { document.body.scrollTop = 0; document.body.scrollLeft = 0; });
  // Registered before the layout listeners, so they read the newly fitted body.
  window.addEventListener('resize', update);
  return update;
}

/**
 * Fits the page inside the layout viewport's safe areas, publishing them for the map to reach past.
 * A pinch or a software keyboard moves only the visual viewport, which this fit leaves to the browser,
 * so neither lays the interface out again.
 */
export function fitToSafeArea(): void {
  const insets = safeAreaInsets();
  fitPage(() => ({ width: window.innerWidth, height: window.innerHeight, x: 0, y: 0, ...insets() }), { bleed: true });
}
