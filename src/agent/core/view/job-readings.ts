/**
 * What the panel reads off the projected jobs: which job is owed, offered, opened or settled as a
 * card and which incident stands, the job's counts and its history by step, and the take-back rules. A take-back pops every
 * undo entry above its watermark, later manual edits or jobs included; taking a whole job back
 * rewinds to its first checkpoint. A job reads as rewound by the rewinds its record holds, never by
 * where the undo depth stands. `takeBackStanding` is the one answer to whether a take-back may run:
 * the verbs refuse by it and the cards draw it.
 */
import type { ErrorClass, FailedOn, JobOutcome } from '../types';
import { BETWEEN_EVENT_IDLE_MS } from '../loop/stream/stream-idle';
import { PHASE_TRAITS } from '../phase/session-phase';
import type { JobView, OpRow, PanelView } from './view-types';

/** Outcomes a job keeps the stage with once it has ended. */
const CARDED: ReadonlySet<JobOutcome> = new Set<JobOutcome>(['done', 'capped', 'aborted', 'incident']);

/** A job whose product is words rather than map edits. */
export function isAnswerJob(job: JobView): boolean {
  return job.kind === 'answer' || job.kind === 'quiet';
}

/** How a job that ended reads: its changes all taken back, an answer in words, nothing said, or a
 *  build. Undefined for a job that did not finish and was not rewound. */
export type SettledAs = 'rewound' | 'answer' | 'quiet' | 'built';

export function settledAs(job: JobView): SettledAs | undefined {
  if (isRewound(job)) return 'rewound';
  if (job.outcome !== 'done') return undefined;
  return job.kind === 'answer' || job.kind === 'quiet' ? job.kind : 'built';
}

/** The newest settled job, which stands until the next order, unless a held offer of the same job
 *  replaces it. */
function terminal(view: PanelView, held?: JobView): JobView | null {
  if (view.current) return null;
  const job = view.jobs[view.jobs.length - 1];
  if (!job || job.outcome === undefined || !CARDED.has(job.outcome)) return null;
  if (held !== undefined && job === held) return null;
  return job;
}

/** The standing incident: its class, its job (-1 stands for an incident with no job) and the
 *  connection it failed on where its record kept one. */
export function trouble(view: PanelView): { cls: ErrorClass; seq: number; on?: FailedOn } | null {
  if (view.phase !== 'incident' && view.phase !== 'failed') return null;
  const last = view.jobs[view.jobs.length - 1];
  return { cls: last?.errorCls ?? 'unknown', seq: last?.orderSeq ?? -1, ...(last?.failedOn ? { on: last.failedOn } : {}) };
}

/** Whether the key went missing under a job that needed it: keyless while the job is in flight,
 *  held because the key's removal stopped it, or stopped on an authentication incident. A job the
 *  user had already stopped is not such a job, and neither is one a caller outside the app works. */
export function keyGone(view: PanelView, connected: boolean, cls: ErrorClass | undefined): boolean {
  if (connected) return false;
  // A job a caller outside the app works runs on no key.
  if ((view.current ?? view.jobs[view.jobs.length - 1])?.outside !== undefined) return false;
  if (view.phase === 'incident') return cls === 'auth';
  return PHASE_TRAITS[view.phase].inFlight || view.held?.by === 'key-removed';
}

/** Why taking `job` back may not rewind this map: a map file brought it from another browser, it
 *  ran on another map, or on one of unknown identity. */
export function rewindBlock(
  job: Pick<JobView, 'orderSeq' | 'carried'>, otherMap?: ReadonlySet<number>, unknownMap?: ReadonlySet<number>,
): 'from-file' | 'other-map' | 'unknown-map' | undefined {
  if (job.carried) return 'from-file';
  return otherMap?.has(job.orderSeq) === true ? 'other-map' : unknownMap?.has(job.orderSeq) === true ? 'unknown-map' : undefined;
}

export interface StandingInputs {
  view: PanelView;
  connected: boolean;
  /** The past record the panel opened in place of the session, by its order seq. */
  openedSeq: number | null;
  cleared: ReadonlySet<number>;
  otherMap?: ReadonlySet<number>;
  unknownMap?: ReadonlySet<number>;
  /** The session is an untouched restoration. */
  restored: boolean;
}

