/* How a job stands on the stage: which form it takes and what it shows there. */
import { composerRoute, settledAs, type JobStopCause, type JobView, type SessionPhase } from '../../../agent/panel';
import type { I18nKey } from '../../../i18n/keys';
import { PHASE } from './phase';

/** The stage's forms: a plan to read before it is approved, the work in hand or held to be continued,
 *  a finished build, a job that ended unfinished, an answer in words, and a job whose changes were all taken back. */
type StageForm = 'plan' | 'work' | 'built' | 'ended' | 'answer' | 'rewound';

interface StageReading {
  form: StageForm;
  /** The job proceeds under its own power, so its tape crawls and its step in hand plays. */
  moving: boolean;
  /** The job stopped at its turn allowance with plan stages it never reached. */
  unreached: boolean;
  /** What the record says of a job something other than the user stopped. */
  stopNote?: I18nKey;
  /** The job ended with a question nobody answered. */
  lapsed: boolean;
  /** A rewind took some of the job's steps back and left the rest. */
  partly: boolean;
  /** The words the job closed on. */
  closing: string;
  /** The job has a process to open: steps, or reasoning. */
  hasProcess: boolean;
}

const STOP_NOTE: Record<JobStopCause, I18nKey> = {
  'map-left': 'agent.stage_map_left',
  'map-taken': 'agent.stopped_map_taken',
  'key-removed': 'agent.error_key_cleared',
  reload: 'agent.status_stopped_partway',
  refused: 'agent.stage_refused',
};

/** The plan the job proposed and nobody has answered yet. */
export function planAsked(job: JobView): JobView['asks'][number] | undefined {
  const ask = job.asks[job.asks.length - 1];
  return job.outcome === undefined && ask?.scope === 'plan' && ask.verdict === undefined && ask.stages ? ask : undefined;
}

/** Reads `job` for the stage. `phase` is the session's while the job is the one in hand; a settled or
 *  past job has none. */
export function stageReading(job: JobView, phase?: SessionPhase): StageReading {
  const settled = settledAs(job);
  const rewound = settled === 'rewound';
  // A job held where it stopped goes on with the words typed next; one that ended takes a new order.
  const held = phase !== undefined && composerRoute(phase) === 'resume-note';
  const form: StageForm = rewound ? 'rewound'
    : planAsked(job) ? 'plan'
      : settled === 'built' ? 'built'
        : settled !== undefined ? 'answer'
          : job.outcome !== undefined && !held ? 'ended' : 'work';
  return {
    form,
    moving: phase !== undefined && job.outcome === undefined && PHASE[phase].running,
    unreached: job.outcome === 'capped' && job.plan !== undefined && job.plan.doneCount < job.plan.stages.length,
    ...(job.stoppedBy ? { stopNote: STOP_NOTE[job.stoppedBy] } : {}),
    lapsed: job.outcome !== undefined && job.asks.some((ask) => ask.verdict === 'unanswered'),
    partly: !rewound && job.checkpoints.some((point) => point.rewound === true),
    closing: (job.summary ?? '').trim(),
    hasProcess: job.ops.length > 0 || (job.thought?.marks.length ?? 0) > 0,
  };
}
