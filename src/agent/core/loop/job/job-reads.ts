/**
 * What the turn loop reads off the session log: the current job's events, its gates, checkpoints
 * and plan, how many turns and retries it has spent, and whether it is still running.
 */
import type { MacroCoord } from '../../../../core/base/coords';
import { eventsOf, type SessionLog } from '../../log';
import { orderRegionCells } from '../../order-region';
import { pacingFloorMs } from '../stream/retry';
import { approvesRest, thoughtSize, type GateAnswer, type OrderPicture, type SessionEvent } from '../../types';
import { derivePhase, phaseFold } from '../../phase/phase-fold';
import { jobOwnsMap } from '../../phase/session-phase';

export type AssistantEvent = Extract<SessionEvent, { kind: 'assistant' }>;

/** The latest `jobEvents` answer per log, valid while the log keeps the length it was read at:
 *  the log only grows, and erasing history adopts a new log. */
const jobEventsRead = new WeakMap<SessionLog, { length: number; events: readonly SessionEvent[] }>();

/** Events since the current job's own `order`: the scope of every job-local count. */
export function jobEvents(log: SessionLog): readonly SessionEvent[] {
  const events = eventsOf(log);
  const read = jobEventsRead.get(log);
  if (read?.length === events.length) return read.events;
  let lastOrder = events.length - 1;
  while (lastOrder >= 0 && events[lastOrder]!.kind !== 'order') lastOrder--;
  const job = lastOrder < 0 ? events : events.slice(lastOrder + 1);
  jobEventsRead.set(log, { length: events.length, events: job });
  return job;
}

/** The region the log's latest job works in, as its order records it: `[]` for an order given none
 *  (the whole map), and undefined for an order that kept no cells, as those stored before orders
 *  kept them, whose job works in the region the page holds. */
export function jobRegion(log: SessionLog): MacroCoord[] | undefined {
  const events = eventsOf(log);
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.kind === 'order') return e.region ? orderRegionCells(e.region) : [];
  }
  return undefined;
}

/** The name of the caller outside the app that works the log's latest job, as its order records it; undefined for a
 *  job the user ordered. */
export function jobOutside(log: SessionLog): string | undefined {
  const events = eventsOf(log);
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.kind === 'order') return e.outside;
  }
  return undefined;
}

/** The events no request carries: each order the text check refused and the app's reply to it. */
export function unsentSeqs(events: readonly SessionEvent[]): Set<number> {
  const unsent = new Set<number>();
  let orderSeq: number | undefined;
  for (const e of events) {
    if (e.kind === 'order') orderSeq = e.seq;
    else if (e.kind === 'assistant' && e.local) {
      unsent.add(e.seq);
      if (orderSeq !== undefined) unsent.add(orderSeq);
    }
  }
  return unsent;
}

/** The text of the order the log's last job refused, when that job ended on the check's local reply. */
export function refusedOrder(log: SessionLog): string | undefined {
  const events = eventsOf(log);
  const reply = events[events.length - 2];
  if (events[events.length - 1]?.kind !== 'jobEnd' || reply?.kind !== 'assistant' || !reply.local) return undefined;
  for (let i = events.length - 3; i >= 0; i--) {
    const e = events[i]!;
    if (e.kind === 'order') return e.text;
  }
  return undefined;
}

/** The pictures the page still holds of the order the log's last job refused, when that job ended on the check's local reply. */
export function refusedOrderPictures(log: SessionLog): readonly OrderPicture[] {
  if (refusedOrder(log) === undefined) return [];
  const order = [...eventsOf(log)].reverse().find((e): e is Extract<SessionEvent, { kind: 'order' }> => e.kind === 'order');
  return (order?.pictures ?? []).filter((picture) => picture.image !== undefined);
}

/** A stretch of a job's log whose work a rewind took back: from the checkpoint the rewind reached
 *  (`from`, taken back itself) up to the `rewound` event (`to`). `stageIndex` is the earliest plan
 *  stage whose checkpoint it took, where it took one. */
