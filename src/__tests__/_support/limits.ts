/**
 * The test system's time limits. Each only catches a hang: a busy machine runs a test many times
 * slower than an idle one, and a correct test must pass there too. Speed is the perf project's.
 */

/** A test or hook of the ordinary tiers: about twenty times the slowest one on the workstation runner (5.6 s). */
export const HANG_MS = 120_000;

/** A test or hook of the slow tier: about twenty times the slowest one there (44 s). */
export const SLOW_HANG_MS = 900_000;

/** One wait for a condition (Testing Library's waits, `vi.waitFor`, `vi.waitUntil`). It stays below
 *  the test's limit, so the wait's own error, which shows what it waited on, arrives first. */
export const WAIT_MS = 60_000;
