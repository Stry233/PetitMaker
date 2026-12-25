/** What each event of a job's span files on its builder, one transition per concern of `deriveView`'s fold. */
import { answerSource } from '../loop/input/gates';
import { PROTOCOL } from '../protocol';
import { onlyRead, retainedWrite } from '../tool-result';
import { parseStages, stageProgress } from '../types';
import type { SessionEvent } from '../types';
import { fileChange, GATE_VERDICT, markChars, saidIn, stamp, takenBack, thoughtOf, thoughtTextOf, undoChanges, type JobBuilder } from './view-job';
import type { AskRecord, JobView } from './view-types';

/** The session event of kind `K`. */
export type EventOf<K extends SessionEvent['kind']> = Extract<SessionEvent, { kind: K }>;

/** Registers a call the job has not seen, in first-appearance order, under the stage being worked. */
function registerCall(job: JobBuilder, callId: string, name: string): void {
  if (job.names.has(callId)) return;
  job.names.set(callId, name);
  job.callOrder.push(callId);
  job.stageByCall.set(callId, job.stageAt);
}

/** A committed turn: its calls, the stages a plan call proposes, what it said and what it thought.
 *  `sinceAt` is the time of the event before it, where the turn's span begins. */
export function commitTurn(job: JobBuilder, e: EventOf<'assistant'>, sinceAt: number): void {
  // An order the app's own check refused was never sent, and a picture that failed the check is not shown.
  if (e.local) delete job.pictures;
  // The job moves again, so what it lays above a rewind's watermark is its own once more.
  delete job.rewoundTo;
  // Position the thought mark before this turn's tool rows are registered.
  const beforeIndex = job.callOrder.length;
  for (const p of e.parts) {
    if (p.kind !== 'tool') continue;
    if (p.argsDone && p.rawInput === undefined) job.inputs.set(p.callId, p.input);
    registerCall(job, p.callId, p.name);
    if (p.name === PROTOCOL.plan) {
      const stages = parseStages(p.input.stages);
      if (stages) job.planStagesByCall.set(p.callId, stages);
    }
  }
  const said = saidIn(e.parts);
  if (said) job.says = said.text;
  // Reasoning totals include stopped turns because their work was observed.
  const thought = thoughtOf(e.parts);
  if (thought > 0) {
    job.thoughtChars += thought;
    job.thoughtTurns += 1;
    const text = thoughtTextOf(e.parts);
    job.thoughtMarks.push({
      seq: e.seq,
      at: job.workedMs,
      ms: sinceAt > 0 ? Math.max(0, e.at - sinceAt) : 0,
      chars: text !== undefined ? markChars(e.parts, text) : thought,
      beforeIndex,
      ...(text !== undefined ? { text } : {}),
    });
  }
}

/** A call's result: where it stands among the job's checkpoints and changes, whether it makes the
 *  job a build, and the skill it loaded. */
export function fileResult(job: JobBuilder, e: EventOf<'toolResult'>): void {
  job.results.set(e.callId, e);
  job.pendingGateCallIds.delete(e.callId);
  if (job.checkpoints.length > 0) job.checkpointByCall.set(e.callId, job.checkpoints.length - 1);
  fileChange(job, e);
  registerCall(job, e.callId, e.name);
  // Only an explicit write stamp classifies the job as a build; older records omit it, and a
  // step of several calls that only looked at the map is no build either.
  if (e.write === true && !onlyRead(e)) {
    job.writeIssued = true;
    if (retainedWrite(e)) job.writeApplied = true;
  }
  const loadedSkill = e.detail?.skill;
  if (loadedSkill && !e.isError) {
    job.skills = [...job.skills.filter((skill) => skill.name !== loadedSkill.name), loadedSkill];
  }
  if (e.detail?.damper) stamp(job, 'damper');
}

/** A question put to the user: its record, and for a question about a call, that the call waits on it. */
export function fileQuestion(job: JobBuilder, e: EventOf<'gateAsked'>): void {
  const ask: AskRecord = { gateId: e.gateId, scope: e.scope, summary: e.summary };
  if (e.quickAnswers && e.quickAnswers.length > 0) ask.quickAnswers = e.quickAnswers;
  if (e.options && e.options.length > 0) ask.options = e.options;
  if (e.offersRest) ask.offersRest = true;
  if (e.call) ask.call = e.call;
  if (e.callId !== undefined) {
    ask.callId = e.callId;
    const stages = job.planStagesByCall.get(e.callId);
    if (e.scope === 'plan' && stages) ask.stages = stages;
  }
  job.asks.push(ask);
  if (e.scope === 'tool' && e.callId !== undefined) {
    // A question about a call inside a step leaves the step's own standing to its result.
    if (!e.call) job.gateIdToCallId.set(e.gateId, e.callId);
    job.pendingGateCallIds.add(e.callId);
    // A tool gate implies an issued write even when the user skips it before execution.
    job.writeIssued = true;
  }
}

