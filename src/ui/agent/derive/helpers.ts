/* The helpers a job briefed, in the order it briefed them, and how each one's state reads. */
import { PROTOCOL, type HelperState, type HelperView, type JobView, type OpRow } from '../../../agent/panel';
import type { I18nKey } from '../../../i18n/keys';
import type { MarkDress } from '../glyphs/HelperMark';

/** Finds the helper a hand-over row briefed, at work or finished. */
export type HelperOf = (row: OpRow) => HelperView | undefined;

/** A helper of a job: the call that briefed it, its place among the job's helpers and its view. */
export interface JobHelper {
  callId: string;
  ordinal: number;
  view: HelperView;
  /** The stage of the job's plan the hand-over was made under, as the plan names it. */
  stage?: { index: number; of: number; label: string };
}

/** The job's helpers, oldest first, each numbered among the helpers that exist: a hand-over that was
 *  refused, or whose record was not kept, has none and takes no number. */
export function jobHelpers(job: Pick<JobView, 'ops' | 'plan'>, helperOf: HelperOf | undefined): JobHelper[] {
  if (!helperOf) return [];
  const stages = job.plan?.stages ?? [];
  const helpers: JobHelper[] = [];
  for (const op of job.ops) {
    const view = op.name === PROTOCOL.delegate ? helperOf(op) : undefined;
    if (!view) continue;
    const at = op.stageIndex;
    const label = at !== undefined ? stages[at]?.label : undefined;
    helpers.push({
      callId: op.callId, ordinal: helpers.length, view,
      ...(at !== undefined && label ? { stage: { index: at, of: stages.length, label } } : {}),
    });
  }
  return helpers;
}

const AT_WORK: ReadonlySet<HelperState> = new Set<HelperState>(['waiting', 'thinking', 'working', 'asking', 'retrying']);

/** Whether the helper has not ended. */
export function atWork(helper: HelperView): boolean {
  return AT_WORK.has(helper.state);
}

/** The state word beside a helper's name; a helper out of turns reads as stopped there, and its record says why. */
export const HELPER_WORD: Record<HelperState, I18nKey> = {
  waiting: 'agent.helper_waiting',
  thinking: 'agent.helper_thinking',
  working: 'agent.helper_working',
  asking: 'agent.helper_asking',
  retrying: 'agent.helper_retrying',
  failed: 'agent.helper_failed',
  capped: 'agent.helper_stopped',
  stopped: 'agent.helper_stopped',
  done: 'agent.helper_done',
};

/** The dress a helper's mark wears: a helper that waits on an answer or a retry wears the waiting one. */
export const HELPER_MARK: Record<HelperState, MarkDress> = {
  waiting: 'waiting', thinking: 'thinking', working: 'working', asking: 'waiting', retrying: 'waiting',
  failed: 'failed', capped: 'stopped', stopped: 'stopped', done: 'done',
};
