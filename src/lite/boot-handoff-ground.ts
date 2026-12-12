/*
 * The boot ground's hand-off: the entry page's loader (`boot.js`) fetched this script last, so its first
 * line means every file has arrived. The bar fills, the map's last tiles stand, the editor renders beneath the ground, and the ground
 * then leaves as the web edition's loading screen does, or at once on a load too quick to have read as one.
 */
import { BOOT_GROUND, type BootGroundElement } from '../platform/build/boot-ground';
import { DONE_BEAT_MS, HANDOFF_TRAVEL, MIN_SHOW_MS } from '../ui/shell/splash/splash-look';
import { cssMotion, seconds } from '../ui/design/motion';
import { isMotionReduced } from '../platform/channels/motion-state';

const ground: BootGroundElement | null = document.getElementById(BOOT_GROUND.id);
const root = document.getElementById('root');
if (ground && root) {
  const quick = performance.now() < MIN_SHOW_MS;
  const fill = ground.querySelector<HTMLElement>(`[${BOOT_GROUND.fill}]`);
  const count = ground.querySelector<HTMLElement>(`[${BOOT_GROUND.count}]`);
  if (fill) fill.style.width = '100%';
  if (count) count.textContent = '100%';
  ground.querySelectorAll(`[${BOOT_GROUND.tile}]`).forEach((tile) => tile.setAttribute(BOOT_GROUND.tile, BOOT_GROUND.landed));
  const leave = (): void => {
    ground[BOOT_GROUND.release]?.();
    ground.remove();
  };
  const slide = (): void => {
    ground.style.transition = cssMotion('splash.handoff', ['transform']);
    ground.style.transform = `translateY(${HANDOFF_TRAVEL})`;
    // A page that is hidden runs no transition and fires no end event, so a timer clears the ground.
    setTimeout(leave, seconds('splash.handoff') * 1000);
  };
  // The editor's first render is the root's first child; two frames later it is on the glass, and so
  // is the full bar, which this script's own start kept from painting until now.
  const rendered = new MutationObserver(() => {
    if (!root.firstChild) return;
    rendered.disconnect();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (quick || isMotionReduced()) leave();
      else setTimeout(slide, DONE_BEAT_MS);
    }));
  });
  rendered.observe(root, { childList: true });
}
