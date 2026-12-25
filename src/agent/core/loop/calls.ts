/**
 * Runs one assistant turn's tool calls in order: gates them, answers `update_plan` itself, executes
 * the rest through the tool executor, paces consecutive writes, and resumes calls a reload left
 * pending.
 */
import { parseQuestions } from './input/ask';
import { askGate, awaitGate, mayAsk, offersRest, shouldGate, shouldGatePlan } from './input/gates';
import { hasLandedWrite, planProgress, repeatedFailure, revertCount, verbatimFailures } from './job/governor';
import {
  askAnswered, askMalformed, askRefused, helperInterrupted, nestedCut, nestedDeclined, nestedStopped, planMalformed, planProgressRefusal, planProgressResult,
  planRequired, planRevisionLimit, planSet, reissueMessage, repeatRefusal, replyNoted, revertNudge, stepInterrupted, toolCrashed, verbatimRetryNudge,
} from './request/nudges';
import { loopNoteResult } from '../tool-result';
import { append, type SessionLog } from '../log';
import { PROTOCOL } from '../protocol';
import {
  allows, MAP_LEFT, MAP_TAKEN, parseStages,
  type JobOutcome, type JobStopCause, type NestedAdmission, type NestedCallRef, type Part, type ToolPart, type ToolResultDetail, type TurnError,
} from '../types';
import { createSkippableSleeper } from './stream/skippable-sleep';
import { gateLevelOf, holdsForPlan, writesMap } from '../tool-facts';
import {
  type AssistantEvent, answerRefused, deriveBadCallIds, jobEvents, eventsAfter, heldMidTurn, standingJobEvents, existingGateId, hasAsked, hasJobCheckpoint,
  hasPlanEvent, isCallResolved, planOwed, putQuestions, restApproved,
} from './job/job-reads';
import type { ExecutedResult, LoopDeps } from './loop';

/** `incident` when a call's result halted the job, its incident already filed. */
type ReissueSignal = 'continue' | 'aborted' | 'incident';

/**
 * The calls that work in many steps (a hand-over, a step that makes calls of its own) and have
 * started, per log this session has run: one a stop held back before it started runs when the job is
 * continued, and one that had started is never run again from its beginning. A log restored after a
 * reload has no entry, so every such call left unresolved in it counts as started.
 */
const begun = new WeakMap<SessionLog, Set<string>>();

/** Whether a call of the named tool leaves partial work that a second run would repeat. */
function worksInSteps(deps: LoopDeps, name: string): boolean {
  return name === PROTOCOL.delegate || deps.executor.facts.nests?.(name) === true;
}

export function isToolPart(p: Part): p is ToolPart { return p.kind === 'tool'; }

/** Records an undo watermark for each stage the plan has entered. */
export function syncStageCheckpoints(log: SessionLog, deps: LoopDeps): void {
  if (!hasPlanEvent(log)) return;
  const stageCount = planProgress(log)?.stageCount ?? 0;
  const events = standingJobEvents(log);
  const done = new Set<number>();
  for (const e of events) {
    if (e.kind === 'checkpoint' && e.stageIndex !== undefined) done.add(e.stageIndex);
  }
  for (const e of events) {
    if (e.kind === 'stage' && e.index < stageCount && !done.has(e.index)) {
      append(log, { kind: 'checkpoint', undoIndex: deps.undoStackSize(), label: 'stage', stageIndex: e.index });
      done.add(e.index);
    }
  }
}

/** Appends a `stage` event; the loop picks it up as a checkpoint at the next step boundary. */
function advanceStage(log: SessionLog, index: number): void {
  append(log, { kind: 'stage', index });
}

/** Ends a job and records the upper undo boundary used by its take-back action. */
export function endJob(
  log: SessionLog,
  deps: LoopDeps,
  end: { outcome: JobOutcome; summary?: string; question?: true; stoppedBy?: JobStopCause },
): void {
  append(log, { kind: 'jobEnd', ...end, undoIndex: deps.undoStackSize() });
}

const STOP_CAUSES: ReadonlySet<unknown> = new Set<JobStopCause>([MAP_LEFT, MAP_TAKEN, 'reload', 'key-removed']);

/** What stopped the job, read off the reason its signal was aborted with; undefined for the user. */
export function stopCause(signal: AbortSignal): JobStopCause | undefined {
  return STOP_CAUSES.has(signal.reason) ? signal.reason as JobStopCause : undefined;
}

/**
 * Records a stop. Another map taking the job's place ends it, since it cannot go on there; any
 * other stop holds the job where it stands, to be continued or ended.
 */
