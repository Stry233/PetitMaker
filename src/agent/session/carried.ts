/**
 * The session as a map file carries it, both ways, in one form: the jobs given on the map, each
 * event built anew from the fields named here and no others. Nothing is taken as written, on the way
 * out or in: a field this file does not name is left behind, a nested value is copied to a bound
 * depth, every event is numbered again in order, and a kind that speaks in the harness's own voice
 * (a summary, a loop note, a suggested reply) or acts on the page (the annotations layer) is dropped.
 * Out, that leaves the orders, replies, tool calls and results, plans, questions and answers; no key,
 * raw block, picture, map context, token count, provider's error text or failed connection. In, a
 * file's record is text from outside: built anew here, whatever its size, then made a past record
 * that acts on nothing (every job ended, no map named, each order marked as carried).
 */
import { isRecord } from '../../core/base/guards';
import { append, deepFreeze, eventsOf, type SessionLog } from '../core/log';
import { undeliveredSteers } from '../core/loop/input/steering';
import { unsentSeqs } from '../core/loop/job/job-reads';
import { foldedPhase, phaseFold } from '../core/phase/phase-fold';
import { REASONING_EXCERPT_CHARS, type SessionEvent } from '../core/types';
import { LOG_VERSION, logOfEnvelope, storedEnvelope, type StoredEnvelope } from './log-codec';

/** How deep a value taken from an event may nest (a call's arguments, a result's detail): deeper is
 *  no record this app wrote. A conversation's size is held to nothing here; what a file holds of
 *  one is (`io/save/sections/conversation.ts:MAX_CONVERSATION_BYTES`). */
const CARRIED_DEPTH = 12;

type Raw = Record<string, unknown>;

/** Thrown where a record cannot be rebuilt as one this app wrote; never leaves this module. */
class Unfit extends Error {}

/** `value` copied as plain JSON no deeper than `depth`: anything else is not a record this app wrote. */
function plain(value: unknown, depth: number = CARRIED_DEPTH): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') { if (!Number.isFinite(value)) throw new Unfit(); return value; }
  if (depth <= 0) throw new Unfit();
  if (Array.isArray(value)) return value.map((item) => plain(item, depth - 1));
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item, depth - 1)]));
  throw new Unfit();
}

/** The fields `names` of `raw` that it holds, each copied as plain JSON. */
function named(raw: Raw, names: readonly string[]): Raw {
  return Object.fromEntries(names.filter((name) => raw[name] !== undefined).map((name) => [name, plain(raw[name])]));
}

const RESULT_DETAIL = [
  'cells', 'objects', 'reverted', 'regionBlocked', 'partialRevert', 'banner', 'skill', 'verified', 'sketched', 'work', 'damper',
  'repeatRefused', 'loopNote', 'withheld', 'deferred', 'halted', 'childOps', 'childError', 'violations', 'history', 'changed',
] as const;

/** One part of a reply: its words, a reasoning excerpt, or a call with its arguments. */
function part(raw: unknown): Raw {
  if (!isRecord(raw)) throw new Unfit();
  if (raw.kind === 'text') return { kind: 'text', ...named(raw, ['text', 'done']) };
  if (raw.kind === 'reasoning') {
    const text = typeof raw.text === 'string' ? raw.text.slice(0, REASONING_EXCERPT_CHARS) : raw.text;
    return { kind: 'reasoning', text, done: true, ...named(raw, ['chars']) };
  }
  if (raw.kind === 'tool') return { kind: 'tool', ...named(raw, ['callId', 'name', 'input', 'argsDone']) };
  throw new Unfit();
}

/** A failed turn's error: its class alone. What a provider worded names its model, an account or an address. */
const errorClass = (raw: unknown): Raw => ({ cls: isRecord(raw) ? raw.cls : undefined, detail: '' });

/** A result's detail; a helper's trail is rebuilt as a log of its own, and a helper briefs none. */
function detail(raw: unknown, inHelper: boolean): Raw | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) throw new Unfit();
  const helper = raw.helper;
  if (helper === undefined || inHelper) return named(raw, RESULT_DETAIL);
  if (!isRecord(helper) || !Array.isArray(helper.events)) throw new Unfit();
  return { ...named(raw, RESULT_DETAIL), helper: { ...named(helper, ['label', 'task', 'turns', 'area']), events: rebuilt(helper.events, true, false) } };
}

