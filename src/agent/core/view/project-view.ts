import type { SessionLog } from '../log';
import { turnCount } from '../loop/job/governor';
import { providerSaid } from '../errors';
import { eventsOf } from '../log';
import { PROTOCOL } from '../protocol';
import { sanitizeSuggestion } from '../loop/request/reply-suggestion';
import { undeliveredSteers } from '../loop/input/steering';
import { DROPPED_STOPS } from '../types';
import type { Part, SessionEvent } from '../types';
import { endedBelow, newJob, rewoundJob, settle, stamp, type JobBuilder } from './view-job';
import { commitTurn, fileAnswer, fileCheckpoint, fileContinuation, filePlan, fileQuestion, fileRefusal, fileResult, reachStage, rewindTo, type EventOf } from './view-job-fold';
import { callsRunning, foldedPhase, newPhaseFold, phaseStep, type PhaseFold } from '../phase/phase-fold';
import { PHASE_TRAITS } from '../phase/session-phase';
import { clockRuns, type JobView, type PanelView, type ProjectionFacts } from './view-types';

export type { AskRecord, JobView, OpRow, PanelView, ProjectionFacts, ThoughtTurn } from './view-types';
export type { OpenGate, SessionPhase } from '../phase/session-phase';
export { derivePhase } from '../phase/phase-fold';

/**
 * Projects the append-only log into the panel view. The forward fold builds job spans and tracks
 * session-wide markers; the phase comes from the same `phaseStep` fold `derivePhase` runs. Live
 * non-reasoning parts promote thinking or retrying to streaming after the fold.
 */
export function deriveView(
  log: SessionLog, opts?: { live?: readonly Part[]; facts?: ProjectionFacts; /** The job's turn allowance, where it is not the default. */ turns?: number },
): PanelView {
  const folded = foldOf(log, opts?.facts);
  const view = viewOf(folded, opts?.live, opts?.facts);
  // A caller outside the app works in calls: its job has no turn allowance to stand on.
  if (view.current && view.current.outside === undefined) {
    const { used, allowance } = turnCount(log, opts?.turns);
    // A turn lasts until its calls have returned; the next begins with the request after them.
    const n = used + (callsRunning(folded.fold) ? 0 : 1);
    view.turn = { n: Math.max(1, Math.min(n, allowance)), of: allowance };
  }
  return view;
}

/** The calls a held job still owes, as they stand when its view is built; nothing for a job not held. */
function owedBy(fold: PhaseFold): { owed?: ReadonlySet<string> } {
  return fold.hold && fold.openCalls ? { owed: new Set(fold.openCalls) } : {};
}

/** What the forward fold leaves: everything the view takes from the committed log. Read only. */
interface LogFold {
  jobs: JobView[];
  /** The seq of the event each of `jobs` last ended on: a job continued and ended again is another view. */
  endedAt: number[];
  currentJob: JobBuilder | undefined;
  fold: PhaseFold;
  suggestion: string | null;
  steers: { recalled: ReadonlySet<number>; steerBySeq: ReadonlyMap<number, string> };
  lastEventAt: number;
  queuedSteers: PanelView['queuedSteers'];
}

/** Each log's latest folds, one per facts value, valid while the log holds the same events: the log
 *  only grows, so its length and last event name its contents. `before` holds the folds of the
 *  prefix the log grew from. */
const folds = new WeakMap<SessionLog, {
  length: number; last: unknown; byFacts: Map<ProjectionFacts | undefined, LogFold>;
  before: Map<ProjectionFacts | undefined, LogFold> | undefined;
}>();

function foldOf(log: SessionLog, facts: ProjectionFacts | undefined): LogFold {
  const events = eventsOf(log);
  const last = events[events.length - 1];
  let entry = folds.get(log);
  if (!entry || entry.length !== events.length || entry.last !== last) {
    const grew = entry !== undefined && entry.length < events.length && events[entry.length - 1] === entry.last;
    entry = { length: events.length, last, byFacts: new Map(), before: grew ? entry!.byFacts : undefined };
    folds.set(log, entry);
  }
  const hit = entry.byFacts.get(facts);
  if (hit) return hit;
  const folded = foldLog(log, facts);
  const before = entry.before?.get(facts);
  if (before) keepSettled(folded, before);
  entry.byFacts.set(facts, folded);
  return folded;
}

/** What later events can still change of a settled job: how far it was rewound and where its own entries end. */
const rewindMark = (job: JobView): string => `${job.endUndoIndex}|${job.checkpoints.filter((c) => c.rewound).length}`;

