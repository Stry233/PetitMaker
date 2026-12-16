/**
 * Converts a stalled provider stream into a retryable timeout. The first event has a longer bound
 * because models with hidden reasoning may remain silent while working; later events use a shorter gap.
 */
import type { StreamEvent, TurnError } from '../../types';
import { PHASE_TRAITS, type SessionPhase } from '../../phase/session-phase';

/** Maximum wait before the first stream event, in milliseconds. */
export const FIRST_EVENT_IDLE_MS = 300_000;
/** Between events, once the stream has proven alive. */
export const BETWEEN_EVENT_IDLE_MS = 120_000;
/** How many times one turn's stream may go idle before the turn stops retrying: an endpoint silent
 *  through a whole retry is not a transient stall, and the full ladder would hold the job five bounds long. */
export const IDLE_ATTEMPTS = 2;
/**
 * Stream silence after which the panel says the model is still thinking, in ms. A notice and not a
 * failure, so it stays under both idle bounds: past those the turn has already timed out.
 */
const STALL_NOTICE_MS = 90_000;

/**
 * How long the provider has been silent, in ms, once that is worth a notice, else null. Silence
 * counts only while the job waits on the provider or receives its reply, from the newer of the
 * log's last event and `liveAt`, when the in-flight turn's parts last moved.
 */
export function stallReading(view: { phase: SessionPhase; lastEventAt: number }, liveAt: number, now: number): number | null {
  if (!PHASE_TRAITS[view.phase].awaitingStream) return null;
  const silence = now - Math.max(view.lastEventAt, liveAt);
  return silence >= STALL_NOTICE_MS ? silence : null;
}

/** Produces the network-class timeout shared with SDK connection timeouts. */
function idleError(ms: number): TurnError {
  return { cls: 'network', detail: `The provider sent nothing for ${Math.round(ms / 1000)}s; the request timed out.` };
}

export function withIdleTimeout(
  stream: AsyncGenerator<StreamEvent>,
  opts: { firstMs?: number; betweenMs?: number; onIdle?: () => void; signal?: AbortSignal } = {},
): AsyncGenerator<StreamEvent> {
  const firstMs = opts.firstMs ?? FIRST_EVENT_IDLE_MS;
  const betweenMs = opts.betweenMs ?? BETWEEN_EVENT_IDLE_MS;
  return (async function* run(): AsyncGenerator<StreamEvent> {
    let alive = false;
    for (;;) {
      if (opts.signal?.aborted) {
        void Promise.resolve(stream.return?.(undefined)).catch(() => {});
        yield { t: 'error', error: { cls: 'abort', detail: 'The stream was aborted.' } };
        return;
      }
      const ms = alive ? betweenMs : firstMs;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const idle = new Promise<'idle'>((resolve) => { timer = setTimeout(() => resolve('idle'), ms); });
      let onAbort: (() => void) | undefined;
      const aborted = new Promise<'aborted'>((resolve) => {
        onAbort = () => resolve('aborted');
        opts.signal?.addEventListener('abort', onAbort, { once: true });
      });
      let step: IteratorResult<StreamEvent> | 'idle' | 'aborted';
      try {
        // The losing `next()` is left dangling on purpose: it may never settle, and `Promise.race`
        // has already attached handlers to it, so a late rejection cannot surface as unhandled.
        step = await Promise.race([stream.next(), idle, aborted]);
      } finally {
        clearTimeout(timer);
        if (onAbort) opts.signal?.removeEventListener('abort', onAbort);
      }
      if (step === 'idle' || step === 'aborted' || opts.signal?.aborted) {
        const cancelled = step === 'aborted' || opts.signal?.aborted;
        if (!cancelled) opts.onIdle?.();
        // Fire-and-forget: an async generator queues `return()` behind the pending `next()`, so
        // awaiting it here would hang on exactly the stall being escaped.
        void Promise.resolve(stream.return?.(undefined)).catch(() => {});
        yield { t: 'error', error: cancelled ? { cls: 'abort', detail: 'The stream was aborted.' } : idleError(ms) };
        return;
      }
      if (step.done) return;
      alive = true;
      yield step.value;
    }
  })();
}
