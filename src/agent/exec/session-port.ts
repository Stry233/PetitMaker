/**
 * The session the runner and the tool wiring read and publish to. The runner takes it as a port so a
 * job is driven against whatever session its caller hands in; `agentSessionPort` is the page's store.
 */
import type { SessionLog } from '../core/log';
import type { HelperSource } from '../core/view/helper-view';
import type { JobStopCause, OrderPicture, Part } from '../core/types';
import { useAgentSession } from '../session/session-store';

export interface SessionPort {
  /** The session's current log; replaced only by an explicit erasure or a restored map. */
  log(): SessionLog;
  /** Calls `listener` after every session change; returns the unsubscribe. */
  watch(listener: () => void): () => void;
  /** Hands notes their job never read back to the user as text for the composer. */
  returnNotes(texts: readonly string[]): void;
  /** Hands the pictures of an order refused for its words back with them; a port without a field keeps none. */
  returnPictures?(pictures: readonly OrderPicture[]): void;
  /** Publishes the in-flight turn's parts, or clears them. */
  setLive(parts: readonly Part[] | null): void;
  /** Publishes the helper one call started, or clears it; with no call, clears every helper. */
  setChildLive(callId: string | null, helper: HelperSource | null): void;
  /** Hears that the running job was ordered to stop, by `by` where the user did not, before its
   *  loop has left: a session that is stored stores the stop from then on. */
  stopOrdered?(by?: JobStopCause): void;
}

/** The page's assistant session store as a port. */
export const agentSessionPort: SessionPort = {
  log: () => useAgentSession.getState().log,
  watch: (listener) => useAgentSession.subscribe(listener),
  returnNotes: (texts) => useAgentSession.getState().returnNotes(texts),
  returnPictures: (pictures) => useAgentSession.getState().returnPictures(pictures),
  setLive: (parts) => useAgentSession.getState().setLive(parts),
  setChildLive: (callId, helper) => useAgentSession.getState().setChildLive(callId, helper),
  stopOrdered: (by) => useAgentSession.getState().stopOrdered(by),
};