/** A job settles from its own span of the log and the facts alone, and only a rewind, a later job
 *  that began below its end or a continuation that ended it again changes it afterwards, so a job
 *  the prefix's fold settled at the same event and nothing rewound since is the same job here: the
 *  earlier object stands in, and a reader that compares jobs by identity sees only the jobs that changed. */
function keepSettled(folded: LogFold, earlier: LogFold): void {
  const n = Math.min(folded.jobs.length, earlier.jobs.length);
  for (let i = 0; i < n; i++) {
    const was = earlier.jobs[i]!;
    const job = folded.jobs[i]!;
    if (job.orderSeq === was.orderSeq && folded.endedAt[i] === earlier.endedAt[i] && rewindMark(job) === rewindMark(was)) folded.jobs[i] = was;
  }
}

/** The current job's rows for calls the committed log registered, by fold: within one fold they
 *  read only the fold and its facts, so each frame of a live turn reuses them. */
const committedRows = new WeakMap<LogFold, Map<string, JobView['ops'][number]>>();

/** Swaps each committed call's freshly built row for the one this fold built first. A live part
 *  naming a committed call may still change its input, so that row is left as built. */
function keepCommittedRows(folded: LogFold, job: JobBuilder, ops: JobView['ops'], live: readonly Part[] | undefined): JobView['ops'] {
  let rows = committedRows.get(folded);
  if (!rows) { rows = new Map(); committedRows.set(folded, rows); }
  const liveCalls = new Set<string>();
  for (const p of live ?? []) if (p.kind === 'tool') liveCalls.add(p.callId);
  return ops.map((row) => {
    if (!job.names.has(row.callId) || liveCalls.has(row.callId)) return row;
    const kept = rows.get(row.callId);
    if (kept) return kept;
    rows.set(row.callId, row);
    return row;
  });
}

/** The fold while it runs: what `LogFold` keeps as the events so far leave it, and what only the fold reads. */
interface FoldState {
  jobs: JobView[];
  endedAt: number[];
  currentJob: JobBuilder | undefined;
  /** The last of `jobs` while a later event may still reopen it or end it again: a job at its turn
   *  allowance or stopped on an incident. */
  resting: JobBuilder | undefined;
  fold: PhaseFold;
  /** Reply suggestions survive settlement and clear when the next order starts. */
  suggestion: string | null;
  steers: { recalled: Set<number>; steerBySeq: Map<number, string> };
  lastEventAt: number;
  facts: ProjectionFacts | undefined;
}

function foldLog(log: SessionLog, facts: ProjectionFacts | undefined): LogFold {
  const s: FoldState = {
    jobs: [], endedAt: [], currentJob: undefined, resting: undefined, fold: newPhaseFold(), suggestion: null,
    steers: { recalled: new Set(), steerBySeq: new Map() }, lastEventAt: 0, facts,
  };
  for (const e of eventsOf(log)) foldEvent(s, e);
  const { jobs, endedAt, currentJob, fold, suggestion, steers, lastEventAt } = s;
  return { jobs, endedAt, currentJob, fold, suggestion, steers, lastEventAt, queuedSteers: undeliveredSteers(log) };
}

/** Whether `e` closes a stretch a caller outside the app left its job waiting through: the job's end, or the turn
 *  with no call that ends it. Such a caller works while it calls, so the quiet its job closes on is not worked. */
function quietClose(job: { outside?: string }, e: SessionEvent): boolean {
  if (job.outside === undefined) return false;
  return e.kind === 'jobEnd' || (e.kind === 'assistant' && !e.parts.some((part) => part.kind === 'tool'));
}

