/**
 * The test system's time limits. Each only catches a hang: a busy machine runs a test many times
 * slower than an idle one, and a correct test must pass there too. No test measures speed.
 */

/** A test or hook of the product tier and the contracts: about twenty times the slowest one on the workstation runner (5.6 s). */
export const HANG_MS = 120_000;

/** A test or hook of the tooling project (`npm run test:tooling`), whose slowest tests run far longer than the product's. */
export const SLOW_HANG_MS = 900_000;

/** One wait for a condition (Testing Library's waits, `vi.waitFor`, `vi.waitUntil`). It stays below
 *  the test's limit, so the wait's own error, which shows what it waited on, arrives first. */
export const WAIT_MS = 60_000;
