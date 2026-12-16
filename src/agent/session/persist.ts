/**
 * Persists the session envelope (`log-codec.ts`) under quota pressure and restores an interrupted
 * job as held. The marks of cleared records live beside the log and share its lifecycle.
 */
import { readPref, removePref, writePref } from '../../platform/storage/prefs';
import { append, eventsOf, type SessionLog } from '../core/log';
import { isJobActive, jobOutside } from '../core/loop/job/job-reads';
import type { SessionEvent } from '../core/types';
import { deserializeLog, LOG_VERSION, serializeLog } from './log-codec';

/** Keeps the latest compacted window plus the newest pre-window load of each active skill. */
function prunedBeforeLastCompaction(events: readonly SessionEvent[]): SessionEvent[] {
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i]?.kind !== 'compaction') continue;
    const newestBySkill = new Map<string, SessionEvent>();
    for (const e of events.slice(0, i)) {
      if (e.kind === 'toolResult' && !e.isError && e.detail?.skill) newestBySkill.set(e.detail.skill.name, e);
    }
    const kept = [...newestBySkill.values()].sort((a, b) => a.seq - b.seq);
    return [...kept, ...events.slice(i)];
  }
  return [...events];
}

/** Outcome of the normal write and its one quota-pruned retry. */
export type StorageHealth = 'saved' | 'pruned' | 'lost';

export function saveLog(log: SessionLog): StorageHealth {
  if (writePref('agentLogV3', serializeLog(log))) return 'saved';
  // Retry once with the compacted window if the full log cannot be stored.
  const pruned: SessionLog = { ...log, events: prunedBeforeLastCompaction(eventsOf(log)) };
  return writePref('agentLogV3', serializeLog(pruned)) ? 'pruned' : 'lost';
}

/** Record IDs removed from history. */
interface RecordMarks { cleared: readonly number[] }

export const NO_MARKS: RecordMarks = { cleared: [] };

interface StoredMarks { v: number; cleared: number[] }

const seqList = (value: unknown): number[] =>
  (Array.isArray(value) ? value.filter((n): n is number => typeof n === 'number') : []);

export function saveMarks(marks: RecordMarks): void {
  const envelope: StoredMarks = { v: LOG_VERSION, cleared: [...marks.cleared] };
  writePref('agentMarksV3', JSON.stringify(envelope));
}

/** Reads matching-version marks, otherwise returns the empty set. Marks stored with a set of
 *  filed records keep only their cleared ones: those records read as ordinary past jobs. */
export function loadMarks(): RecordMarks {
  const raw = readPref('agentMarksV3');
  if (raw === null) return NO_MARKS;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return NO_MARKS; }
  if (!parsed || typeof parsed !== 'object') return NO_MARKS;
  const { v, cleared } = parsed as Partial<StoredMarks>;
  if (v !== LOG_VERSION) return NO_MARKS;
  return { cleared: seqList(cleared) };
}

/** Removes the marks envelope. */
export function clearMarks(): void {
  removePref('agentMarksV3');
}

/** Reads the stored session and preserves unreadable source bytes for the recovery export. */
export function loadLog(): { log: SessionLog | null; corrupt: boolean; corruptRaw?: string } {
  const raw = readPref('agentLogV3');
  const log = deserializeLog(raw);
  if (!log) {
    return raw !== null ? { log: null, corrupt: true, corruptRaw: raw } : { log: null, corrupt: false };
  }
  // A job the reload cut off is held, as a stop holds it; one already held keeps its own cause. A caller's from
  // outside the app is ended: its connection went with the page, so nobody is left to continue it.
  if (isJobActive(log)) append(log, jobOutside(log) === undefined ? { kind: 'paused', by: 'reload' } : { kind: 'jobEnd', outcome: 'aborted', stoppedBy: 'reload' });
  return { log, corrupt: false };
}