/** Applies one event to the fold: the phase first, then the time worked, then what the event says of its job. */
function foldEvent(s: FoldState, e: SessionEvent): void {
  // Turn spans begin at the preceding log event because stream deltas carry no timestamps.
  const sinceAt = s.lastEventAt;
  s.lastEventAt = e.at;
  const wasHeld = s.fold.hold !== undefined;
  const phaseBefore = foldedPhase(s.fold);
  const openBefore = s.fold.openGates;
  phaseStep(s.fold, e);
  const job = s.currentJob;
  // The stretch an event closes was worked where the job's clock ran through it. One closed by a
  // hold is left out: a hold written on a later visit may follow the work by any length of time.
  if (job && e.kind !== 'order' && clockRuns(phaseBefore) && foldedPhase(s.fold) !== 'stopped' && !quietClose(job, e)) {
    job.workedMs += Math.max(0, e.at - sinceAt);
  }
  switch (e.kind) {
    case 'order':
      seatOrder(s, e);
      break;
    case 'assistant':
      if (job) {
        commitTurn(job, e, sinceAt);
        const reply = suggestedIn(e);
        if (reply !== undefined) s.suggestion = reply;
      }
      break;
    case 'toolResult':
      if (job) fileResult(job, e);
      break;
    case 'steer':
      s.steers.steerBySeq.set(e.seq, e.text);
      break;
    case 'steerDelivered':
      if (job && s.steers.steerBySeq.has(e.steerSeq)) job.steerNoteSeqs.push(e.steerSeq);
      break;
    case 'steerRecalled':
      s.steers.recalled.add(e.steerSeq);
      break;
    case 'noteRefused':
      // A refused note leaves the queue like a recalled one.
      if (e.steerSeq !== undefined) s.steers.recalled.add(e.steerSeq);
      if (job) fileRefusal(job, e);
      break;
    case 'gateAsked':
      if (job) fileQuestion(job, e);
      break;
    case 'gateAnswered':
      // An answer to a question that was no longer open changes nothing.
      if (job && openBefore.some((gate) => gate.gateId === e.gateId)) fileAnswer(job, e);
      break;
    case 'plan':
      if (job) filePlan(job, e);
      break;
    case 'stage':
      if (job) reachStage(job, e);
      break;
    case 'checkpoint':
      if (job) {
        endEarlierBelow(s, job, e.undoIndex);
        fileCheckpoint(job, e);
      }
      break;
    case 'resumed':
      continueJob(s, wasHeld);
      break;
    case 'pauseRequested':
    case 'paused':
    case 'retry':
      break; // phase markers only, read by `phaseStep`
    case 'systemNote':
      // A note that the order's pictures are no longer sent is told under the order; a picture the check
      // did not pass leaves the record. Every other loop-authored nudge marks the job as damped for the UI summary.
      if (job && e.note === 'picture-shed') job.picturesUnsent = 'size';
      else if (job && e.note === 'picture-blocked') { job.picturesUnsent = 'check'; delete job.pictures; }
      else if (job) stamp(job, 'damper');
      break;
    case 'compaction':
      if (job) stamp(job, 'compaction');
      break;
    case 'incident':
      restOnIncident(s, e);
      break;
    case 'replySuggested':
      suggestFor(s, e);
      break;
    case 'jobEnd':
      endJob(s, e);
      break;
    case 'rewound':
      rewind(s, e);
      break;
    case 'annotationsLayer':
      break;
    default: {
      // Exhaustiveness guard: a new SessionEvent kind must be handled above, not silently
      // dropped here as a no-op.
      const _exhaustive: never = e;
      void _exhaustive;
    }
  }
}

/** The reply a committed turn suggests, null where it suggests one that cannot be shown, or
 *  undefined where it suggests none. A dropped turn's may be incomplete and is not offered. */
function suggestedIn(e: EventOf<'assistant'>): string | null | undefined {
  if (DROPPED_STOPS.has(e.stop)) return undefined;
  let reply: string | null | undefined;
  for (const p of e.parts) if (p.kind === 'tool' && p.name === PROTOCOL.reply) reply = sanitizeSuggestion(p.input.reply);
  return reply;
}

/** An order seats a new job, over any span that never ended; it carries no suggestion of its own yet. */
function seatOrder(s: FoldState, e: EventOf<'order'>): void {
  s.currentJob = newJob(e);
  s.resting = undefined;
  s.suggestion = null;
}

/** A continuation takes the held job back into the seat as the job it was, where it rested among
 *  `jobs`, and marks the job in the seat as continued. */
function continueJob(s: FoldState, wasHeld: boolean): void {
  if (!s.currentJob && s.resting && wasHeld) {
    s.jobs.pop();
    s.endedAt.pop();
    s.currentJob = s.resting;
    s.resting = undefined;
    delete s.currentJob.incident;
  }
  if (s.currentJob) fileContinuation(s.currentJob, wasHeld);
}

/** An incident settles the seated job among `jobs` and leaves its builder resting. */
function restOnIncident(s: FoldState, e: EventOf<'incident'>): void {
  const job = s.currentJob;
  if (!job) return;
  const said = providerSaid(e.error);
  job.incident = { cls: e.error.cls, ...(said !== undefined ? { said } : {}), ...(e.on ? { on: e.on } : {}) };
  s.jobs.push(settle(job, { outcome: 'incident' }, s.steers, { facts: s.facts, ...owedBy(s.fold) }));
  s.endedAt.push(e.seq);
  s.resting = job;
  s.currentJob = undefined;
}

