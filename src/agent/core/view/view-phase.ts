/** The session phase folded from the log's phase markers, shared by `derivePhase` and `deriveView`. */
import type { SessionLog } from '../log';
import { eventsOf } from '../log';
import type { ErrorClass, SessionEvent } from '../types';
import type { OpenGate, PanelView, SessionPhase } from './view-types';

type RetryEvent = Extract<SessionEvent, { kind: 'retry' }>;

/** What the session phase is folded from: the phase markers, whether a job runs, why one is held,
 *  its unanswered questions, oldest first, and its open retry. */
export interface PhaseFold {
  phase: SessionPhase;
  /** A job runs: ordered or continued, and neither held nor ended since. */
  inJob: boolean;
  hold?: NonNullable<PanelView['held']>;
  openGates: readonly OpenGate[];
  openRetry?: RetryEvent;
  /** The latest turn's calls that have neither a result nor a declining answer: the calls running. */
  openCalls?: Set<string>;
  /** The call each question of the latest turn asks about, by gate. */
  askedCalls?: Map<string, string>;
}

/** Whether a continuation can retry past an error of `cls`: all but a job grown too long, which
 *  would overflow at the same place. */
export function isContinuable(cls: ErrorClass): boolean {
  return cls !== 'overflow';
}

/** Whether the job's calls are running, helpers included: a committed turn whose calls have not all returned. */
export function callsRunning(f: PhaseFold): boolean {
  return f.inJob && f.openCalls !== undefined && f.openCalls.size > 0;
}

export const newPhaseFold = (): PhaseFold => ({ phase: 'idle', inJob: false, openGates: [] });

function rest(f: PhaseFold, phase: SessionPhase, hold?: PhaseFold['hold']): void {
  f.inJob = false;
  f.openRetry = undefined;
  f.phase = phase;
  f.hold = hold;
}

/** Holds a job that can go on. The calls of its turn stay owed and run when it is continued; its
 *  open questions end here, and each is asked again then if its call still needs the answer. */
function hold(f: PhaseFold, phase: SessionPhase, why: NonNullable<PhaseFold['hold']>): void {
  f.openGates = [];
  rest(f, phase, why);
}

/** Settles a job: nothing it asked or called is owed any more. */
function close(f: PhaseFold, phase: SessionPhase): void {
  f.openGates = [];
  f.openCalls = undefined;
  rest(f, phase);
}

export function phaseStep(f: PhaseFold, e: SessionEvent): void {
  switch (e.kind) {
    case 'order':
      f.inJob = true;
      f.phase = 'thinking';
      f.hold = undefined;
      f.openGates = [];
      f.openRetry = undefined;
      f.openCalls = undefined;
      break;
    case 'assistant':
      if (f.inJob) f.phase = 'thinking';
      f.openRetry = undefined;
      // A turn the provider or the user cut short runs none of its calls.
      f.openCalls = e.stop === 'aborted' || e.stop === 'error'
        ? undefined
        : new Set(e.parts.flatMap((p) => (p.kind === 'tool' ? [p.callId] : [])));
      f.askedCalls = undefined;
      break;
    case 'toolResult':
      f.openCalls?.delete(e.callId);
      // A question never outlives its call.
      if (f.openGates.some((gate) => gate.callId === e.callId)) f.openGates = f.openGates.filter((gate) => gate.callId !== e.callId);
      break;
    case 'gateAsked':
      f.openGates = [...f.openGates, {
        gateId: e.gateId, scope: e.scope, summary: e.summary, ...(e.callId !== undefined ? { callId: e.callId } : {}),
        ...(e.call ? { call: e.call } : {}),
      }];
      // A step that asks about a call inside itself still runs to its own result when that call is declined,
      // and a call that puts questions runs until each is answered.
      if (e.callId !== undefined && !e.call && e.scope !== 'ask') (f.askedCalls ??= new Map()).set(e.gateId, e.callId);
      break;
    case 'gateAnswered': {
      // An answer to a question that is no longer open changes nothing.
      if (!f.openGates.some((gate) => gate.gateId === e.gateId)) break;
      f.openGates = f.openGates.filter((gate) => gate.gateId !== e.gateId);
      // A declined call and one answered in words never run.
      const asked = f.askedCalls?.get(e.gateId);
      if (asked !== undefined && (e.answer === 'skip' || e.answer === 'words')) f.openCalls?.delete(asked);
      break;
    }
    case 'pauseRequested':
    case 'paused':
      if (f.inJob) hold(f, 'stopped', { why: 'stopped', ...(e.kind === 'paused' && e.by ? { by: e.by } : {}) });
      break;
    case 'resumed':
      if (!f.hold) break;
      f.inJob = true;
      f.phase = 'thinking';
      f.hold = undefined;
      f.openRetry = undefined;
      break;
    case 'retry':
      f.openRetry = e;
      break;
    case 'incident':
      if (isContinuable(e.error.cls)) hold(f, 'incident', { why: 'error' });
      else close(f, 'failed');
      break;
    case 'jobEnd':
      // An incident has already said how its job stands.
      if (e.outcome === 'incident' && (f.phase === 'incident' || f.phase === 'failed') && !f.inJob) break;
      if (e.outcome === 'capped') hold(f, 'capped', { why: 'allowance' });
      else if (e.outcome === 'incident') hold(f, 'incident', { why: 'error' });
      else close(f, e.outcome === 'aborted' ? 'ended' : 'idle');
      break;
    default:
      break;
  }
}

/** The folded phase with precedence applied: in a running job open gates outrank a retry, and a
 *  job that would read as waiting on the provider reads as executing while its calls run. */
export function foldedPhase(f: PhaseFold): SessionPhase {
  if (f.inJob) {
    if (f.openGates.length > 0) return 'gated';
    if (f.openRetry) return 'retrying';
  }
  return f.phase === 'thinking' && callsRunning(f) ? 'executing' : f.phase;
}

/** The fold `deriveView` runs, over the phase markers alone. */
export function phaseFold(log: SessionLog): PhaseFold {
  const f = newPhaseFold();
  for (const e of eventsOf(log)) phaseStep(f, e);
  return f;
}

/** The session phase alone, without live parts. */
export function derivePhase(log: SessionLog): SessionPhase {
  return foldedPhase(phaseFold(log));
}

/** Why the log's job is held, or undefined where none is. */
export function deriveHold(log: SessionLog): PhaseFold['hold'] {
  return phaseFold(log).hold;
}