export function stopJob(log: SessionLog, deps: LoopDeps): 'aborted' | 'paused' {
  const by = stopCause(deps.signal);
  if (by === MAP_LEFT) {
    endJob(log, deps, { outcome: 'aborted', stoppedBy: by });
    return 'aborted';
  }
  append(log, { kind: 'paused', ...(by ? { by } : {}) });
  return 'paused';
}

/** Files the incident a job stops on, with the connection it failed on where the job states one. */
export function fileIncident(log: SessionLog, deps: Pick<LoopDeps, 'failedOn'>, error: TurnError): void {
  append(log, { kind: 'incident', error, ...(deps.failedOn ? { on: deps.failedOn } : {}) });
}

/** The wait a job takes when its deps bring no sleep of their own: a sleeper nothing skips. */
export const realSleep = createSkippableSleeper().sleep;

/** Asks, or finds this occurrence's persisted question, and waits for the answer: whether it allows. */
async function askAndWait(
  log: SessionLog, deps: LoopDeps, scope: 'tool' | 'plan', part: ToolPart, assistantSeq: number,
): Promise<boolean | 'aborted'> {
  const level = scope === 'tool' ? gateLevelOf(deps.executor.facts, part.name, part.input) : undefined;
  const gateId = existingGateId(log, scope, part.callId, assistantSeq)
    ?? askGate(log, {
      scope, callId: part.callId, turnSeq: assistantSeq,
      summary: deps.executor.describe({ name: part.name, args: part.input }),
      ...(offersRest(scope, deps.oversight, level) ? { offersRest: true as const } : {}),
    });
  try {
    const { answer } = await awaitGate(log, gateId, deps.signal);
    return allows(answer);
  } catch {
    return 'aborted';
  }
}

/** Resolves a call's supervision gate. */
async function resolveGate(log: SessionLog, deps: LoopDeps, part: ToolPart, assistantSeq: number): Promise<boolean | 'aborted'> {
  const level = gateLevelOf(deps.executor.facts, part.name, part.input);
  const gate = shouldGate({ level, oversight: deps.oversight, restApproved: restApproved(log) });
  return gate ? askAndWait(log, deps, 'tool', part, assistantSeq) : true;
}

/**
 * Puts a call the step `part` makes inside itself to the job's gate, as a call of its own would be:
 * an edit waits for the plan the job owes, and what the oversight level asks about is asked about
 * here, each call by its own question under the step's id.
 */
async function admitNested(
  log: SessionLog, deps: LoopDeps, part: ToolPart, assistantSeq: number, call: NestedCallRef,
): Promise<NestedAdmission> {
  if (deps.signal.aborted) return { go: false, why: 'stopped', note: nestedCut() };
  if (holdsForPlan(deps.executor.facts, call.name) && planOwed(log)) return { go: false, why: 'withheld', note: planRequired() };
  const level = gateLevelOf(deps.executor.facts, call.name, call.input);
  const gate = shouldGate({ level, oversight: deps.oversight, restApproved: restApproved(log) });
  if (!gate) return { go: true };
  const gateId = askGate(log, {
    scope: 'tool', callId: part.callId, turnSeq: assistantSeq, call,
    summary: deps.executor.describe({ name: call.name, args: call.input }),
    ...(offersRest('tool', deps.oversight, level) ? { offersRest: true as const } : {}),
  });
  try {
    const { answer } = await awaitGate(log, gateId, deps.signal);
    if (!allows(answer)) return { go: false, why: 'declined', note: nestedDeclined() };
    // An approval of the rest of the job is no press about this call (`gates.ts:callApproved`).
    return answer === 'allow' ? { go: true, approved: true } : { go: true };
  } catch {
    return { go: false, why: 'stopped', note: nestedStopped() };
  }
}

/** Stamps whether a result writes and which assistant turn emitted its call. */
function resultStamp(deps: LoopDeps, name: string, assistantSeq: number): { write: boolean; turnSeq: number } {
  return { write: writesMap(deps.executor.facts, name), turnSeq: assistantSeq };
}

/** A job may file its initial plan and one revision. */
const MAX_PLAN_FILINGS = 2;

