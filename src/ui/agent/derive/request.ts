/*
 * What the foot asks of the user, as data: one request at a time, the first that stands. Which job
 * is opened, held or settled and how a fault reads are the session layout's; this ladder only
 * orders them.
 */
import {
  type AskRecord, type JobStopCause, type JobView, type PanelView, type TakeBackFacts, type TroubleClass, takeBackStanding,
} from '../../../agent/panel';
import { PHASE } from './phase';
import { takeBackOffered } from './rollback';
import type { SessionLayout, StorageClass } from './session-layout';

/** A storage notice the foot can stand. */

export type Request =
  /** A past job is open in the body. */
  | { kind: 'past'; job: JobView }
  /** No provider is connected; `under` is the job a removed key stopped or is stopping. */
  | { kind: 'connect'; under?: 'key-cleared' | 'key-clearing' }
  /** The oldest open question, how many wait behind it, and its place in the round it was asked in, where the round holds the rest. */
  | { kind: 'question'; ask: AskRecord; following: number; round?: QuestionRound; outside?: true }
  /** The job in hand waits for the next call of the agent outside the app that works it. */
  | { kind: 'caller-wait'; job: JobView }
  /** The job is held where it stopped or at its turn allowance; `by` is what stopped it, where the user did not. */
  | { kind: 'held'; by?: JobStopCause; job: JobView }
  /** The job stands on an error, under the notice it reads as. */
  | { kind: 'error'; notice: TroubleClass; job?: JobView }
  | { kind: 'retry'; retry: NonNullable<PanelView['retry']> }
  | { kind: 'notice'; cls: StorageClass }
  /** The newest job is settled and can still be rewound. */
  | { kind: 'finished'; job: JobView };

/** How long a job waits for its outside agent's next call before the foot offers to end it, in ms: longer than
 *  the pause between two calls of an agent at work, so the cell does not come and go with each. */
export const CALLER_WAIT_OFFER_MS = 10_000;

export function requestOf({ view, layout, connected, storageDown, takeBack, recordOpen, callerQuiet = null }: {
  view: PanelView;
  layout: SessionLayout;
  /** A provider is connected, or an agent outside the app is. */
  connected: boolean;
  /** How long the job in hand has waited for its outside agent's next call, in ms (`agent/panel.ts:callerQuiet`). */
  callerQuiet?: number | null;
  /** The standing storage notice was put down. */
  storageDown: boolean;
  takeBack: TakeBackFacts;
  /** A record is open in the body: it carries every rewind point, so the foot asks for none. */
  recordOpen: boolean;
}): Request | null {
  if (layout.opened) return { kind: 'past', job: layout.opened };
  if (!connected) {
    return layout.keyCleared ? { kind: 'connect', under: PHASE[view.phase].atRest ? 'key-cleared' : 'key-clearing' } : { kind: 'connect' };
  }
  const gate = view.gates?.[0];
  if (gate) {
    const ask = view.current?.asks.find((a) => a.gateId === gate.gateId) ?? gate;
    const round = roundOf(view, ask);
    return { kind: 'question', ask, following: view.gates!.length - 1, ...(round ? { round } : {}), ...(view.current?.outside !== undefined ? { outside: true as const } : {}) };
  }
  const { incident } = layout;
  const newest = view.jobs[view.jobs.length - 1];
  if (incident) {
    return { kind: 'error', notice: layout.incidentCls ?? incident.cls, ...(newest ? { job: newest } : {}) };
  }
  const held = view.current ?? newest;
  if (view.held && view.held.why !== 'error' && held) return { kind: 'held', ...(view.held.by ? { by: view.held.by } : {}), job: held };
  if (view.phase === 'retrying' && view.retry) return { kind: 'retry', retry: view.retry };
  if (view.current && callerQuiet !== null && callerQuiet >= CALLER_WAIT_OFFER_MS) return { kind: 'caller-wait', job: view.current };
  if (layout.storageCls && !storageDown) return { kind: 'notice', cls: layout.storageCls };
  if (!recordOpen && layout.settled && takeBackOffered(takeBackStanding(layout.settled, 'whole', takeBack))) return { kind: 'finished', job: layout.settled };
  return null;
}

/** A question's place among those asked with it: the `at`-th `of` them. */
export interface QuestionRound { at: number; of: number }

/** The round `ask` stands in, where it was asked with others and every question still open behind it is
 *  one of them, so its place counts what follows. */
function roundOf(view: PanelView, ask: AskRecord): QuestionRound | null {
  if (ask.scope !== 'ask' || ask.callId === undefined) return null;
  const round = view.current?.asks.filter((a) => a.scope === 'ask' && a.callId === ask.callId) ?? [];
  const at = round.findIndex((a) => a.gateId === ask.gateId) + 1;
  return at > 0 && round.length > 1 && round.length - at === view.gates!.length - 1 ? { at, of: round.length } : null;
}

/** The answers a view's standing question offers to choose among and whether a line counts the
 *  questions behind it under the cell, where the oldest open question offers any: what the window
 *  makes room for. */
export function answersWaiting(view: PanelView): { answers: number; following: boolean } | null {
  const gate = view.gates?.[0];
  if (!gate || gate.scope === 'plan') return null;
  const ask = view.current?.asks.find((a) => a.gateId === gate.gateId);
  const answers = ask?.quickAnswers?.length ?? 0;
  return ask && answers > 0 ? { answers, following: view.gates!.length > 1 && roundOf(view, ask) === null } : null;
}

/** What tells one request's cell from the next: the questions of one round stand in one cell, which turns to
 *  each in place, and any other request swaps the cell. */
export function requestCellKey(request: Request | null): string {
  if (request?.kind === 'question' && request.ask.scope === 'ask' && request.ask.callId !== undefined) return `round:${request.ask.callId}`;
  return requestKey(request);
}

/** What tells one request from the next: the foot glides when this changes. */
export function requestKey(request: Request | null): string {
  if (request === null) return 'none';
  switch (request.kind) {
    case 'past': case 'finished': case 'held': case 'caller-wait': return `${request.kind}:${request.job.orderSeq}`;
    case 'connect': return `connect:${request.under ?? ''}`;
    case 'question': return `question:${request.ask.gateId}`;
    case 'error': return `error:${request.notice}`;
    case 'retry': return `retry:${request.retry.attempt}`;
    case 'notice': return `notice:${request.cls}`;
  }
}
