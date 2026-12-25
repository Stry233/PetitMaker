import { vi } from 'vitest';

/**
 * Runs `run` with `performance.now` standing still, so work that slices itself by the clock ends in
 * its first slice whatever the machine's load. A clock a test has already mocked is left as it is.
 */
export function withStandingClock<T>(run: () => T): T {
  if (vi.isMockFunction(performance.now)) return run();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try { return run(); } finally { clock.mockRestore(); }
}