/** Where each job of the session stands. */
export interface JobStanding {
  /** The current job, or the newest settled one when the seat is empty. */
  owedJob?: JobView;
  /** A keyless session keeps the job its key went missing under, and that job's repair, in view. */
  keyCleared: boolean;
  incident: ReturnType<typeof trouble>;
  /** A restored job offered for continuation, or a key-cleared job offered for repair. */
  offered?: JobView;
  /** An opened past record replacing the session. */
  opened?: JobView;
  /** The newest settled job, standing in place of a job in hand. */
  settled: JobView | null;
  /** The history, without the settled job, the offer and what was cleared. */
  past: readonly JobView[];
}

export function jobStanding(input: StandingInputs): JobStanding {
  const { view, connected, cleared } = input;
  const owedJob = view.current ?? view.jobs[view.jobs.length - 1];
  const keyCleared = owedJob !== undefined && keyGone(view, connected, owedJob.errorCls);
  const incident = trouble(view);
  const offered = keyCleared
    ? (PHASE_TRAITS[view.phase].atRest ? owedJob : undefined)
    : input.restored && view.phase === 'stopped' ? view.current : undefined;
  const opened = input.openedSeq === null || view.current ? undefined : view.jobs.find((job) => job.orderSeq === input.openedSeq);
  const settled = opened ? null : terminal(view, offered);
  const past = view.jobs.filter((job) => job !== settled && job !== offered && !cleared.has(job.orderSeq));
  return {
    ...(owedJob ? { owedJob } : {}),
    keyCleared,
    incident,
    ...(offered ? { offered } : {}),
    ...(opened ? { opened } : {}),
    settled,
    past,
  };
}

/** What a set of operations amounted to: the cells and objects their tool results report changed,
 *  and how many of them the executor classified as reads. */
interface OpTotals { cells: number; objects: number; reads: number }

function totalsOf(ops: readonly OpRow[]): OpTotals {
  const totals: OpTotals = { cells: 0, objects: 0, reads: 0 };
  for (const op of ops) {
    totals.cells += op.detail?.cells ?? 0;
    totals.objects += op.detail?.objects ?? 0;
    if (op.isRead) totals.reads += 1;
  }
  return totals;
}

/** Cells and objects changed, as reported by the job's tool results. */
export function editCount(job: JobView): number {
  const { cells, objects } = totalsOf(job.ops);
  return cells + objects;
}

/** Operations the executor classified as reads. */
export function readCount(job: JobView): number {
  return totalsOf(job.ops).reads;
}

/** Whether the whole of `job` was rewound: a recorded rewind took its first checkpoint back. */
export function isRewound(job: Pick<JobView, 'checkpoints'>): boolean {
  return job.checkpoints[0]?.rewound === true;
}

/** Whether rewinding the map to `undoIndex` takes back work `job` still has on it: the job reaches
 *  above that depth, by its end where the record holds one and else by its last checkpoint. */
export function rewindReaches(job: Pick<JobView, 'checkpoints' | 'endUndoIndex'>, undoIndex: number): boolean {
  const last = job.checkpoints[job.checkpoints.length - 1];
  if (!last || isRewound(job)) return false;
  return (job.endUndoIndex ?? last.undoIndex + 1) > undoIndex;
}

/** What one take-back press would cost, in undo entries. */
export interface RollbackCost {
  /** Every entry the press pops. */
  steps: number;
  /**
   * How many of those the job did not make: the user's own work, laid while the job worked or
   * after it, or a later job's. Absent means unknowable, never zero.
   */
  mine?: number;
}

/** Whose each entry of the open map's undo history is, oldest first (`TakeBackFacts.byHand`), and
 *  whether the job has yet to end. */
interface StepAuthors { byHand: readonly (boolean | undefined)[]; open: boolean }

/**
 * What popping to `watermark` would cost, or null where the live depth is unknown (no map open, a
 * caller that reads none) and the panel therefore has no number to state.
 *
 * `jobTop` is where the job's own entries end (`JobView.endUndoIndex`): every entry above it is
 * someone else's, and below it the ones `authors` knows were made by hand. A job that has not ended
 * records no end and has no later job above it, so its part is the hand entries alone, stated only
 * where the history says whose each entry is; an ended job whose record kept no end states none.
 */