/** The fields each carried kind keeps beside its number and time; a kind not listed is dropped. */
const KEPT: Readonly<Record<string, (raw: Raw, inHelper: boolean) => Raw>> = {
  order: (raw) => ({ ...named(raw, ['text', 'region', 'outside']), mapContext: '' }),
  assistant: (raw) => ({
    parts: Array.isArray(raw.parts) ? raw.parts.map(part) : raw.parts, ...named(raw, ['stop', 'quirks']),
    ...(raw.error === undefined ? {} : { error: errorClass(raw.error) }),
  }),
  toolResult: (raw, inHelper) => {
    const kept = detail(raw.detail, inHelper);
    return { ...named(raw, ['callId', 'name', 'content', 'isError', 'write', 'turnSeq']), ...(kept ? { detail: kept } : {}) };
  },
  steer: (raw) => named(raw, ['text']),
  steerRecalled: (raw) => named(raw, ['steerSeq']),
  steerDelivered: (raw) => named(raw, ['steerSeq']),
  gateAsked: (raw) => named(raw, ['gateId', 'scope', 'callId', 'summary', 'turnSeq', 'quickAnswers', 'options', 'offersRest', 'call']),
  gateAnswered: (raw) => named(raw, ['gateId', 'answer', 'words']),
  plan: (raw) => ({ stages: Array.isArray(raw.stages) ? raw.stages.map((stage) => (isRecord(stage) ? named(stage, ['label']) : stage)) : raw.stages, ...named(raw, ['revision']) }),
  stage: (raw) => named(raw, ['index']),
  checkpoint: (raw) => named(raw, ['undoIndex', 'label', 'stageIndex']),
  paused: (raw) => named(raw, ['by']),
  resumed: (raw) => named(raw, ['note', 'memoryLost']),
  incident: (raw) => ({ error: errorClass(raw.error) }),
  jobEnd: (raw) => named(raw, ['outcome', 'summary', 'question', 'undoIndex', 'stoppedBy']),
  rewound: (raw) => named(raw, ['orderSeq', 'undoIndex']),
};

/** The fields of a kept event that name another event by its number. */
const NAMES_EVENT = ['steerSeq', 'turnSeq', 'orderSeq'] as const;

/**
 * `events` built anew: the kept kinds from the first order on (`jobs` keeps only what `ofJob` admits,
 * by each event's order), each from its named fields, numbered again from one in the order given. An
 * event that names one left behind is dropped where the name is all it says, and loses the name where
 * it says more. Times are held between zero and now.
 */
function rebuilt(
  events: readonly unknown[], inHelper: boolean, fromFirstOrder: boolean, ofJob: (order: Raw) => boolean = () => true, now: number = Date.now(),
): Raw[] {
  const out: Raw[] = [];
  const renumbered = new Map<unknown, number>();
  let inJob = !fromFirstOrder;
  for (const raw of events) {
    if (!isRecord(raw) || typeof raw.kind !== 'string') throw new Unfit();
    if (raw.kind === 'order') inJob = ofJob(raw);
    const keep = KEPT[raw.kind];
    if (!inJob || !keep) continue;
    const fields = keep(raw, inHelper);
    let dangling = false;
    for (const name of NAMES_EVENT) {
      if (fields[name] === undefined) continue;
      const to = renumbered.get(fields[name]);
      if (to !== undefined) fields[name] = to;
      else if (name === 'turnSeq') delete fields[name];
      else dangling = true;
    }
    if (dangling) continue;
    const seq = out.length + 1;
    renumbered.set(raw.seq, seq);
    const at = typeof raw.at === 'number' && Number.isFinite(raw.at) ? Math.min(Math.max(0, raw.at), now) : 0;
    out.push({ seq, at, kind: raw.kind, ...fields });
  }
  return out;
}

