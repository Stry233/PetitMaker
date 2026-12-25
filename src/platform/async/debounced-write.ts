/**
 * A write owed after a quiet spell, or after `longestMs` where newer values keep replacing it. A
 * phone browser discards a hidden tab without another timer tick, so what is owed is also written at
 * once when the page is hidden (`visibilitychange`) or left (`pagehide`, which Safari reports where
 * it reports no hidden state when the page is replaced or frozen); a page entering the back-forward
 * cache hears it too, where the write is merely early. Once a local data reset closed storage
 * (`storage/storage-gate.ts`) nothing is owed and nothing owed is written, by a timer or a flush.
 */
import { storageOpen } from '../storage/storage-gate';

interface DebouncedWrite<T> {
  /** Owes a write of `value` in place of what was owed, made once `delayMs` pass with no newer one. */
  schedule(value: T): void;
  /** Writes what is owed now, if anything. */
  flush(): void;
  /** Forgets what is owed. */
  cancel(): void;
  /** Whether a write is owed. */
  owed(): boolean;
}

interface DebouncedWriteOptions {
  /** The longest a value stays owed while newer ones replace it, in ms, counted from the first value
   *  owed since the last write; without it a value replaced within every `delayMs` is never written. */
  longestMs?: number;
  /** Runs at every flush, after what was owed is written: a write that left work off this thread
   *  finishes it here. */
  onFlush?: () => void;
}

/** `write` gets the owed value and whether it runs as a flush, when the page may run no further
 *  task, so the write has to finish on this thread. The page listeners are bound on the first
 *  `schedule` and kept for the page's life. A `delayMs` given as a function is asked at each
 *  `schedule`, so the quiet spell can follow what the caller knows then. */
export function debouncedWrite<T>(
  delayMs: number | (() => number), write: (value: T, flushing: boolean) => void, { longestMs, onFlush }: DebouncedWriteOptions = {},
): DebouncedWrite<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let latest: ReturnType<typeof setTimeout> | null = null;
  let pending: { value: T } | null = null;
  let bound = false;

  const take = (): { value: T } | null => {
    const owed = pending;
    pending = null;
    if (timer !== null) clearTimeout(timer);
    if (latest !== null) clearTimeout(latest);
    timer = latest = null;
    return owed;
  };
  const due = (): void => {
    const owed = take();
    if (owed && storageOpen()) write(owed.value, false);
  };
  const flush = (): void => {
    const owed = take();
    if (!storageOpen()) return;
    if (owed) write(owed.value, true);
    onFlush?.();
  };
  const bind = (): void => {
    if (bound || typeof document === 'undefined') return;
    bound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush();
    });
    window.addEventListener('pagehide', flush);
  };

  return {
    schedule(value) {
      if (!storageOpen()) return;
      if (timer !== null) clearTimeout(timer);
      bind();
      if (pending === null && longestMs !== undefined) latest = setTimeout(due, longestMs);
      pending = { value };
      timer = setTimeout(due, typeof delayMs === 'function' ? delayMs() : delayMs);
    },
    flush,
    cancel: () => { take(); },
    owed: () => pending !== null,
  };
}