/** A job's end settles the seated job, or settles the resting job again in place of the end it
 *  rested on. One that ends at its allowance or on an incident rests. */
function endJob(s: FoldState, e: EventOf<'jobEnd'>): void {
  const job = s.currentJob ?? s.resting;
  if (!job) return;
  if (e.outcome !== 'incident') delete job.incident;
  const at = s.currentJob ? s.jobs.length : s.jobs.length - 1;
  s.jobs[at] = settle(
    job, { outcome: e.outcome, summary: e.summary, question: e.question, undoIndex: e.undoIndex, stoppedBy: e.stoppedBy },
    s.steers, { facts: s.facts, ...owedBy(s.fold) },
  );
  s.endedAt[at] = e.seq;
  s.resting = e.outcome === 'capped' || e.outcome === 'incident' ? job : undefined;
  s.currentJob = undefined;
}

/** A reply suggested after settlement is kept only for the latest job, done on a question, while no job is seated. */
function suggestFor(s: FoldState, e: EventOf<'replySuggested'>): void {
  const last = s.jobs[s.jobs.length - 1];
  if (!s.currentJob && last?.orderSeq === e.orderSeq && last.outcome === 'done' && last.question) {
    s.suggestion = sanitizeSuggestion(e.reply);
  }
}

/** At `job`'s first checkpoint, every earlier job of its map whose own entries reached above it
 *  ends below it: a job that begins below an earlier job's end stands on entries that replaced
 *  that job's own, whatever took them off. */
function endEarlierBelow(s: FoldState, job: JobBuilder, undoIndex: number): void {
  if (job.checkpoints.length > 0 || job.mapId === undefined) return;
  s.jobs.forEach((earlier, i) => {
    if (earlier.mapId === job.mapId && earlier.endUndoIndex !== undefined && earlier.endUndoIndex > undoIndex) {
      s.jobs[i] = endedBelow(earlier, undoIndex);
    }
  });
}

/** A recorded rewind of one job, wherever it stands: seated, resting held with its builder kept
 *  for a continuation, or settled. */
function rewind(s: FoldState, e: EventOf<'rewound'>): void {
  for (const builder of [s.currentJob, s.resting]) {
    if (builder?.orderSeq === e.orderSeq) rewindTo(builder, e.undoIndex);
  }
  if (s.currentJob?.orderSeq !== e.orderSeq) {
    const at = s.jobs.findIndex((job) => job.orderSeq === e.orderSeq);
    if (at >= 0) s.jobs[at] = rewoundJob(s.jobs[at]!, e.undoIndex);
  }
}

/** The view of a fold with the uncommitted live turn on top; the fold itself is left as it was. */
function viewOf(folded: LogFold, live: readonly Part[] | undefined, facts: ProjectionFacts | undefined): PanelView {
  const { jobs, currentJob, fold, suggestion, steers, lastEventAt, queuedSteers } = folded;
  let phase = foldedPhase(fold);
  const { openGates, openRetry } = fold;

  // Words or a call arriving from the provider read as streaming; reasoning alone keeps the prior phase.
  if ((phase === 'thinking' || phase === 'retrying') && live?.some((p) => p.kind !== 'reasoning')) phase = 'streaming';

  const view: PanelView = { phase, jobs, queuedSteers, suggestion, lastEventAt };
  if (fold.hold) view.held = fold.hold;
  if (currentJob) {
    const current = settle(currentJob, undefined, steers, { live, facts, ...owedBy(fold) });
    current.ops = keepCommittedRows(folded, currentJob, current.ops, live);
    // A caller outside the app has no step in hand while its next call is awaited, so its clock rests there.
    const awaitsCaller = currentJob.outside !== undefined && PHASE_TRAITS[foldedPhase(fold)].awaitingStream;
    if (clockRuns(foldedPhase(fold)) && !awaitsCaller) current.worked = { ...current.worked, since: lastEventAt };
    view.current = current;
  }
  // Publish the open questions only while the running loop can receive their answers.
  if (phase === 'gated') view.gates = openGates;
  // Publish retry timing only while backoff is the session's active phase.
  if (openRetry && phase === 'retrying') {
    view.retry = { attempt: openRetry.attempt, cls: openRetry.cls, delayMs: openRetry.delayMs, since: openRetry.at };
  }
  return view;
}