/** Whether an order was given on the map `mapId` names, from the place `since` in its log on: one a
 *  map file brought counts as the map's own, one that names no map or another does not. */
function givenOn(order: Raw, mapId: string | undefined, since: number): boolean {
  if (typeof order.seq !== 'number' || order.seq < since) return false;
  return order.carried === true || (mapId !== undefined && order.mapId === mapId);
}

/** The events of `log` as a file carries them, without the orders the sender's own text check
 *  refused, the notes it refused and the typed answers it refused. */
function withoutRefused(events: readonly SessionEvent[]): unknown[] {
  const unsent = unsentSeqs(events);
  const notes = new Set<number>();
  const answers = new Set<string>();
  for (const e of events) {
    if (e.kind !== 'noteRefused') continue;
    if (e.steerSeq !== undefined) notes.add(e.steerSeq);
    if (e.gateId !== undefined) answers.add(e.gateId);
  }
  /** The order each event belongs to, so that a refused order's whole job stays home. */
  let order: number | undefined;
  return events.flatMap((e): unknown[] => {
    if (e.kind === 'order') order = e.seq;
    if (order !== undefined && unsent.has(order)) return [];
    if (e.kind === 'steer' && notes.has(e.seq)) return [];
    if (e.kind === 'gateAnswered' && answers.has(e.gateId)) return [{ ...e, answer: 'skip', words: undefined }];
    return [e];
  });
}

/** How many jobs `events` hold: their orders. */
const ordersIn = (events: readonly { kind?: unknown }[]): number => events.filter((e) => e.kind === 'order').length;

/** How many jobs of `log` were given on the map `mapId` names: what a file of that map would carry. */
export function jobsOfMap(log: SessionLog, mapId: string | undefined): number {
  const unsent = unsentSeqs(eventsOf(log));
  return eventsOf(log).filter((e) => e.kind === 'order' && !unsent.has(e.seq) && givenOn(e as unknown as Raw, mapId, log.since ?? 1)).length;
}

/** How many jobs of `log` sit below the place its map's orders count from with no word of the map
 *  they were given on (`SessionLog.unplaced`): no file carries them. */
export function unplacedJobs(log: SessionLog): number {
  if (log.unplaced !== true) return 0;
  const unsent = unsentSeqs(eventsOf(log));
  const since = log.since ?? 1;
  return eventsOf(log).filter((e) => e.kind === 'order' && !unsent.has(e.seq) && e.seq < since).length;
}

/** `log` as a file of the map `mapId` names carries it; null where no job was given on that map, or
 *  where a job of it holds a value no carried conversation may (nested deeper than `CARRIED_DEPTH`),
 *  which `jobsOfMap` tells apart. Never throws. */
export function conversationForFile(log: SessionLog, mapId: string | undefined): StoredEnvelope | null {
  if (jobsOfMap(log, mapId) === 0) return null;
  try {
    const stored = storedEnvelope(log).events;
    const events = rebuilt(withoutRefused(stored), false, true, (order) => givenOn(order, mapId, log.since ?? 1), log.now());
    return ordersIn(events) === 0 ? null : { v: LOG_VERSION, events: events as unknown as SessionEvent[], nextSeq: events.length + 1 };
  } catch (e) {
    if (e instanceof Unfit || e instanceof RangeError) return null;
    throw e;
  }
}

/**
 * The log a file's `carried` record holds, or `unreadable` where it is not a record this build reads.
 * The record is built anew and only then read by the stored log's own checks. A job the file left
 * running, held or failed ends here, with no cause named since none happened in this browser: nothing
 * it called or asked is owed, so no call written in a file runs and no continuation takes it up.
 */
