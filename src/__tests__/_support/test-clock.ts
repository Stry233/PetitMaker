import { act } from '@testing-library/react';
import { vi } from 'vitest';

type Faked = Readonly<NonNullable<NonNullable<Parameters<typeof vi.useFakeTimers>[0]>['toFake']>>;

/**
 * Runs `start` with the page's timers on the test's clock, moves that clock `ms` on inside React's
 * `act` (with `'pending'`, as far as every timer set by then is due; with `'all'`, until no timer is
 * left, those the timers set included), then returns to real time: whatever those timers do has
 * happened, however busy the machine. A timer still waiting when real time returns never fires.
 */
export async function passTime<T = void>(
  ms: number | 'pending' | 'all', start?: () => T, fake: Faked = ['setTimeout', 'clearTimeout'],
): Promise<Awaited<T>> {
  vi.useFakeTimers({ toFake: [...fake] });
  try {
    const value = await start?.() as Awaited<T>;
    await act(async () => {
      await (ms === 'pending' ? vi.runOnlyPendingTimersAsync() : ms === 'all' ? vi.runAllTimersAsync() : vi.advanceTimersByTimeAsync(ms));
    });
    return value;
  } finally {
    vi.useRealTimers();
  }
}
