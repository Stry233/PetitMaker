/** The saved-map offer's clock: how much of its wait is spent while it is on screen, and the moment it
 *  resumes the offer by itself. It runs only while the offer it serves says it may and nothing on
 *  its surface holds it. */
import { createSignal } from '../../core/base/signal';

/** How long the offer stands on screen before it resumes by itself, in ms. */
export const RESTORE_AFTER_MS = 12_000;

/** How often a running clock is read again for its surface, in ms: a surface that steps instead of
 *  gliding steps at this rate. */
const DEADLINE_BEAT_MS = 1000;

/** The offer's clock as its surface draws it. */
export interface RestoreDeadline {
  /** How much of `RESTORE_AFTER_MS` is spent as of this reading, in ms. */
  spentMs: number;
  /** The clock runs: the offer is on screen and nothing holds it. */
  running: boolean;
  /** Keyboard focus reached the control that carries the clock, so the offer no longer resumes by itself. */
  stopped: boolean;
}

/** What the clock asks of the offer it serves. */
interface ClockedOffer {
  /** An offer stands and nothing outside its surface holds its clock. */
  runs(): boolean;
  /** The offer only waits for an answer, so a clock read afresh starts stopped. */
  waitsOnly(): boolean;
  /** The wait ran out: the offer resumes by itself. */
  expire(): void;
}

interface RestoreClock {
  /** Reads the clock now, whole again where `afresh` and unstopped unless the offer only waits for
   *  an answer, and starts or stops it by what stands: an offer, on screen, not held, not stopped. */
  settle(afresh?: boolean, stopped?: boolean): void;
  read(): RestoreDeadline;
  subscribe(listener: () => void): () => void;
  show(heldNow: boolean): () => void;
  hold(on: boolean): void;
  stop(): void;
}

/** The clock of the one offer a page stands. */
export function createRestoreClock(offer: ClockedOffer): RestoreClock {
  let deadline: RestoreDeadline = { spentMs: 0, running: false, stopped: false };
  const deadlineMoved = createSignal();
  /** Whether the offer's surface is on screen, and whether something there holds its clock. */
  let onScreen = false;
  let held = false;
  /** When the running clock was last read, in epoch ms, and its two timers. */
  let readAt = 0;
  let expiry: ReturnType<typeof setTimeout> | null = null;
  let beat: ReturnType<typeof setTimeout> | null = null;

  function settle(afresh = false, stopped = afresh ? offer.waitsOnly() : deadline.stopped): void {
    const now = Date.now();
    const spentMs = afresh ? 0 : deadline.running ? Math.min(RESTORE_AFTER_MS, deadline.spentMs + now - readAt) : deadline.spentMs;
    const running = offer.runs() && onScreen && !held && !stopped;
    if (expiry !== null) clearTimeout(expiry);
    if (beat !== null) clearTimeout(beat);
    expiry = beat = null;
    readAt = now;
    if (running) {
      expiry = setTimeout(() => offer.expire(), RESTORE_AFTER_MS - spentMs);
      beat = setTimeout(() => settle(), DEADLINE_BEAT_MS);
    }
    if (spentMs === deadline.spentMs && running === deadline.running && stopped === deadline.stopped) return;
    deadline = { spentMs, running, stopped };
    deadlineMoved.emit();
  }

  return {
    settle,
    read: () => deadline,
    subscribe: (listener) => deadlineMoved.subscribe(listener),
    show(heldNow) {
      onScreen = true;
      held = heldNow;
      settle(true);
      return () => { onScreen = false; settle(); };
    },
    hold(on) {
      if (held === on) return;
      held = on;
      settle();
    },
    stop() {
      if (!deadline.stopped) settle(false, true);
    },
  };
}
