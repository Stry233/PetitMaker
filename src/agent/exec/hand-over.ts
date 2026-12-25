/**
 * What a hand-over is made of, short of running it: the context a child job is given, the region its
 * brief cuts, what a forked helper inherits of its lead's conversation, the turnstile and the gate
 * bridge the helpers of one job work under, and a child's log read back as the result its lead gets.
 */
import type { LoopDeps } from '../core/loop/loop';
import { DEFAULT_CONTEXT_TOKENS, requestWindow } from '../core/loop/loop';
import { eventsOf, subscribe, type SessionLog } from '../core/log';
import { answerGate, askGate, awaitGate } from '../core/loop/input/gates';
import { helperTrail, type HelperSource, type ShownCall } from '../core/view/helper-view';
import { resultStatus, retainedWrite } from '../core/tool-result';
import { PROTOCOL } from '../core/protocol';
import { forkTurnResult, helperDeclined, helperNoSummary, type HelperBounds, type HelperReport, type HelperStatus } from '../core/loop/request/nudges';
import type { ErrorClass, HelperIdentity, JobOutcome, SessionEvent, TextPart, ToolResultDetail, TurnError, Oversight } from '../core/types';
import type { Adapter, ProviderMessage } from '../core/adapter';
import { TOOL_FACTS, type TOOLS } from '../tools';
import { describeToolSubject } from '../tools/describe';
import type { Infer } from '../tools/schema';
import { cellKey } from '../../core/grid/rect';
import { groundUnder } from '../tools/reading/serialize';
import type { GridState, MacroCoord } from '../../core/model/types';
import { translate } from '../../i18n/context';

/** Runtime context needed to execute and surface a delegated child job. */
export interface DelegateOpts {
  adapter: Adapter;
  model: string;
  capabilities?: LoopDeps['capabilities'];
  /** False where the lead's model takes no pictures, so a fork's window opens as the lead's own does. */
  readsPictures?: false;
  thinking?: LoopDeps['thinking'];
  system: string;
  oversight: Oversight;
  signal: AbortSignal;
  log: SessionLog;
  /** The lead's own tool list and turn allowance as its requests carry them. With them a helper for one place is
   *  forked from the lead's conversation; without them every helper starts fresh. */
  tools?: () => LoopDeps['tools'];
  maxTurns?: number;
  /** What the lead's latest order ends its map context with in each request (`LoopDeps.orderContextEnd`), so that a
   *  fork opens exactly as the lead's own next request does. */
  orderContextEnd?: LoopDeps['orderContextEnd'];
  /** The helper the call `callId` started, published again whenever its log, its arriving turn or
   *  its wait at the map moves, and once more as it ends. */
  onChildProgress?: (callId: string, helper: HelperSource) => void;
  /** Hands over each child's log as the child starts, `label` naming it under its parents; for a
   *  record of whole trajectories, which the job's own log keeps only as each child's result. */
  onChildLog?: (label: string, log: SessionLog) => void;
}

type AssistantEvent = Extract<SessionEvent, { kind: 'assistant' }>;

/** Returns the final assistant text, or a plain fallback if the child produced none. */
export function childFinalText(childLog: SessionLog): string {
  const assistants = eventsOf(childLog).filter((e): e is AssistantEvent => e.kind === 'assistant');
  const last = assistants[assistants.length - 1];
  const text = last?.parts
    .filter((p): p is TextPart => p.kind === 'text')
    .map((p) => p.text)
    .join('')
    .trim() ?? '';
  return text.length > 0 ? text : last?.stop === 'refused' ? helperDeclined() : helperNoSummary();
}

/** What a helper's record shows of a call: its step's words and the cells its arguments name. */
const shownCall: ShownCall = (name, input) => JSON.stringify([describeToolSubject({ name, input }, translate), TOOL_FACTS.footprint(input)]);

/** Summarizes edits, operation outcomes and terminal error class from the child log and keeps the
 *  helper's record, with the child's write calls by how they settled: left as called, or refused or
 *  rolled back. */
