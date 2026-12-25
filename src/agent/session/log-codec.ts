/**
 * The stored session envelope: a versioned copy of the log without provider raw blocks or result
 * images, reasoning kept as bounded digests, a loop-authored note marked as one and the app's reply
 * to a refused order marked as local. A helper's trail on its call's result is stored by the same rules.
 */
import { deepFreeze, eventsOf, type SessionLog } from '../core/log';
import { NOTE_MARK } from '../core/loop/request/nudges';
import { REASONING_EXCERPT_CHARS, type Part, type SessionEvent, type ToolResultDetail } from '../core/types';
import { validStoredEvents } from './validate-log';

/** The envelope version; the record marks stored beside the log carry it too. */
export const LOG_VERSION = 3;

/** A type alias, so that the envelope is also a plain JSON record to a file that carries it. */
export type StoredEnvelope = { v: number; events: SessionEvent[]; nextSeq?: number; since?: number; unplaced?: true };

/** Stores a reasoning excerpt with its original length and marks the persisted part complete. */
function digestReasoning(p: Part): Part {
  if (p.kind !== 'reasoning') return p;
  return {
    kind: 'reasoning',
    text: p.text.slice(0, REASONING_EXCERPT_CHARS),
    done: true,
    chars: p.chars ?? p.text.length,
  };
}

/** A stored event with a failed result that was a loop-authored note carrying `detail.loopNote`,
 *  which results stored before that field lack. */
function upgradeStored(e: SessionEvent): SessionEvent {
  if (e.kind !== 'toolResult') return e;
  if (!e.isError || e.detail?.loopNote || !e.content.trimStart().startsWith(NOTE_MARK)) return e;
  return { ...e, detail: { ...e.detail, loopNote: true } };
}

/** Marks the app's reply to an order its text check refused in a record stored before that reply
 *  carried `local`: a finished job of one turn of words whose end kept none, which a model's own
 *  closing words never left. */
function markLocalReplies(events: SessionEvent[]): SessionEvent[] {
  return events.map((e, i) => {
    if (e.kind !== 'assistant' || e.local || e.stop !== 'stop' || events[i - 1]?.kind !== 'order') return e;
    const end = events[i + 1];
    if (end?.kind !== 'jobEnd' || end.outcome !== 'done' || end.summary !== undefined) return e;
    const [only, ...more] = e.parts;
    return more.length === 0 && only?.kind === 'text' && only.text.trim() !== '' ? { ...e, local: true as const } : e;
  });
}

/** An order with only the fact that pictures stood with it, as storage keeps it. */
function withoutPixels(e: SessionEvent): SessionEvent {
  return e.kind === 'order' && e.pictures !== undefined ? { ...e, pictures: e.pictures.map(({ from }) => ({ from })) } : e;
}

function stripForStorage(e: SessionEvent): SessionEvent {
  const copy: Record<string, unknown> = { ...e };
  delete copy.raw;
  delete copy.rawModel; // Meaningful only with the omitted raw blocks.
  if (copy.kind === 'toolResult') {
    delete copy.image;
    delete copy.scene;
    const detail = copy.detail as ToolResultDetail | undefined;
    if (detail?.helper) copy.detail = { ...detail, helper: { ...detail.helper, events: detail.helper.events.map(stripForStorage) } };
  }
  if (copy.kind === 'order') return withoutPixels(e);
  if (copy.kind === 'assistant') copy.parts = (copy.parts as Part[]).map(digestReasoning);
  return copy as unknown as SessionEvent;
}

/** Each frozen event's stored JSON: an event never changes once appended, so a save while a job runs
 *  encodes only the events appended since the last one. */
const storedJson = new WeakMap<SessionEvent, string>();

function storedEventJson(e: SessionEvent): string {
  const hit = storedJson.get(e);
  if (hit !== undefined) return hit;
  const json = JSON.stringify(stripForStorage(e));
  if (Object.isFrozen(e)) storedJson.set(e, json);
  return json;
}

/** `JSON.stringify` of the `StoredEnvelope`, assembled from the events' cached encodings. */
export function serializeLog(log: SessionLog): string {
  const events = eventsOf(log).map(storedEventJson).join(',');
  const since = log.since === undefined ? '' : `,"since":${JSON.stringify(log.since)}${log.unplaced === true ? ',"unplaced":true' : ''}`;
  return `{"v":${JSON.stringify(LOG_VERSION)},"events":[${events}],"nextSeq":${JSON.stringify(log.nextSeq)}${since}}`;
}

/** `log` as the `StoredEnvelope` value `serializeLog` writes. */
export function storedEnvelope(log: SessionLog): StoredEnvelope {
  return JSON.parse(serializeLog(log)) as StoredEnvelope;
}

/** The log a stored envelope holds, or null when it is unreadable, of another version or invalid. */
export function deserializeLog(raw: string | null, now: () => number = Date.now): SessionLog | null {
  if (raw === null) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  return logOfEnvelope(parsed, now);
}

/** The log a parsed envelope holds, or null when it is of another version or invalid. */
export function logOfEnvelope(parsed: unknown, now: () => number = Date.now): SessionLog | null {
  if (!parsed || typeof parsed !== 'object') return null;
  const { v, events, nextSeq, since, unplaced } = parsed as Partial<StoredEnvelope>;
  if (v !== LOG_VERSION || !validStoredEvents(events)) return null;
  // A picture is kept by the page that took it: whatever a stored order names as one is never read in.
  const frozen = markLocalReplies(events).map((e) => deepFreeze(upgradeStored(withoutPixels(e)))) as SessionEvent[];
  const maxSeq = frozen.reduce((m, e) => Math.max(m, e.seq), 0);
  if (nextSeq !== undefined && (!Number.isSafeInteger(nextSeq) || nextSeq <= maxSeq)) return null;
  const next = nextSeq ?? maxSeq + 1;
  // A place past the log's end, or none at all, says nothing: every order then counts by the map it names.
  const placed = typeof since === 'number' && Number.isSafeInteger(since) && since >= 1 && since <= next;
  const from = placed ? { since, ...(unplaced === true ? { unplaced } : {}) } : {};
  return { events: frozen, now, nextSeq: next, ...from, listeners: new Set() };
}
