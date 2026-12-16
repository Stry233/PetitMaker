/** The map's edits as a listener with broad work hears them: once per animation frame. */
import { onMapEdited } from '../../core/commands/map-edits';
import type { EventBus } from '../../core/commands/event-bus';
import type { KernelEvents } from '../../core/commands/events';
import { coalesceToFrame } from '../../platform/async/after-paint';

/** `core/commands/map-edits.ts:onMapEdited` at most once per animation frame, for a listener whose
 *  work is broad: a stroke or a generation lands many commands in one frame. Returns the
 *  unsubscribe, which also drops a pending call. */
export function onMapEditedPerFrame(bus: EventBus<KernelEvents>, fn: () => void): () => void {
  const coalesced = coalesceToFrame(fn);
  const off = onMapEdited(bus, coalesced.run);
  return () => { coalesced.cancel(); off(); };
}