interface RewindSpan { from: number; to: number; stageIndex?: number }

/** Every stretch of `events` a rewind took back, in log order, each within the job it names. */
export function rewindSpans(events: readonly SessionEvent[]): RewindSpan[] {
  const spans: RewindSpan[] = [];
  let orderSeq: number | undefined;
  let live: Extract<SessionEvent, { kind: 'checkpoint' }>[] = [];
  for (const e of events) {
    if (e.kind === 'order') { orderSeq = e.seq; live = []; }
    else if (e.kind === 'checkpoint') live.push(e);
    else if (e.kind === 'rewound' && e.orderSeq === orderSeq) {
      const taken = live.filter((c) => c.undoIndex >= e.undoIndex);
      if (taken.length === 0) continue;
      const stages = taken.flatMap((c) => (c.stageIndex !== undefined ? [c.stageIndex] : []));
      spans.push({ from: taken[0]!.seq, to: e.seq, ...(stages.length > 0 ? { stageIndex: Math.min(...stages) } : {}) });
      live = live.filter((c) => c.undoIndex < e.undoIndex);
    }
  }
  return spans;
}

/** The current job's events whose work stands: all but the stretches a rewind took back. Every
 *  reader of the job's stages, checkpoints and edits reads these, so a stage rebuilt after a rewind
 *  is entered, checkpointed and counted anew. */
export function standingJobEvents(log: SessionLog): readonly SessionEvent[] {
  const events = jobEvents(log);
  if (!events.some((e) => e.kind === 'rewound')) return events;
  const spans = rewindSpans(eventsOf(log));
  return events.filter((e) => !spans.some((span) => e.seq >= span.from && e.seq < span.to));
}

/** Events after the assistant turn that emitted a particular tool-call occurrence. */
export function eventsAfter(log: SessionLog, sinceSeq: number): readonly SessionEvent[] {
  return eventsOf(log).filter((e) => e.seq > sinceSeq);
}

export function hasPlanEvent(log: SessionLog): boolean {
  return jobEvents(log).some((e) => e.kind === 'plan');
}

/** Whether the job's latest answered plan question was declined, by a press or by words, with no plan
 *  standing since: it edits nothing until one does. A helper's question, which carries no call of this
 *  job, is the helper's own. */
export function planOwed(log: SessionLog): boolean {
  const asked = new Set<string>();
  let owed = false;
  for (const e of jobEvents(log)) {
    if (e.kind === 'gateAsked' && e.scope === 'plan' && e.callId !== undefined) asked.add(e.gateId);
    else if (e.kind === 'gateAnswered' && asked.has(e.gateId)) owed = e.answer === 'skip' || e.answer === 'words';
    else if (e.kind === 'plan') owed = false;
  }
  return owed;
}

/** Whether the user approved the rest of the current job, which lasts until its next order. */
export function restApproved(log: SessionLog): boolean {
  return jobEvents(log).some((e) => e.kind === 'gateAnswered' && approvesRest(e.answer));
}

/**
 * How the annotations layer stands in the job in hand, by the log's `annotationsLayer` events:
 * `user` once the user's setting was found or made in this job, which then stands for the rest of
 * it; `away` while a job's building has it hidden, a job before this one included; `back` after the
 * job's own annotation edit showed it; `untouched` otherwise.
 */
type AnnotationsStanding = 'untouched' | 'away' | 'back' | 'user';

export function annotationsStanding(log: SessionLog): { standing: AnnotationsStanding; inJob: boolean } {
  const events = eventsOf(log);
  for (let i = events.length - 1, inJob = true; i >= 0; i--) {
    const e = events[i]!;
    if (e.kind === 'order') inJob = false;
    if (e.kind !== 'annotationsLayer') continue;
    if (e.by === 'user') return { standing: inJob ? 'user' : 'untouched', inJob };
    return { standing: e.shown ? (inJob ? 'back' : 'untouched') : 'away', inJob };
  }
  return { standing: 'untouched', inJob: false };
}