export function childDetail(childLog: SessionLog, helper: HelperIdentity): { detail: ToolResultDetail; writes: Pick<HelperReport, 'landed' | 'refused'> } {
  let cells = 0;
  let objects = 0;
  let reverted = false;
  let partialRevert = false;
  let retained = false;
  const childOps: NonNullable<ToolResultDetail['childOps']> = [];
  let childError: ErrorClass | undefined;
  const writes = { landed: 0, refused: 0 };
  for (const e of eventsOf(childLog)) {
    if (e.kind === 'incident') { childError = e.error.cls; continue; }
    if (e.kind !== 'toolResult') continue;
    if (retainedWrite(e)) retained = true;
    cells += e.detail?.cells ?? 0;
    objects += e.detail?.objects ?? 0;
    if (e.detail?.reverted) reverted = true;
    if (e.detail?.partialRevert) partialRevert = true;
    const status = resultStatus(e);
    if (e.write) { if (status === 'ok') writes.landed++; else writes.refused++; }
    childOps.push({
      name: e.name,
      // A region refusal counts as a failed call in the hand-over's summed result.
      status: status === 'blocked' ? 'error' : status,
      ...(e.detail?.skill ? { skill: e.detail.skill } : {}),
    });
  }
  const detail: ToolResultDetail = { helper: { ...helper, events: helperTrail(eventsOf(childLog), shownCall) } };
  if (cells > 0) detail.cells = cells;
  if (objects > 0) detail.objects = objects;
  if (reverted) detail.reverted = true;
  if (partialRevert || (reverted && retained)) detail.partialRevert = true;
  if (childOps.length > 0) detail.childOps = childOps;
  if (childError) detail.childError = childError;
  return { detail, writes };
}

/** The incident a failed child job ended on, if it logged one. */
export function childFault(childLog: SessionLog): TurnError | undefined {
  const incident = [...eventsOf(childLog)].reverse().find((e) => e.kind === 'incident');
  return incident?.kind === 'incident' ? incident.error : undefined;
}

export function helperStatus(outcome: JobOutcome | 'paused', refused: number): HelperStatus {
  if (outcome === 'capped') return 'capped';
  if (outcome === 'done') return refused > 0 ? 'partial' : 'done';
  // An incident, or a stop that cut the helper with its job.
  return 'failed';
}

/** The cells a helper may edit: the brief's rectangle cut to the map, and to the user's painted
 *  region when there is one. */
export function helperRegion(state: GridState, rect: HelperBounds, userRegion: readonly MacroCoord[]): MacroCoord[] {
  const x1 = Math.max(0, rect.x1), x2 = Math.min(state.template.width - 1, rect.x2);
  const y1 = Math.max(0, rect.y1), y2 = Math.min(state.template.height - 1, rect.y2);
  if (userRegion.length > 0) return userRegion.filter((c) => c.x >= x1 && c.x <= x2 && c.y >= y1 && c.y <= y2);
  const cells: MacroCoord[] = [];
  for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) cells.push({ x, y });
  return cells;
}

/** What stands in `region`: its cells with terrain under them, and the objects anchored in it. */
export function regionCensus(state: GridState, region: readonly MacroCoord[]): { objects: number; terrain: number } {
  const inside = new Set(region.map((c) => cellKey(c.x, c.y)));
  let terrain = 0;
  for (const c of region) {
    const g = groundUnder(state, c.x, c.y);
    if (g.kind !== 'bare' && g.kind !== 'off') terrain++;
  }
  let objects = 0;
  for (const o of state.objects.values()) {
    if (inside.has(cellKey(Math.floor(o.position.x), Math.floor(o.position.y)))) objects++;
  }
  return { objects, terrain };
}

export type BriefArgs = Infer<(typeof TOOLS)[typeof PROTOCOL.delegate]['input']>;

/** A name for a brief that came without one: the opening clause of its goal, or its first words when that is too short to read. */
export function briefName(goal: string): string {
  const clause = (goal.split(/[\u3002\uff0c\uff1b\uff1a\n]|[.,;:](?=\s|$)/)[0] ?? '').trim();
  return (clause.length >= 3 ? clause : goal).slice(0, 24).trim();
}

/** A brief's list with blank items dropped, or nothing where none remain. */
export function briefList(items: readonly string[] | undefined): string[] | undefined {
  const kept = (items ?? []).map((item) => item.trim()).filter((item) => item !== '');
  return kept.length > 0 ? kept : undefined;
}