export function readCarried(carried: unknown, now: () => number = Date.now): { log: SessionLog } | { refused: 'unreadable' } {
  try {
    if (!isRecord(carried) || carried.v !== LOG_VERSION || !Array.isArray(carried.events)) return { refused: 'unreadable' };
    const events = rebuilt(carried.events, false, true, () => true, now()).map((e) => (e.kind === 'order' ? { ...e, carried: true } : e));
    const read = logOfEnvelope({ v: LOG_VERSION, events, nextSeq: events.length + 1 }, now);
    if (!read || ordersIn(events) === 0) return { refused: 'unreadable' };
    const log: SessionLog = { ...read, events: eventsOf(read).map((e) => deepFreeze(e)) };
    const fold = phaseFold(log);
    if (fold.inJob || fold.hold || foldedPhase(fold) === 'failed') append(log, { kind: 'jobEnd', outcome: 'aborted' });
    // A note its job never read stays in the record and reaches no composer here.
    for (const note of undeliveredSteers(log)) append(log, { kind: 'steerRecalled', steerSeq: note.seq });
    return { log };
  } catch (e) {
    // A value nested past the bound, or past what the engine itself can walk, is not a record of this app's.
    if (e instanceof Unfit || e instanceof RangeError) return { refused: 'unreadable' };
    throw e;
  }
}

/** What tells a job from another, in a session and in a file alike: its order's time and words, which
 *  a file keeps as written (`rebuilt`). */
const jobKey = (order: { at: number; text: string }): string => `${order.at}\n${order.text}`;

/**
 * Appends to `log` the jobs of `carried` (a record `readCarried` made) that `log` does not already
 * hold, in their order, each event keeping its time and numbered on from `log`'s next number; the
 * events already in `log` stay as they are. A job of the file whose order has the time and words of
 * an order `log` holds is that job, from this session or from the same file opened before, and is
 * not added again; an event that names one of its events names that order instead, or follows the
 * rule `rebuilt` has for a name left behind. Where every order of `log` from the one the file's
 * first job matches to its end is one of the file's (the same file opened again with no job given
 * since), returns the number of that order, from which the file's jobs count as the open map's once
 * more; else undefined.
 */
export function appendCarried(log: SessionLog, carried: SessionLog): number | undefined {
  const held = new Map<string, number>();
  for (const e of eventsOf(log)) if (e.kind === 'order') held.set(jobKey(e), e.seq);
  const renumbered = new Map<number, number>();
  /** The orders of `log` that are jobs of the file, held before or added now. */
  const ofFile = new Set<number>();
  let firstHeld: number | undefined;
  let skipping = false;
  for (const e of eventsOf(carried)) {
    if (e.kind === 'order') {
      const heldAs = held.get(jobKey(e));
      if (heldAs !== undefined && ofFile.size === 0) firstHeld = heldAs;
      skipping = heldAs !== undefined;
      if (heldAs !== undefined) renumbered.set(e.seq, heldAs);
      ofFile.add(heldAs ?? log.nextSeq);
    }
    if (skipping) continue;
    const { seq, at, ...fields } = e as unknown as Raw & { seq: number; at: number };
    let dangling = false;
    for (const name of NAMES_EVENT) {
      if (fields[name] === undefined) continue;
      const to = renumbered.get(fields[name] as number);
      if (to !== undefined) fields[name] = to;
      else if (name === 'turnSeq') delete fields[name];
      else dangling = true;
    }
    if (dangling) continue;
    renumbered.set(seq, log.nextSeq);
    log.events.push(deepFreeze({ ...fields, seq: log.nextSeq++, at } as unknown as SessionEvent));
  }
  const again = firstHeld !== undefined && eventsOf(log).every((e) => e.kind !== 'order' || e.seq < firstHeld! || ofFile.has(e.seq));
  for (const listener of log.listeners) listener();
  return again ? firstHeld : undefined;
}

/** How many jobs' conversation `log` holds: its orders. */
export function jobCount(log: SessionLog): number {
  return ordersIn(eventsOf(log));
}

/** The words of `log` that a person, or a caller outside the app, gave: orders, the name such a
 *  caller gave itself, notes and typed answers, one a line. */
export function typedWords(log: SessionLog): string {
  return eventsOf(log).flatMap((e) => {
    if (e.kind === 'order') return e.outside === undefined ? [e.text] : [e.text, e.outside];
    if (e.kind === 'steer') return [e.text];
    if (e.kind === 'gateAnswered') return e.words ? [e.words] : [];
    if (e.kind === 'resumed') return e.note ? [e.note] : [];
    return [];
  }).join('\n');
}
