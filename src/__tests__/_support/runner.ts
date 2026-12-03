import { availableParallelism, loadavg } from 'node:os';
import { TestRunner, type RunnerTestCase, type RunnerTestSuite, type TestTryOptions } from 'vitest';

/** Vitest's timeout error, whose second line advises a longer limit. */
const TIMEOUT = /^((?:Test|Hook) timed out in \d+ms[^\n]*)\.\nIf this is a long-running (test|hook), pass a timeout value[^\n]*/;

/** What a timeout means, read from the machine's load at the moment it is written. */
function timeoutVerdict(kind: string): string {
  const load = loadavg(), cores = availableParallelism();
  const perCore = (load[0] ?? 0) / cores;
  const reading = `The load average was ${load.map((l) => l.toFixed(1)).join(', ')} over 1, 5 and 15 minutes on ${cores} cores (${perCore.toFixed(1)} a core)`;
  return perCore >= 1
    ? `${reading}: the machine was busy, so this may be a slow run rather than a defect. Run it again on a quiet machine before debugging it.`
    : `${reading}: the machine was not busy, so the ${kind} is likely hung.`;
}

/** Rewrites each untouched timeout error in place; the reporter reads the errors after the runner. */
function explain(errors: { message?: string; stack?: string }[] | undefined): void {
  for (const error of errors ?? []) {
    const match = error.message && TIMEOUT.exec(error.message);
    if (!match) continue;
    const message = `${match[1]}. This limit only catches a hang (src/__tests__/_support/limits.ts). ${timeoutVerdict(match[2]!)}`;
    if (error.stack) error.stack = error.stack.replace(error.message!, message);
    error.message = message;
  }
}

/** Vitest's own runner, with every test and hook timeout stating the machine's load (`vitest.config.ts:runner`). */
export default class HangAwareRunner extends TestRunner {
  /** Right after a failed attempt, so the load read is the timeout's. */
  onTaskFinished(test: RunnerTestCase): void {
    explain(test.result?.errors);
  }

  /** After the attempt's afterEach hooks, which can time out too. */
  override async onAfterRetryTask(test: RunnerTestCase, options: TestTryOptions): Promise<void> {
    explain(test.result?.errors);
    await super.onAfterRetryTask(test, options);
  }

  /** A beforeAll or afterAll timeout lands on its suite. */
  override async onAfterRunSuite(suite: RunnerTestSuite): Promise<void> {
    explain(suite.result?.errors);
    await super.onAfterRunSuite(suite);
  }
}