/** The answer to a question that was open: its verdict on the record, and how its call stands. */
export function fileAnswer(job: JobBuilder, e: EventOf<'gateAnswered'>): void {
  const ask = job.asks.find((a) => a.gateId === e.gateId);
  if (ask) {
    ask.verdict = GATE_VERDICT[e.answer];
    if (e.words !== undefined) {
      ask.words = e.words;
      const source = answerSource(ask, e.words);
      ask.answeredBy = source.by;
      if (source.by === 'option') ask.picked = source.picked;
    }
  }
  if (ask?.call && ask.callId !== undefined) job.pendingGateCallIds.delete(ask.callId);
  const callId = job.gateIdToCallId.get(e.gateId);
  if (callId !== undefined) {
    job.pendingGateCallIds.delete(callId);
    if (e.answer === 'skip') job.skippedCallIds.add(callId);
    if (e.answer === 'words') job.wordsCallIds.add(callId);
  }
}

/** A note or typed answer the content check refused: the line shown for it, and a refused typed
 *  answer reads as a skip of its question. */
export function fileRefusal(job: JobBuilder, e: EventOf<'noteRefused'>): void {
  job.refusals.push(e.reply);
  const ask = e.gateId !== undefined ? job.asks.find((a) => a.gateId === e.gateId) : undefined;
  if (ask) {
    ask.verdict = GATE_VERDICT.skip;
    delete ask.words;
    delete ask.answeredBy;
    delete ask.picked;
  }
  const callId = e.gateId !== undefined ? job.gateIdToCallId.get(e.gateId) : undefined;
  if (callId !== undefined) {
    job.wordsCallIds.delete(callId);
    job.skippedCallIds.add(callId);
  }
}

type Plan = NonNullable<JobView['plan']>;

/** `plan` with its progress at stage index `index`, as a `stage` event or a rewind to that stage leaves it. */
function planAt(plan: Plan, index: number): Plan {
  const { done, current } = stageProgress(index, plan.stages.length);
  return { ...plan, currentIndex: current, doneCount: done };
}

/** An accepted plan: it stands at its first stage, whatever the plan before it had reached. */
export function filePlan(job: JobBuilder, e: EventOf<'plan'>): void {
  job.plan = { stages: e.stages, currentIndex: 0, doneCount: 0, revision: e.revision };
  job.stageAt = 0;
}

/** Progress through the plan; a job with no plan has none. */
export function reachStage(job: JobBuilder, e: EventOf<'stage'>): void {
  if (!job.plan) return;
  job.plan = planAt(job.plan, e.index);
  job.stageAt = Math.max(job.stageAt, job.plan.currentIndex);
}

/** An undo watermark, and the stage it opens where it names one. */
export function fileCheckpoint(job: JobBuilder, e: EventOf<'checkpoint'>): void {
  const row: JobView['checkpoints'][number] = { undoIndex: e.undoIndex, label: e.label };
  if (e.stageIndex !== undefined) {
    row.stageIndex = e.stageIndex;
    job.stageAt = Math.max(job.stageAt, e.stageIndex);
  }
  // A stage built again after a rewind stands on its new checkpoint, which can be rewound in turn.
  const rebuilt = e.stageIndex === undefined ? -1
    : job.checkpoints.findIndex((c) => c.rewound === true && c.stageIndex === e.stageIndex);
  if (rebuilt >= 0) job.checkpoints = job.checkpoints.map((c, i) => (i === rebuilt ? row : c));
  else job.checkpoints.push(row);
}

/** A recorded rewind of the map to undo depth `undoIndex`: the job's changes and checkpoints from
 *  there on are taken back, and its plan stands again at the earliest stage the rewind took back. */
export function rewindTo(job: JobBuilder, undoIndex: number): void {
  undoChanges(job, undoIndex);
  job.checkpoints = takenBack(job.checkpoints, undoIndex);
  job.rewoundTo = undoIndex;
  const back = job.checkpoints.flatMap((c) => (c.rewound === true && c.stageIndex !== undefined ? [c.stageIndex] : []));
  if (job.plan && back.length > 0) {
    job.plan = planAt(job.plan, Math.min(...back));
    job.stageAt = job.plan.currentIndex;
  }
}

/** A continuation of the job. Where it was held, the questions the hold left open are judged
 *  again: each is asked anew where still owed. */
export function fileContinuation(job: JobBuilder, wasHeld: boolean): void {
  if (wasHeld) {
    job.asks = job.asks.filter((ask) => ask.verdict !== undefined);
    job.pendingGateCallIds.clear();
  }
  stamp(job, 'interrupted');
}
