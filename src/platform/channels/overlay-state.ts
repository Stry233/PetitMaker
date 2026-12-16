// Tracks how many blocking overlays (modals) are open. While any is open the map sits behind a
// blurred backdrop, so global keyboard shortcuts (map WASD/arrow pan, UI zoom, tool keys, delete)
// should suppress themselves — the user is interacting with the popup, not the map.
// Modals acquire a lock for as long as they're open; the shortcut handlers read anyOverlayOpen().
import { createSignal } from '../../core/base/signal';

let openCount = 0;
const changed = createSignal<boolean>(false);

/** Calls `listener` with whether any overlay is open, whenever the first one opens or the last one
 *  closes; returns the unsubscribe. */
export function onOverlayChange(listener: (open: boolean) => void): () => void {
  return changed.subscribe(listener);
}

export function anyOverlayOpen(): boolean {
  return openCount > 0;
}

/** Register an open overlay. Returns a release function (idempotent) — call it when the overlay closes. */
export function acquireOverlayLock(): () => void {
  openCount++;
  if (openCount === 1) changed.emit(true);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    openCount = Math.max(0, openCount - 1);
    if (openCount === 0) changed.emit(false);
  };
}
