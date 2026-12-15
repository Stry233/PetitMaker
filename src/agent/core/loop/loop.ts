/**
 * The resumable turn loop. Durable state comes from the event log; only the currently streaming
 * turn has transient state. Gates, pending calls, counters, checkpoints and plans survive reloads.
 */
import type { Adapter, AdapterRequest } from '../adapter';
import { compact, needsCompaction, inputBudget } from './compaction';
import type { Oversight } from './gates';
import { attemptedWrite, consecutiveLengthStops, hasDeliveredOffMap, hasLandedWrite, hasRecentVerification, landedWriteCount, planProgress, sketchedWithoutPlan, turnCount, REVIEW_MIN_TURNS_LEFT, REVIEW_MIN_WRITES } from './governor';
import {
  budgetWarning, capMessage, contextOverflow, deliveryNudge, emptyTurnNudge, lengthStopNudge, lengthStreakOverflow,
  reasoningOnlyNudge, reviewNudge, unfinishedPlanNudge, unfiledSketchNudge, NUDGE_RETRIES,
} from './nudges';
import { append, eventsOf, type SessionLog } from '../log';
import { noteSentRequest, projectRequest } from './project-messages';
import { PROTOCOL } from '../protocol';
import { deliverScreenedSteers, deliverSteers } from './steering';
import { estimateTokens, type AdmitNested, type FailedOn, type JobOutcome, type Part, type SessionEvent, type ToolResultDetail, type TurnError } from '../types';
import { writesMap, type ToolFacts } from '../tool-facts';
import { endJob, fileIncident, isToolPart, processCalls, realSleep, resumeLeftoverCalls, stopJob, syncStageCheckpoints } from './calls';
import { countAssistantTurns, cutOffThought, deriveBadCallIds, jobEvents, pacingWaitMs, silentTurnState } from './job-reads';
import { runAdapterTurn } from './turn';

export interface ExecutedResult {
  content: string; isError: boolean; image?: string; scene?: string; detail?: ToolResultDetail;
  /** A refusal that stops the whole job, filed as its incident once the call's result is: a helper's
   *  provider refused the account, which the job's own next request would meet too. */
  halt?: TurnError;
}
export interface ToolExecutor {
  /** The loop converts thrown errors into redacted tool results. */
  execute(call: { callId: string; name: string; args: Record<string, unknown>; admit?: AdmitNested }): Promise<ExecutedResult>;
  /** What each tool may do to the map and whether a call reviews it. */
  facts: ToolFacts;
  describe(call: { name: string; args: Record<string, unknown> }): string; // the gate's human sentence
}
export interface LoopDeps {
  adapter: Adapter; model: string; system: string;
  capabilities?: AdapterRequest['capabilities'];
  thinking?: AdapterRequest['thinking'];
  /** The reply cap each turn asks for; the adapter's own default where absent. */
  maxOutputTokens?: number;
  tools: { name: string; description: string; parameters: Record<string, unknown> }[];
  executor: ToolExecutor;
  oversight: Oversight;
  sameModel: boolean;
  maxTurns?: number;
  signal: AbortSignal;
  undoStackSize: () => number;
  /** Local content check of the user's text: the order before the first turn, then each queued note
   *  and typed gate answer before a model reads it. A returned line refuses the text; null allows it,
   *  including when the check is unavailable. */
  screen?: (text: string) => Promise<string | null>;
  onLive?: (parts: readonly Part[] | null) => void;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>; // injected for fake-timer tests
  /** The model's context window in tokens (`ModelCapabilities.context`); DEFAULT_CONTEXT_TOKENS when unknown. */
  contextWindow?: number;
  /** The connection the job runs on, kept with each incident it stops on. */
  failedOn?: FailedOn;
}

