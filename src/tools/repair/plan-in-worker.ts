/** Reaches the worker that makes a relocation plan, one worker per plan, retired with it. */
import { createWorkerClient } from '../../platform/async/worker-client';
import { ruleSetOf } from '../../rules';
import type { RelocationPlan } from '../../state/session/compatibility';
import { encodeGridState } from '../generation/run/grid-wire';
import type { PlanJob } from './plan-job';
import type { RelocationReply, RelocationRequest } from './relocation.worker';

/** How long a plan's worker may stay silent before it counts as hung, in ms. The worker sends a
 *  beat about every tenth of a second of work, so this catches a worker that never started or stopped
 *  answering, never a long plan or a busy machine. */
export const PLAN_QUIET_MS = 30_000;

/**
 * The plan of `job` made in a worker, which tells `job` how far it stands as it goes; null where no worker answers (none in this runtime, a rule
 * set a worker cannot build, a worker that failed, threw or fell silent for `PLAN_QUIET_MS`), which
 * leaves the plan to the caller's own thread. Aborting `signal` ends the worker with its plan and
 * rejects with an `AbortError`.
 */
export function planInWorker(job: PlanJob, signal?: AbortSignal): Promise<RelocationPlan | null> {
  const rules = ruleSetOf(job.from.rules);
  if (typeof Worker === 'undefined' || !rules) return Promise.resolve(null);
  const { state, items } = job.from;
  const grid = encodeGridState(state);
  const client = createWorkerClient<RelocationRequest, RelocationReply>({
    spawn: () => new Worker(new URL('./relocation.worker.ts', import.meta.url), { type: 'module' }),
    idleMs: 0,
  });
  return client.request<RelocationPlan | null>({
    message: {
      grid, template: state.template, rules, items: [...items],
      ...(state.farmPlotLimit !== undefined ? { farmPlotLimit: state.farmPlotLimit } : {}),
    },
    transfer: [grid.wire.buffer],
    ...(signal ? { signal } : {}),
    quietMs: PLAN_QUIET_MS,
    read: (reply) => {
      if (!('beat' in reply)) return reply.ok ? reply.plan : null;
      job.hear(reply.share);
      return undefined;
    },
    fallback: () => null,
  });
}
