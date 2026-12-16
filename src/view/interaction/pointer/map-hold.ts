/**
 * The pointer machine's hold on the live map (`state/session/edits-in-flight.ts`), kept while its press can
 * still change the map, so whatever takes the map back takes the press back first.
 */
import { holdEditInFlight } from '../../../state/session/edits-in-flight';

interface MapHold {
  /** Holds the map or lets go of it, as the press now stands. */
  sync(): void;
  /** `handler`, followed by `sync` with whatever it left the press doing, a throw included. */
  after<A extends unknown[]>(handler: (...args: A) => void): (...args: A) => void;
  /** Lets go of the map whatever the press is doing, for a machine going away. */
  release(): void;
}

/** A hold that stands while `editing()` says the press can change the map; `takeBack` is the cancel
 *  the hold registers, run by whatever takes the map back. */
export function createMapHold(editing: () => boolean, takeBack: () => void): MapHold {
  let held: (() => void) | null = null;
  const sync = (): void => {
    const now = editing();
    if (now && !held) held = holdEditInFlight(() => takeBack(), 'hand');
    else if (!now && held) {
      const release = held;
      held = null;
      release();
    }
  };
  return {
    sync,
    after: (handler) => (...args) => {
      try { handler(...args); } finally { sync(); }
    },
    release() {
      held?.();
      held = null;
    },
  };
}