async function handleUpdatePlan(log: SessionLog, deps: LoopDeps, part: ToolPart, assistantSeq: number): Promise<Exclude<ReissueSignal, 'incident'>> {
  const stages = parseStages(part.input.stages);
  const completed = part.input.completedStages;
  // A provider that fills every argument sends the one a call does not use as null, zero or an empty list;
  // with no plan standing, stages can only be a filing, whatever count rides with them.
  const filesStages = stages !== undefined && (completed === 0 || (completed ?? null) === null || planProgress(log) === undefined);
  if ('completedStages' in part.input && !filesStages) {
    const plan = planProgress(log);
    const valid = plan !== undefined && stages === undefined
      && typeof completed === 'number' && Number.isInteger(completed)
      && completed >= plan.current && completed <= plan.stageCount;
    if (valid && completed > plan.current) advanceStage(log, completed);
    append(log, {
      kind: 'toolResult', callId: part.callId, name: part.name, isError: !valid,
      content: valid ? planProgressResult(completed, plan.stageCount) : planProgressRefusal(),
      ...resultStamp(deps, part.name, assistantSeq),
    });
    return 'continue';
  }
  if (!stages) {
    append(log, {
      kind: 'toolResult', callId: part.callId, name: part.name, ...loopNoteResult(planMalformed()),
      ...resultStamp(deps, part.name, assistantSeq),
    });
    return 'continue';
  }
  // Reject excess revisions before supervision because the plan cannot be accepted.
  if (jobEvents(log).filter((e) => e.kind === 'plan').length >= MAX_PLAN_FILINGS) {
    append(log, {
      kind: 'toolResult', callId: part.callId, name: part.name, ...loopNoteResult(planRevisionLimit(), { damper: true }),
      ...resultStamp(deps, part.name, assistantSeq),
    });
    return 'continue';
  }

  const needsGate = shouldGatePlan({ oversight: deps.oversight, restApproved: restApproved(log) });
  const approved = needsGate ? await askAndWait(log, deps, 'plan', part, assistantSeq) : true;
  if (approved === 'aborted') return 'aborted';
  if (approved) {
    const revision = jobEvents(log).filter((e) => e.kind === 'plan').length + 1;
    append(log, { kind: 'plan', stages, revision });
    append(log, {
      kind: 'toolResult', callId: part.callId, name: part.name, content: planSet(stages.length), isError: false,
      ...resultStamp(deps, part.name, assistantSeq),
    });
  }
  // Skip and typed answers are projected from their gate events without a tool result.
  return 'continue';
}

/**
 * Puts a call's questions to the user and answers the call with what was answered. A job asks once,
 * before its first edit and only where it is offered the questions; a call past those bounds is
 * refused in words. Every question of the round is open at once and each waits for its own answer.
 * A typed answer passes the content check before the model reads it, and one it refuses leaves its
 * question unanswered. A round a hold cut short is taken up where it stood: what was answered is
 * kept and what was not is asked again, or left to the model where the job may no longer ask.
 */
async function handleAsk(
  log: SessionLog, deps: LoopDeps, part: ToolPart, assistantSeq: number, offered: boolean,
): Promise<Exclude<ReissueSignal, 'incident'>> {
  const settle = (result: { content: string; isError: boolean; detail?: ToolResultDetail }): 'continue' => {
    append(log, { kind: 'toolResult', callId: part.callId, name: part.name, ...result, ...resultStamp(deps, part.name, assistantSeq) });
    return 'continue';
  };
  const put = putQuestions(log, part.callId, assistantSeq);
  const asks = offered && mayAsk(deps.oversight);
  if (put.length === 0) {
    if (!asks) return settle(loopNoteResult(askRefused('off')));
    if (hasAsked(log)) return settle(loopNoteResult(askRefused('asked')));
    if (hasLandedWrite(log)) return settle(loopNoteResult(askRefused('edited')));
  }
  const questions = parseQuestions(part.input.questions);
  if (!questions) return settle(loopNoteResult(askMalformed()));

  const gateIds = questions.map((q) => {
    const standing = put.filter((asked) => asked.summary === q.question && asked.stands).pop();
    if (standing) return standing.gateId;
    return asks ? askGate(log, { scope: 'ask', callId: part.callId, turnSeq: assistantSeq, summary: q.question, quickAnswers: q.options }) : undefined;
  });
  const rows: { question: string; answer?: string }[] = [];
  for (const [i, q] of questions.entries()) {
    const gateId = gateIds[i];
    let answer: string | undefined;
    if (gateId !== undefined) {
      try {
        const reply = await awaitGate(log, gateId, deps.signal);
        answer = reply.answer === 'words' ? reply.words?.trim() || undefined : undefined;
      } catch {
        return 'aborted';
      }
      // An answer the model offered is its own words; any other is the user's and is checked as their notes are.
      if (answer !== undefined && !q.options.includes(answer)) {
        if (answerRefused(log, gateId)) answer = undefined;
        else if (deps.screen) {
          const refusal = await deps.screen(answer, 'note');
          if (deps.signal.aborted) return 'aborted';
          if (refusal !== null) {
            append(log, { kind: 'noteRefused', gateId, reply: refusal });
            answer = undefined;
          }
        }
      }
    }
    rows.push({ question: q.question, ...(answer !== undefined ? { answer } : {}) });
  }
  return settle({ content: askAnswered(rows), isError: false });
}