export function hasJobCheckpoint(log: SessionLog): boolean {
  return jobEvents(log).some((e) => e.kind === 'checkpoint' && e.label === 'job');
}

/** The undo-stack size recorded when the current job's first write ran; `0` before any write. */
export function jobUndoFloor(log: SessionLog): number {
  for (const e of jobEvents(log)) if (e.kind === 'checkpoint' && e.label === 'job') return e.undoIndex;
  return 0;
}

export function countAssistantTurns(log: SessionLog): number {
  return jobEvents(log).filter((e) => e.kind === 'assistant').length;
}

/** The turns counted against the job's allowance: all of them, or those since a continuation
 *  renewed an allowance the job had spent. */
export function turnsSpent(log: SessionLog): number {
  let turns = 0;
  let spent = false;
  for (const e of jobEvents(log)) {
    if (e.kind === 'assistant') turns++;
    else if (e.kind === 'jobEnd') spent = e.outcome === 'capped';
    else if (e.kind === 'resumed' && spent) { turns = 0; spent = false; }
  }
  return turns;
}

/**
 * Counts trailing turns that produced neither text nor tool calls. Reasoning-only silence receives
 * a distinct nudge. Length stops break this streak and are handled by their own counter; so does a
 * turn a stop cut, which the model never finished.
 */
export function silentTurnState(log: SessionLog): { n: number; reasoningOnly: boolean } {
  const assistants = jobEvents(log).filter((e): e is AssistantEvent => e.kind === 'assistant');
  let n = 0;
  let reasoningOnly = false;
  for (let i = assistants.length - 1; i >= 0; i--) {
    const ev = assistants[i];
    if (!ev || ev.stop === 'length' || ev.stop === 'aborted') break;
    const hasTool = ev.parts.some((p) => p.kind === 'tool');
    const text = ev.parts.filter((p) => p.kind === 'text').map((p) => p.text).join('').trim();
    if (hasTool || text.length > 0) break;
    // Use the same non-empty reasoning measure as the panel projection.
    if (n === 0) reasoningOnly = ev.parts.some((p) => p.kind === 'reasoning' && thoughtSize(p) > 0);
    n++;
  }
  return { n, reasoningOnly };
}

/** The tool calls of a turn that must not run: every call of a turn the output limit cut off, and
 *  any call whose arguments did not parse (its part keeps `rawInput`). The one reading, for a live
 *  turn and a persisted one alike. */
export function deriveBadCallIds(ev: Pick<AssistantEvent, 'parts' | 'stop'>): Set<string> {
  const ids = new Set<string>();
  for (const p of ev.parts) {
    if (p.kind === 'tool' && (ev.stop === 'length' || p.rawInput !== undefined)) ids.add(p.callId);
  }
  return ids;
}

type GateAskedEvent = Extract<SessionEvent, { kind: 'gateAsked' }>;
type GateAnsweredEvent = Extract<SessionEvent, { kind: 'gateAnswered' }>;

function gateAnswerFor(events: readonly SessionEvent[], callId: string): { answer: GateAnswer; words?: string } | undefined {
  // A call asked about again after a hold answers by its latest question. A call that puts questions
  // of its own is answered by its result alone.
  const asked = [...events].reverse().find((e): e is GateAskedEvent => e.kind === 'gateAsked' && e.callId === callId && e.scope !== 'ask');
  if (!asked) return undefined;
  const answered = events.find((e): e is GateAnsweredEvent => e.kind === 'gateAnswered' && e.gateId === asked.gateId);
  return answered ? { answer: answered.answer, words: answered.words } : undefined;
}

/** A skip or typed gate answer resolves a call without a tool-result event. */
export function isCallResolved(events: readonly SessionEvent[], callId: string): boolean {
  if (events.some((e) => e.kind === 'toolResult' && e.callId === callId)) return true;
  const answer = gateAnswerFor(events, callId);
  return answer !== undefined && (answer.answer === 'skip' || answer.answer === 'words');
}

/** Finds the question this call occurrence still answers by: its latest, where that one was answered
 *  (before a stop or a reload included) or is still open. One a hold ended is asked again. */