/** Closing emphasis and quotation marks do not change a question's ending. */
const QUESTION_END = /[?\uFF1F][\s*_~`"'”’\u300D\u300F\uFF09)\]]*$/;

/**
 * Puts the user's mid-job words through `deps.screen` before the next turn reads them, and returns
 * how many queued notes that turn will read. Queued notes are delivered or refused; a refused typed
 * gate answer is recorded as refused, which every projection reads as a skip. `checked` holds the
 * gate answers this run has already cleared.
 */
async function screenNotes(log: SessionLog, deps: LoopDeps, checked: Set<string>): Promise<number> {
  const screen = deps.screen;
  if (!screen) return deliverSteers(log);
  const delivered = await deliverScreenedSteers(log, screen, deps.signal);
  const job = jobEvents(log);
  const refused = new Set(job.flatMap((r) => (r.kind === 'noteRefused' && r.gateId !== undefined ? [r.gateId] : [])));
  // The answer to a question the job put is checked where the question is settled (`calls.ts`).
  const put = new Set(job.flatMap((r) => (r.kind === 'gateAsked' && r.scope === 'ask' ? [r.gateId] : [])));
  for (const e of job) {
    if (deps.signal.aborted) break;
    if (e.kind !== 'gateAnswered' || e.answer !== 'words' || e.words === undefined || checked.has(e.gateId) || put.has(e.gateId)) continue;
    checked.add(e.gateId);
    if (refused.has(e.gateId)) continue;
    const reply = await screen(e.words);
    if (reply !== null && !deps.signal.aborted) append(log, { kind: 'noteRefused', gateId: e.gateId, reply });
  }
  return delivered;
}

/** The context window a job assumes when its model reports none. */
const DEFAULT_CONTEXT_TOKENS = 128_000;
/** How much of a cut-off turn's end the retry sees: its last decisions, about a thousand tokens. */
const CUT_THOUGHT_CHARS = 2_000;

/** Runs the log's job until it ends, or until a stop holds it (`'paused'`). */
export async function runJob(log: SessionLog, deps: LoopDeps): Promise<JobOutcome | 'paused'> {
  const maxTurns = turnCount(log, deps.maxTurns).allowance;
  const contextWindow = deps.contextWindow ?? DEFAULT_CONTEXT_TOKENS;
  const estimate = estimateTokens;
  const maxInput = deps.capabilities?.maxInput;
  const budgetTokens = inputBudget(contextWindow, maxInput);
  const sleep = deps.sleep ?? realSleep;
  const toolNames = new Set(deps.tools.map((t) => t.name));
  // Delivery and review nudges apply only when the advertised tool set can write.
  const canWrite = deps.tools.some((t) => writesMap(deps.executor.facts, t.name));

  const abort = (): 'aborted' | 'paused' => stopJob(log, deps);
  const resumed = await resumeLeftoverCalls(log, deps, toolNames);
  if (resumed) return resumed;
  const checkedAnswers = new Set<string>();

  if (deps.screen && countAssistantTurns(log) === 0) {
    const order = [...eventsOf(log)].reverse().find((e): e is Extract<SessionEvent, { kind: 'order' }> => e.kind === 'order');
    const refusal = order ? await deps.screen(order.text) : null;
    if (deps.signal.aborted) return abort();
    if (refusal) {
      append(log, { kind: 'assistant', parts: [{ kind: 'text', text: refusal, done: true }], stop: 'stop', local: true });
      // The refusal is the job's closing words, so the record shows it as the reply.
      endJob(log, deps, { outcome: 'done', summary: refusal });
      return 'done';
    }
  }

  for (;;) {
    if (deps.signal.aborted) return abort();
    const noted = await screenNotes(log, deps, checkedAnswers) > 0;
    if (deps.signal.aborted) return abort();
    syncStageCheckpoints(log, deps);

    // One projection serves the compaction check and the request, until the log changes under it.
    let window = projectRequest(log, { budgetTokens, estimate, maxTurns });
    let projectedAt = eventsOf(log).length;
    if (needsCompaction(window.total, contextWindow, maxInput)) {
      const ok = await compact(log, { adapter: deps.adapter, model: deps.model, budgetTokens, signal: deps.signal, estimate });
      if (deps.signal.aborted) return abort();
      window = projectRequest(log, { budgetTokens, estimate, maxTurns });
      projectedAt = eventsOf(log).length;
      if (!ok && needsCompaction(window.total, contextWindow, maxInput)) {
        fileIncident(log, deps, { cls: 'overflow', detail: contextOverflow() });
        endJob(log, deps, { outcome: 'incident' });
        return 'incident';
      }
    }

    const turns = turnCount(log, deps.maxTurns);
    if (turns.left === 0) { endJob(log, deps, { outcome: 'capped' }); return 'capped'; }

    const silent = silentTurnState(log);
    // A note that arrived during the last silent turn is read before the job may end.
    if (silent.n > NUDGE_RETRIES && !noted) { endJob(log, deps, { outcome: 'done' }); return 'done'; }

    // Length-stopped turns leave the replay window; a nudge carries the failure into the next try.
    const lengthStreak = consecutiveLengthStops(log);
    if (lengthStreak > NUDGE_RETRIES) {
      fileIncident(log, deps, { cls: 'overflow', detail: lengthStreakOverflow() });
      endJob(log, deps, { outcome: 'incident' });
      return 'incident';
    }

    const isFinalTurn = turns.left === 1;
    const appendSystemNote = isFinalTurn
      ? capMessage()
      : lengthStopNudge(lengthStreak, lengthStreak > 0 ? cutOffThought(log, CUT_THOUGHT_CHARS) : undefined) ?? budgetWarning(turns.used, turns.allowance)
        ?? (silent.reasoningOnly ? reasoningOnlyNudge(silent.n) : emptyTurnNudge(silent.n));

    const buildRequest = (): AdapterRequest => {
      if (eventsOf(log).length !== projectedAt) {
        window = projectRequest(log, { budgetTokens, estimate, maxTurns });
        projectedAt = eventsOf(log).length;
      }
      noteSentRequest(log, window.messages);
      return {
        system: deps.system,
        // The loop's note goes after the budget's trim, so it always reaches the request.
        messages: appendSystemNote === undefined ? window.messages : [...window.messages, { role: 'user', text: appendSystemNote }],
        tools: deps.tools, model: deps.model, sameModel: deps.sameModel,
        capabilities: deps.capabilities, thinking: deps.thinking,
        ...(deps.maxOutputTokens !== undefined ? { maxOutputTokens: deps.maxOutputTokens } : {}),
      };
    };

    // Apply the provider pacing floor learned from rate-limit responses; the job signal can skip it.
    const wait = pacingWaitMs(log);
    if (wait > 0) {
      try {
        await sleep(wait, deps.signal);
      } catch {
        return abort();
      }
    }

    const turnOutcome = await runAdapterTurn(log, deps, buildRequest, { budgetTokens, estimate, sleep });
    if (turnOutcome === 'incident') { endJob(log, deps, { outcome: 'incident' }); return 'incident'; }
    if (turnOutcome === 'aborted') return abort();

    // Preserve all terminal text, but mark a question only when the model chose the ending.
    // Provider truncation and aborts may leave question-mark fragments that must not await input.
    const finalText = turnOutcome.parts.filter((p) => p.kind === 'text').map((p) => p.text).join('').trim();
    const question = turnOutcome.stop !== 'length' && QUESTION_END.test(finalText);
    const settle = (outcome: 'done' | 'capped'): void => {
      endJob(log, deps, {
        outcome,
        ...(finalText ? { summary: finalText } : {}),
        ...(question ? { question: true as const } : {}),
      });
    };

    // Before settling a write-capable job, request delivery when it tried edits and none landed, and
    // review when a substantial build landed with enough turns remaining. Each nudge fires once and is
    // recorded as a systemNote for replay. Delivery and review may occur on separate closes of the same
    // job. A job that tried no edit answered in words, and a second request would only repeat the answer.
    const nudgeDelivery = (): boolean => {
      if (!attemptedWrite(log) || hasLandedWrite(log) || hasDeliveredOffMap(log, deps.executor.facts)) return false;
      if (jobEvents(log).some((e) => e.kind === 'systemNote' && e.note === 'delivery')) return false;
      append(log, { kind: 'systemNote', note: 'delivery', text: deliveryNudge() });
      return true;
    };
    const nudgeReview = (): boolean => {
      if (landedWriteCount(log) < REVIEW_MIN_WRITES) return false;
      if (hasRecentVerification(log, deps.executor.facts)) return false;
      if (turnCount(log, deps.maxTurns).left < REVIEW_MIN_TURNS_LEFT) return false;
      if (jobEvents(log).some((e) => e.kind === 'systemNote' && e.note === 'review')) return false;
      append(log, { kind: 'systemNote', note: 'review', text: reviewNudge(deps.executor.facts.guides) });
      return true;
    };
    // An unfinished filed plan receives one close nudge to continue or identify the blocked stage.
    const nudgePlanClose = (): boolean => {
      const text = unfinishedPlanNudge(deps.executor.facts.guides, planProgress(log));
      if (text === undefined) return false;
      if (jobEvents(log).some((e) => e.kind === 'systemNote' && e.note === 'plan-close')) return false;
      append(log, { kind: 'systemNote', note: 'plan-close', text });
      return true;
    };
    // A close that asks in words whether to build drawn planning annotations receives one nudge to
    // file them as a plan, whose approval is that question; a statement after an annotation edit settles.
    const nudgeSketch = (): boolean => {
      if (!toolNames.has(PROTOCOL.plan) || !sketchedWithoutPlan(log, deps.executor.facts)) return false;
      if (jobEvents(log).some((e) => e.kind === 'systemNote' && e.note === 'plan-sketch')) return false;
      append(log, { kind: 'systemNote', note: 'plan-sketch', text: unfiledSketchNudge(deps.executor.facts.guides) });
      return true;
    };
    // A closing question settles directly unless a drawn plan is unfiled or a substantial landed build still needs review.
    const answerClose = (): boolean => {
      if (!canWrite) return false;
      if (question) return nudgeSketch() || (landedWriteCount(log) >= REVIEW_MIN_WRITES && nudgeReview());
      return nudgeDelivery() || nudgePlanClose() || nudgeReview();
    };

    // A note queued while the closing turn arrived keeps the job from ending: the next turn reads it.
    const noteArrived = async (): Promise<boolean> => await screenNotes(log, deps, checkedAnswers) > 0;

    if (turnOutcome.stop === 'aborted') return abort();
    // A provider that declined to answer is asked nothing more: the job ends there, saying so.
    if (turnOutcome.stop === 'refused') {
      endJob(log, deps, { outcome: 'aborted', stoppedBy: 'refused', ...(finalText ? { summary: finalText } : {}) });
      return 'aborted';
    }
    if (isFinalTurn) { settle('capped'); return 'capped'; }

    const toolParts = turnOutcome.parts.filter(isToolPart);
    if (toolParts.length === 0) {
      if (finalText.length > 0) {
        if (await noteArrived() || answerClose()) continue;
        settle('done');
        return 'done';
      }
      continue; // a silent turn: the next iteration nudges, or settles past NUDGE_RETRIES
    }

    const callOutcome = await processCalls(log, deps, toolParts, { badCallIds: deriveBadCallIds(turnOutcome), assistantSeq: turnOutcome.seq, toolNames });
    if (callOutcome === 'aborted') return abort();
    if (callOutcome === 'incident') { endJob(log, deps, { outcome: 'incident' }); return 'incident'; }
    // A text response followed only by reply suggestions is already a complete closing turn.
    if (finalText.length > 0 && toolParts.every((p) => p.name === PROTOCOL.reply && toolNames.has(p.name))) {
      if (await noteArrived() || answerClose()) continue;
      settle('done');
      return 'done';
    }
  }
}