/**
 * Processes one assistant turn's calls in order. Persisted results make the operation resumable;
 * `assistantSeq` scopes reused call IDs, and `toolNames` limits loop-owned pseudo-tools to the
 * advertised schema. Interrupted helpers and steps of several calls are not replayed.
 */
export async function processCalls(
  log: SessionLog, deps: LoopDeps, toolParts: readonly ToolPart[],
  turn: { badCallIds: ReadonlySet<string>; assistantSeq: number; toolNames: ReadonlySet<string> }, resuming = false,
): Promise<ReissueSignal> {
  const { badCallIds, assistantSeq, toolNames } = turn;
  const sleep = deps.sleep ?? realSleep;
  /** Whether this batch has executed a write, whatever its result, so the next write waits a beat. */
  let built = false;
  if (!resuming && !begun.has(log)) begun.set(log, new Set());

  /** Everything that stands before a call runs: 'run' to execute it, 'skip' when it is already answered. */
  const admit = async (part: ToolPart): Promise<'run' | 'skip' | 'aborted'> => {
    if (isCallResolved(eventsAfter(log, assistantSeq), part.callId)) return 'skip';
    if (deps.signal.aborted) return 'aborted';

    if (badCallIds.has(part.callId)) {
      append(log, {
        kind: 'toolResult', callId: part.callId, name: part.name, ...loopNoteResult(reissueMessage()),
        ...resultStamp(deps, part.name, assistantSeq),
      });
      return 'skip';
    }
    if (part.name === PROTOCOL.reply && toolNames.has(part.name)) {
      append(log, {
        kind: 'toolResult', callId: part.callId, name: part.name, content: replyNoted(), isError: false,
        ...resultStamp(deps, part.name, assistantSeq),
      });
      return 'skip';
    }
    if (part.name === PROTOCOL.plan && toolNames.has(part.name)) {
      const outcome = await handleUpdatePlan(log, deps, part, assistantSeq);
      return outcome === 'continue' ? 'skip' : outcome;
    }
    if (part.name === PROTOCOL.ask) {
      const outcome = await handleAsk(log, deps, part, assistantSeq, toolNames.has(part.name));
      return outcome === 'continue' ? 'skip' : outcome;
    }

    // A helper or a step of several calls that had started may have edited the map with nothing to
    // resume it from. Where this page did not see the turn, one cut off mid-turn may hide such a call;
    // a job the loop rested at its allowance or on an error had started none of the calls it left.
    if (resuming && worksInSteps(deps, part.name) && (begun.get(log)?.has(part.callId) ?? heldMidTurn(log))) {
      const note = part.name === PROTOCOL.delegate ? loopNoteResult(helperInterrupted()) : loopNoteResult(stepInterrupted(), { halted: 'stopped' });
      append(log, {
        kind: 'toolResult', callId: part.callId, name: part.name, ...note,
        ...resultStamp(deps, part.name, assistantSeq),
      });
      return 'skip';
    }

    // A declined plan holds every edit but the plan's own layout until its replacement stands.
    if (holdsForPlan(deps.executor.facts, part.name) && planOwed(log)) {
      append(log, {
        kind: 'toolResult', callId: part.callId, name: part.name, ...loopNoteResult(planRequired(), { withheld: true }),
        ...resultStamp(deps, part.name, assistantSeq),
      });
      return 'skip';
    }

    // Reuse an identical failure until a success or map write changes its basis.
    const streak = repeatedFailure(log, { name: part.name, args: part.input });
    if (streak) {
      append(log, {
        kind: 'toolResult', callId: part.callId, name: part.name,
        ...loopNoteResult(repeatRefusal(deps.executor.facts.guides, streak), { damper: true, repeatRefused: true }),
        ...resultStamp(deps, part.name, assistantSeq),
      });
      return 'skip';
    }

    const proceed = await resolveGate(log, deps, part, assistantSeq);
    if (proceed === 'aborted') return 'aborted';
    if (deps.signal.aborted) return 'aborted';
    if (!proceed) return 'skip'; // skipped: the projection synthesizes the model-visible result

    const isWrite = writesMap(deps.executor.facts, part.name);
    if (isWrite && !hasJobCheckpoint(log)) {
      append(log, { kind: 'checkpoint', undoIndex: deps.undoStackSize(), label: 'job' });
    }

    // Pace consecutive writes and let the job signal interrupt the wait. A hand-over is not an edit to watch land.
    if (isWrite && built && part.name !== PROTOCOL.delegate) {
      try {
        await sleep(BUILD_BEAT_MS, deps.signal);
      } catch {
        return 'aborted';
      }
    }

    if (deps.signal.aborted) return 'aborted';
    return 'run';
  };

  const run = async (part: ToolPart): Promise<ExecutedResult> => {
    if (worksInSteps(deps, part.name)) begun.get(log)?.add(part.callId);
    try {
      const executed = await deps.executor.execute({
        callId: part.callId, name: part.name, args: part.input,
        admit: (call) => admitNested(log, deps, part, assistantSeq, call),
      });
      if (writesMap(deps.executor.facts, part.name)) built = true;
      // A hand-over the stop cut short reads as interrupted, what its helper did kept for the record.
      if (part.name === PROTOCOL.delegate && deps.signal.aborted) return loopNoteResult(helperInterrupted(), executed.detail);
      return executed;
    } catch (err) {
      return loopNoteResult(toolCrashed(err));
    }
  };

  const file = (part: ToolPart, executed: ExecutedResult): void => {
    let content = executed.content;
    let dampered = false;
    if (executed.isError) {
      const nudge = verbatimRetryNudge(deps.executor.facts.guides, verbatimFailures(log, { name: part.name, args: part.input }));
      if (nudge) { content = `${content}\n\n${nudge}`; dampered = true; }
    }
    if (executed.detail?.reverted) {
      const nudge = revertNudge(deps.executor.facts.guides, part.name, revertCount(log, part.name));
      if (nudge) { content = `${content}\n\n${nudge}`; dampered = true; }
    }
    const detail = dampered ? { ...(executed.detail ?? {}), damper: true as const } : executed.detail;
    append(log, {
      kind: 'toolResult', callId: part.callId, name: part.name, content, isError: executed.isError,
      ...(executed.image !== undefined ? { image: executed.image } : {}),
      ...(executed.scene !== undefined ? { scene: executed.scene } : {}),
      ...(detail !== undefined ? { detail } : {}),
      ...resultStamp(deps, part.name, assistantSeq),
    });
  };

  for (let i = 0; i < toolParts.length; i++) {
    const part = toolParts[i]!;
    const first = await admit(part);
    if (first === 'aborted') return first;
    if (first === 'skip') continue;
    // Helpers briefed side by side in one turn work at the same time; their results are filed in the order asked.
    const batch = [part];
    let held: 'aborted' | undefined;
    while (part.name === PROTOCOL.delegate && toolParts[i + 1]?.name === PROTOCOL.delegate) {
      const next = toolParts[++i]!;
      const ready = await admit(next);
      if (ready === 'run') batch.push(next);
      else if (ready !== 'skip') { held = ready; break; }
    }
    // A stop that arrives while the batch is admitted starts none of it.
    if (held) return held;
    const results = await Promise.all(batch.map(run));
    batch.forEach((p, k) => file(p, results[k]!));
    const halt = results.find((r) => r.halt)?.halt;
    if (halt) { fileIncident(log, deps, halt); return 'incident'; }
  }
  return 'continue';
}