export function rollbackCost(
  watermark: number,
  depth: number | undefined,
  jobTop?: number,
  authors?: StepAuthors,
): RollbackCost | null {
  if (depth === undefined) return null;
  const steps = Math.max(0, depth - watermark);
  const later = jobTop === undefined ? 0 : Math.max(0, depth - Math.max(jobTop, watermark));
  const during = authors?.byHand.slice(watermark, depth - later);
  if (jobTop === undefined) {
    if (!authors?.open || !during || during.some((by) => by === undefined)) return { steps };
    return { steps, mine: during.filter((by) => by).length };
  }
  return { steps, mine: later + (during?.filter((by) => by === true).length ?? 0) };
}

/** Whether a press aimed at `watermark` would take anything off the map at all. A rewind that pops
 *  nothing is not a take-back, and offering one is a control that does nothing. */
function rollbackReaches(watermark: number, depth: number | undefined): boolean {
  return depth === undefined || depth > watermark;
}

/** The live facts a take-back is read against. */
export interface TakeBackFacts {
  /** A job is in flight, writing the undo stack a take-back would pop. */
  running: boolean;
  /** The open map's undo depth; absent where no map is open or the reader holds none. */
  undoDepth?: number;
  /** Whose each entry of the open map's undo history is, oldest first: true for one made by hand,
   *  false for one of the assistant's, undefined for one the history keeps no author of (as one a
   *  saved history brought). Absent where the reader holds none. */
  byHand?: readonly (boolean | undefined)[];
  /** Records made on another map, by order seq. */
  otherMap?: ReadonlySet<number>;
  /** Records whose map cannot be told, by order seq. */
  unknownMap?: ReadonlySet<number>;
}

/**
 * Why a take-back may not run. A record a map file brought, one of another map or one of none it
 * can name never rewinds this one; `nothing` is a job with no such checkpoint, a checkpoint a rewind already took back, or a
 * press that would take none of the job's own entries off; `busy` stands only over a take-back that
 * could otherwise run, and lifts when the job holds or ends.
 */
type TakeBackRefusal = 'from-file' | 'other-map' | 'unknown-map' | 'nothing' | 'busy';

/** Where a take-back rewinds to and what it costs, or why it is refused. */
export type TakeBackStanding =
  | { at: number; cost: RollbackCost | null; refused?: undefined }
  | { refused: TakeBackRefusal };

/**
 * How taking `job` back stands: the whole of it (`'whole'`, to its first checkpoint) or back to the
 * checkpoint at index `to`. The cost prices what the job did not make against where its own entries
 * end and against whose each entry is; a job that has not ended records no end.
 */
export function takeBackStanding(job: JobView, to: number | 'whole', facts: TakeBackFacts): TakeBackStanding {
  const blocked = rewindBlock(job, facts.otherMap, facts.unknownMap);
  if (blocked) return { refused: blocked };
  const point = job.checkpoints[to === 'whole' ? 0 : to];
  if (!point || point.rewound === true || !rollbackReaches(point.undoIndex, facts.undoDepth)) return { refused: 'nothing' };
  const at = point.undoIndex;
  if (job.endUndoIndex !== undefined && job.endUndoIndex <= at) return { refused: 'nothing' };
  if (facts.running) return { refused: 'busy' };
  const authors = facts.byHand ? { byHand: facts.byHand, open: job.outcome === undefined } : undefined;
  return { at, cost: rollbackCost(at, facts.undoDepth, job.endUndoIndex, authors) };
}

/** The time `job` has worked by `now`, in ms: what its log records, and the stretch since its last
 *  event while its clock runs. */
export function timeWorked(job: JobView, now: number): number {
  const { ms, since } = job.worked;
  return since === undefined ? ms : ms + Math.max(0, now - since);
}

/** How long a caller outside the app may leave its job without a call before the job ends as done, in ms: as long
 *  as the loop lets a model's stream stay silent. */
export const CALLER_QUIET_MS = BETWEEN_EVENT_IDLE_MS;

/** How long the job in hand has waited for the next call of the caller outside the app that works it, in ms; null
 *  for any other job, and while a call is in hand or a question is open. */
export function callerQuiet(view: Pick<PanelView, 'phase' | 'current' | 'lastEventAt'>, now: number): number | null {
  if (view.current?.outside === undefined || !PHASE_TRAITS[view.phase].awaitingStream) return null;
  return Math.max(0, now - view.lastEventAt);
}
