/*
 * Makes a plan, and lands one, without holding the page's thread for it. The first slice runs where
 * it is asked, so work that ends within it is done at once and its caller shows no wait. A longer
 * plan goes to the worker, and where no worker answers it goes on here in slices with a painted
 * frame between them; a longer landing goes on in such slices, since it writes the open map.
 */
import { abortError } from '../../platform/async/abort';
import { afterPaint } from '../../platform/async/after-paint';
import { planInWorker } from './plan-in-worker';
import type { PlanJob } from './plan-job';
import type { PlanLanding } from './relocation-plan';

/** The longest a plan holds the thread that asked for it before it leaves it, in ms: about the
 *  longest a press may take to answer and still read as immediate. */
const FIRST_SLICE_MS = 100;

/** How long each later slice on the page's thread works before the next frame, in ms: what a frame
 *  at 60 a second leaves once it has painted. */
const SLICE_MS = 10;

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
/** A pause that answers true once `ms` have passed since it was made. */
const after = (ms: number): (() => boolean) => {
  const end = now() + ms;
  return () => now() >= end;
};

/**
 * Makes `job`'s plan. Null when it was made within the first slice, before this returned; else a
 * promise that settles once the plan is made, in the worker or in slices here, and rejects with an
 * `AbortError` once `signal` aborts, the plan left unmade.
 */
export function planAside(job: PlanJob, signal?: AbortSignal): Promise<void> | null {
  if (job.made || job.advance(after(FIRST_SLICE_MS))) return null;
  return (async () => {
    const plan = await planInWorker(job, signal);
    if (plan) { job.settle(plan); return; }
    while (!job.advance(after(SLICE_MS))) {
      await afterPaint();
      if (signal?.aborted) throw abortError();
    }
  })();
}

/**
 * Lands `landing` without holding the page for it. Null when its first slice landed it, before this
 * returned; else a promise that settles once it has landed, in slices here with a painted frame
 * between them. A landing finished meanwhile by its own `result` ends the slices, and so does
 * `dropped` once it aborts, for a map that is given up with its landing unfinished.
 */
export function landAside(landing: PlanLanding, dropped?: AbortSignal): Promise<void> | null {
  if (landing.advance(after(FIRST_SLICE_MS))) return null;
  return (async () => {
    do await afterPaint(); while (!dropped?.aborted && !landing.advance(after(SLICE_MS)));
  })();
}