/** Delay in milliseconds between writes in one tool-call batch, allowing each map change to render. */
const BUILD_BEAT_MS = 420;

/** Takes up the calls a stop, a reload or a spent turn allowance left unanswered: the latest
 *  assistant turn's calls that have neither a result nor a settled gate. */
export async function resumeLeftoverCalls(
  log: SessionLog, deps: LoopDeps, toolNames: ReadonlySet<string>,
): Promise<JobOutcome | 'paused' | undefined> {
  const events = jobEvents(log);
  const latest = [...events].reverse().find((e): e is AssistantEvent => e.kind === 'assistant');
  if (!latest || latest.stop === 'aborted' || latest.stop === 'error') return undefined;
  const assistantSeq = latest.seq;
  const toolParts = latest.parts.filter(isToolPart);
  if (toolParts.length === 0) return undefined;
  if (toolParts.every((p) => isCallResolved(eventsAfter(log, assistantSeq), p.callId))) return undefined;

  const outcome = await processCalls(log, deps, toolParts, { badCallIds: deriveBadCallIds(latest), assistantSeq, toolNames }, true);
  if (outcome === 'aborted') return stopJob(log, deps);
  if (outcome === 'incident') { endJob(log, deps, { outcome: 'incident' }); return 'incident'; }
  return undefined; // resolved; fall through to the main loop for the job's next turn
}