export function existingGateId(log: SessionLog, scope: 'tool' | 'plan', callId: string, assistantSeq: number): string | undefined {
  const events = eventsAfter(log, assistantSeq);
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.kind !== 'gateAsked' || e.scope !== scope || e.callId !== callId) continue;
    const stands = events.some((a) => a.kind === 'gateAnswered' && a.gateId === e.gateId)
      || phaseFold(log).openGates.some((gate) => gate.gateId === e.gateId);
    return stands ? e.gateId : undefined;
  }
  return undefined;
}

/** The questions a call occurrence has put, oldest first: each with whether it still stands, answered
 *  or open, where a hold has not ended it unanswered. */
export function putQuestions(log: SessionLog, callId: string, assistantSeq: number): { gateId: string; summary: string; stands: boolean }[] {
  const events = eventsAfter(log, assistantSeq);
  const open = phaseFold(log).openGates;
  return events
    .filter((e): e is GateAskedEvent => e.kind === 'gateAsked' && e.scope === 'ask' && e.callId === callId)
    .map((e) => ({
      gateId: e.gateId, summary: e.summary,
      stands: events.some((a) => a.kind === 'gateAnswered' && a.gateId === e.gateId) || open.some((gate) => gate.gateId === e.gateId),
    }));
}

/** Whether the job has put questions to the user, by any call. */
export function hasAsked(log: SessionLog): boolean {
  return jobEvents(log).some((e) => e.kind === 'gateAsked' && e.scope === 'ask');
}

/** Whether the content check refused the typed answer to the question `gateId`. */
export function answerRefused(log: SessionLog, gateId: string): boolean {
  return jobEvents(log).some((e) => e.kind === 'noteRefused' && e.gateId === gateId);
}

/** Whether the job's latest hold cut it off mid-turn (a stop or a reload), where a call may have
 *  begun, as opposed to the loop resting it at its allowance or on an error, which starts none of
 *  the calls it leaves. */
export function heldMidTurn(log: SessionLog): boolean {
  const events = jobEvents(log);
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.kind === 'paused' || e.kind === 'pauseRequested') return true;
    if (e.kind === 'jobEnd' || e.kind === 'incident') return false;
  }
  return false;
}

/** Whether the log's job is in flight: ordered or continued, and neither held nor ended since. */
export function isJobActive(log: SessionLog): boolean {
  return jobOwnsMap(derivePhase(log));
}

/** Remaining provider pacing delay in milliseconds, measured from the latest assistant event. */
export function pacingWaitMs(log: SessionLog): number {
  const floor = pacingFloorMs(eventsOf(log), log.now());
  if (floor === 0) return 0;
  const events = eventsOf(log);
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.kind === 'assistant') return Math.max(0, floor - (log.now() - e.at));
  }
  return 0;
}

/** Counts persisted retries for the unfinished turn so reloads cannot reset the retry cap; a
 *  continuation starts the count again. */
export function retryAttemptsLogged(log: SessionLog): number {
  const events = jobEvents(log);
  let since = -1;
  events.forEach((e, i) => { if (e.kind === 'assistant' || e.kind === 'resumed') since = i; });
  const scoped = since < 0 ? events : events.slice(since + 1);
  return scoped.filter((e) => e.kind === 'retry').length;
}

/** The end of the thinking and text of the job's latest turn when the output limit cut it, for the
 *  retry to continue from; a reloaded turn keeps only a reasoning excerpt, so it yields nothing. */
export function cutOffThought(log: SessionLog, maxChars: number): string | undefined {
  const events = jobEvents(log);
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.kind !== 'assistant') continue;
    if (e.stop !== 'length') return undefined;
    if (e.parts.some((p) => p.kind === 'reasoning' && p.chars !== undefined)) return undefined;
    const said = e.parts.flatMap((p) => (p.kind === 'reasoning' || p.kind === 'text' ? [p.text] : [])).join('\n').trim();
    return said.length === 0 ? undefined : said.slice(-maxChars);
  }
  return undefined;
}

