import { append, createLog, deepFreeze, eventsOf, type SessionLog } from '../core/log';
import { isCallResolved, isJobActive } from '../core/loop/job/job-reads';
import { jobEvents } from '../core/loop/job/job-reads';
import { clearedWhilePending } from '../core/loop/request/nudges';
import { deriveHold } from '../core/phase/phase-fold';

/** Resuming must re-plan interrupted operations rather than replay decisions made with erased context. */
function retirePendingCalls(log: SessionLog): void {
  const recent = jobEvents(log);
  const last = [...recent].reverse().find((e) => e.kind === 'assistant');
  if (!last || last.kind !== 'assistant') return;
  const after = recent.filter((e) => e.seq > last.seq);
  for (const part of last.parts) {
    if (part.kind !== 'tool' || isCallResolved(after, part.callId)) continue;
    for (const e of after) {
      if (e.kind === 'gateAsked' && e.callId === part.callId
        && !after.some((answer) => answer.kind === 'gateAnswered' && answer.gateId === e.gateId)) {
        append(log, { kind: 'gateAnswered', gateId: e.gateId, answer: 'skip' });
      }
    }
    append(log, {
      kind: 'toolResult', callId: part.callId, name: part.name, turnSeq: last.seq, isError: true, write: false,
      content: clearedWhilePending(),
      detail: { damper: true },
    });
  }
}

/** Erasure replaces the log so in-flight requests cannot append into the retained conversation. */
export function eraseRecords(log: SessionLog, cleared: ReadonlySet<number>): SessionLog {
  if (cleared.size === 0) return log;
  const events = eventsOf(log);
  const bySeq = new Map(events.map((e) => [e.seq, e]));
  const deleted = new Set([...cleared].filter((seq) => Number.isSafeInteger(seq) && seq > 0
    && (!bySeq.has(seq) || bySeq.get(seq)?.kind === 'order')));
  if (deleted.size === 0) return log;
  // Deleted order markers also identify partial records left by storage quota pruning.
  const boundaries = [...new Set([
    ...events.filter((e) => e.kind === 'order').map((e) => e.seq), ...deleted,
  ])].sort((a, b) => a - b);
  const firstDeleted = Math.min(...deleted);
  let boundary = -1;
  let changed = false;
  const retained = events.filter((e) => {
    while (boundary + 1 < boundaries.length && boundaries[boundary + 1]! <= e.seq) boundary++;
    // A rewind belongs to the job it names, wherever in the log it was recorded.
    const remove = deleted.has(e.kind === 'rewound' ? e.orderSeq : boundaries[boundary] ?? -1)
      || e.kind === 'compaction' && e.seq > firstDeleted;
    changed ||= remove;
    return !remove;
  }).map((e) => {
    // Opaque provider reasoning can carry earlier context even when visible text does not.
    if (e.kind !== 'assistant' || e.seq < firstDeleted || e.raw === undefined) return e;
    const { raw: _raw, rawModel: _rawModel, ...neutral } = e;
    changed = true;
    return deepFreeze(neutral);
  });
  if (!changed) return log;
  const next = createLog(log.now);
  next.events.push(...retained);
  next.nextSeq = log.nextSeq;
  if (log.since !== undefined) next.since = log.since;
  if (log.unplaced === true) next.unplaced = true;
  // A job that can still go on plans its pending calls again, whether it runs or is held.
  const running = isJobActive(next);
  if (running || deriveHold(next) !== undefined) {
    retirePendingCalls(next);
    if (running) append(next, { kind: 'paused' });
  }
  return next;
}