/** Mirrors child approval gates into the visible parent log and forwards each answer back. */
export function bridgeChildGates(childLog: SessionLog, parentLog: SessionLog, signal: AbortSignal): () => void {
  const mirrored = new Set<string>();
  let scanned = 0;
  const scan = (): void => {
    const events = eventsOf(childLog);
    for (; scanned < events.length; scanned++) {
      const e = events[scanned];
      if (!e || e.kind !== 'gateAsked' || mirrored.has(e.gateId)) continue;
      mirrored.add(e.gateId);
      const childGateId = e.gateId;
      const parentGateId = askGate(parentLog, {
        scope: e.scope,
        summary: translate('agent.helper_gate', { helper: translate('agent.helper'), summary: e.summary }),
        ...(e.offersRest ? { offersRest: true as const } : {}),
      });
      awaitGate(parentLog, parentGateId, signal)
        .then(({ answer, words }) => {
          try { answerGate(childLog, childGateId, answer, words); } catch { /* child settled another way (e.g. abort) already */ }
        })
        .catch(() => { /* the parent-side wait aborted; the child's own awaitGate rejects off the same signal */ });
    }
  };
  const unsubscribe = subscribe(childLog, scan);
  scan(); // covers the (normally impossible) case of a gate already asked before this subscribed
  return unsubscribe;
}

/** The helpers of one job: the gate that lets one edit reach the map at a time. */
export interface Team {
  enter<T>(edit: () => Promise<T>): Promise<T>;
  /** Whether an edit holds the map or waits for it, so the next to enter waits its turn. */
  busy(): boolean;
}

/** Helpers think at the same time and edit in turn: each tool call waits for the one before it to settle. */
export function createTeam(): Team {
  let last: Promise<unknown> = Promise.resolve();
  let entered = 0;
  return {
    enter(edit) {
      entered++;
      const mine = last.then(edit, edit).finally(() => { entered--; });
      last = mine.catch(() => undefined);
      return mine;
    },
    busy: () => entered > 0,
  };
}

/** The share of the model's context window a lead's conversation may fill and still be forked. A fork's every
 *  request carries that conversation whole, so past this a helper starts fresh instead: nearer the window, the fork's
 *  first turns would be summarised away or refused for their size. */
const FORK_CONTEXT_SHARE = 0.5;

/** The turn that holds the brief `callId`, the lead's latest. */
function briefTurn(log: SessionLog, callId: string): AssistantEvent | undefined {
  const turn = [...eventsOf(log)].reverse().find((e): e is AssistantEvent => e.kind === 'assistant');
  return turn?.parts.some((p) => p.kind === 'tool' && p.callId === callId) ? turn : undefined;
}

/**
 * What a helper forked at the brief `callId` inherits: the lead's conversation as the lead's own next request would
 * replay it, through the turn that holds the brief. Calls of that turn with no result yet are answered in the harness's
 * words, the helper's own brief as its start and the rest as not its own. None when the lead cannot be forked: its
 * tool list is unknown, the brief's turn is not its latest, or its conversation fills too much of the window.
 */
export function inheritedBy(delegate: DelegateOpts, callId: string): { messages: ProviderMessage[]; at: number } | undefined {
  const turn = delegate.tools && briefTurn(delegate.log, callId);
  if (!turn) return undefined;
  // The loop's own measure of the replay: what the provider counted where it said, an estimate elsewhere.
  const { messages, total } = requestWindow(delegate.log, {
    contextWindow: delegate.capabilities?.context, maxTurns: delegate.maxTurns,
    ...(delegate.orderContextEnd ? { orderContextEnd: delegate.orderContextEnd } : {}), ...(delegate.readsPictures === false ? { readsPictures: false } : {}),
  });
  if (total > (delegate.capabilities?.context ?? DEFAULT_CONTEXT_TOKENS) * FORK_CONTEXT_SHARE) return undefined;
  const last = messages[messages.length - 1];
  if (last?.role !== 'tool' || !last.results.some((r) => r.callId === callId)) return undefined;
  const answered = new Set(eventsOf(delegate.log).flatMap((e) => (e.kind === 'toolResult' && e.seq > turn.seq ? [e.callId] : [])));
  const results = last.results.map((r) => (answered.has(r.callId) ? r
    : { callId: r.callId, name: r.name, content: forkTurnResult(r.callId === callId), isError: false }));
  return { messages: [...messages.slice(0, -1), { role: 'tool', results }], at: turn.seq };
}
