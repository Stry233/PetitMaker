/**
 * A press's hold time: the timer that runs out once the press has stood for its pointer's hold time
 * and, where the hold shows, the ring that fills meanwhile (`gesture-channel.ts:showHoldPress`). The
 * two start together and stop together, so the press that started them keeps one stop.
 */
import type { GestureTiming } from '../../../platform/input/gesture-timing';
import { clearHoldPress, showHoldPress } from './gesture-channel';

/**
 * Starts the hold time of a press under `timing`: `onHeld` runs when it ends, and a ring fills at
 * `ringAt`, in layout px, or nowhere for null. Returns the stop, which clears the timer and takes
 * this press's ring down; it does nothing more once the timer has run and the ring has gone.
 */
export function startHoldTimer(timing: GestureTiming, onHeld: () => void, ringAt: { x: number; y: number } | null): () => void {
  const timer = setTimeout(onHeld, timing.holdMs);
  const ring = ringAt ? showHoldPress(ringAt, timing) : null;
  return () => {
    clearTimeout(timer);
    // Only this press's ring: a card held by another finger may be showing its own.
    if (ring !== null) clearHoldPress(ring);
  };
}
