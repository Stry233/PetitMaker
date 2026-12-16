/**
 * What the hand asks of the character in the 3D map's walking views: the way to walk and how
 * fast, and whether the teleport key is down. The held keys (`use-view-shortcuts.ts`) and the
 * touch stick each write their own push, as shares to the right and forward; the keys' comes with
 * the pace their own rule gives a held pan (a run, a creep), and the stick's length is how far it
 * is pushed. A walking view reads the two together once a frame and walks by its own clock at the
 * walking speed times the push's length. A page-wide channel and not store state, since a
 * finger's every move would otherwise redraw the interface.
 */
import { createSignal } from '../../core/base/signal';

const keys = { x: 0, y: 0, pace: 1 };
const stick = { x: 0, y: 0, pace: 1 };
let teleport = false;
const changed = createSignal();

function write(push: { x: number; y: number; pace: number }, x: number, y: number, pace: number): void {
  if (push.x === x && push.y === y && push.pace === pace) return;
  push.x = x;
  push.y = y;
  push.pace = pace;
  changed.emit();
}

/** The way the held pan keys point, none held at (0, 0), and the share of the walking speed
 *  their rule asks: 1 at a walk, more at a run, less at a creep. */
export const setWalkKeys = (x: number, y: number, pace = 1): void => write(keys, x, y, pace);

/** The touch stick's push; it rests at (0, 0). */
export const setWalkStick = (x: number, y: number): void => write(stick, x, y, 1);

/** Whether the teleport key is down, as the held keys hear it: never from a field being typed
 *  into, nor under an open window. */
export function setTeleportHeld(held: boolean): void {
  if (teleport === held) return;
  teleport = held;
  changed.emit();
}

/** The way to walk, to the right and forward, its length the share of the walking speed asked:
 *  the keys' way at their pace and the stick's push together, no longer than the faster of the two asks. */
export function walkIntent(): { x: number; y: number } {
  const held = Math.hypot(keys.x, keys.y), byKeys = held > 0 ? keys.pace / held : 0;
  const x = keys.x * byKeys + stick.x, y = keys.y * byKeys + stick.y, far = Math.hypot(x, y);
  const most = Math.max(1, held > 0 ? keys.pace : 0);
  return far > most ? { x: (x / far) * most, y: (y / far) * most } : { x, y };
}

export const teleportHeld = (): boolean => teleport;

/** Calls `listener` whenever what the hand asks changes; returns the unsubscribe. */
export function onWalkIntent(listener: () => void): () => void {
  return changed.subscribe(listener);
}
