import { approvesRest, type GateAnswer, type GateOption, type GateScope, type NestedCallRef, type Oversight } from '../../types';
import { append, eventsOf, subscribe, type SessionLog } from '../../log';
import { phaseFold } from '../../phase/phase-fold';
import type { OpenGate } from '../../phase/session-phase';
import type { GateLevel } from '../../tool-facts';
import { abortError } from '../../../../platform/async/abort';

/** Applies the selected supervision level to a prospective tool call, by the approval it needs. A
 *  call that always asks is gated under every oversight and after the rest of its job was approved;
 *  a wide one on every call under checkpoint oversight; an approved plan gates the plan alone. */
export function shouldGate(input: { level: GateLevel; oversight: Oversight; restApproved: boolean }): boolean {
  if (input.level === 'always') return true;
  if (input.restApproved || input.level === 'none' || input.oversight === 'yolo') return false;
  if (input.oversight === 'strict') return true;
  return input.level === 'wide';
}

/** Whether a filed plan waits for approval: every oversight but `yolo`, unless the rest of the job is approved. */
export function shouldGatePlan(input: { oversight: Oversight; restApproved: boolean }): boolean {
  return !input.restApproved && input.oversight !== 'yolo';
}

/** The oversight a helper works under. Under checkpoint oversight the approval of its hand-over covers
 *  what it does in its area, its plan and wide calls included, so it asks nothing; under strict it
 *  asks as its lead does until the rest of the lead's job is approved. */
export function helperOversight(lead: Oversight, leadRestApproved: boolean): Oversight {
  return leadRestApproved || lead === 'checkpoint' ? 'yolo' : lead;
}

/** Whether a question may be answered by approving the rest of its job: one about an edit under strict
 *  oversight, where every edit asks. Under checkpoint oversight each wide call keeps its own question,
 *  and a call that always asks keeps its own under every oversight. */
export function offersRest(scope: 'tool' | 'plan', oversight: Oversight, level?: GateLevel): boolean {
  return scope === 'tool' && oversight === 'strict' && level !== 'always';
}

/** Whether a job may put questions of its own to the user: under every oversight that asks at all. */
export function mayAsk(oversight: Oversight): boolean {
  return oversight !== 'yolo';
}

/** Appends a question with a log-sequence-derived ID and returns that ID. */
export function askGate(
  log: SessionLog,
  ask: {
    scope: GateScope; callId?: string; summary: string; turnSeq?: number;
    quickAnswers?: string[]; offersRest?: true; call?: NestedCallRef;
  },
): string {
  const gateId = `gate-${log.nextSeq}`;
  append(log, { kind: 'gateAsked', gateId, ...ask });
  return gateId;
}

/** The current job's unanswered questions, oldest first. */
function openGates(log: SessionLog): readonly OpenGate[] {
  return phaseFold(log).openGates;
}

/** The question the current job has waited on longest, which typed words answer. */
export function pendingGate(log: SessionLog): OpenGate | undefined {
  return openGates(log)[0];
}

/** Appends an answer only while its known gate is open: unanswered, in a job that has neither been
 *  held nor ended since, about a call that has not returned. An answer that approves the rest of the
 *  job answers the questions already open with it that it covers. */
export function answerGate(log: SessionLog, gateId: string, answer: GateAnswer, words?: string): void {
  const events = eventsOf(log);
  const askedAt = events.findIndex((ev) => ev.kind === 'gateAsked' && ev.gateId === gateId);
  if (askedAt === -1) throw new Error(`answerGate: unknown gateId ${gateId}`);
  const alreadyAnswered = events.some((ev) => ev.kind === 'gateAnswered' && ev.gateId === gateId);
  if (alreadyAnswered) throw new Error(`answerGate: gateId ${gateId} already answered`);
  if (!openGates(log).some((gate) => gate.gateId === gateId)) throw new Error(`answerGate: gateId ${gateId} is no longer open`);
  append(log, { kind: 'gateAnswered', gateId, answer, words });
  if (!approvesRest(answer)) return;
  // A question about a call that did not offer the rest keeps its own answer: it may be one no approval of the rest covers.
  const keepsOwn = new Set(events.flatMap((ev) => (ev.kind === 'gateAsked' && ev.scope === 'tool' && !ev.offersRest ? [ev.gateId] : [])));
  for (const open of openGates(log)) if (!keepsOwn.has(open.gateId)) append(log, { kind: 'gateAnswered', gateId: open.gateId, answer });
}

/** How a `words` answer was given: an offered option taken, an offered quick answer, or the user's own sentence. */
type AnswerSource = { by: 'option'; picked: number } | { by: 'quick' } | { by: 'typed' };

/**
 * Reads `words` against what its ask offered. Words equal to an offer read as that offer, the first
 * option of that caption before a quick answer, since the log keeps only the sentence.
 */
export function answerSource(
  offer: { options?: readonly GateOption[]; quickAnswers?: readonly string[] }, words: string,
): AnswerSource {
  const picked = offer.options?.findIndex((option) => option.cap === words) ?? -1;
  if (picked >= 0) return { by: 'option', picked };
  return offer.quickAnswers?.includes(words) ? { by: 'quick' } : { by: 'typed' };
}

/** True only for a call explicitly approved at its own gate; an approval of the rest of a job is not one. */
export function callApproved(log: SessionLog, callId: string): boolean {
  const events = eventsOf(log);
  const gateIds = new Set<string>();
  for (const ev of events) if (ev.kind === 'gateAsked' && ev.callId === callId) gateIds.add(ev.gateId);
  if (gateIds.size === 0) return false;
  // A resumed wait can leave multiple gate questions; the latest answer controls the call.
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i]!;
    if (ev.kind === 'gateAnswered' && gateIds.has(ev.gateId)) return ev.answer === 'allow';
  }
  return false;
}

const gateAbortError = (): Error => abortError('The gate wait was aborted.');

/** Resolves from a persisted or future answer and rejects if the signal aborts first. */
export function awaitGate(
  log: SessionLog,
  gateId: string,
  signal: AbortSignal,
): Promise<{ answer: GateAnswer; words?: string }> {
  const already = eventsOf(log).find((ev) => ev.kind === 'gateAnswered' && ev.gateId === gateId);
  if (already && already.kind === 'gateAnswered') {
    return signal.aborted
      ? Promise.reject(gateAbortError())
      : Promise.resolve({ answer: already.answer, words: already.words });
  }
  if (signal.aborted) return Promise.reject(gateAbortError());

  return new Promise((resolve, reject) => {
    const onAbort = () => { unsubscribe(); reject(gateAbortError()); };
    const unsubscribe = subscribe(log, () => {
      const ev = eventsOf(log).find((e) => e.kind === 'gateAnswered' && e.gateId === gateId);
      if (ev && ev.kind === 'gateAnswered') {
        unsubscribe();
        signal.removeEventListener('abort', onAbort);
        resolve({ answer: ev.answer, words: ev.words });
      }
    });
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
