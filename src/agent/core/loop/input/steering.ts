import { append, eventsOf, type SessionLog } from '../../log';

/** Appends `steer` and returns its seq, the id every later recall/delivery answers by. */
export function queueSteer(log: SessionLog, text: string): number {
  return append(log, { kind: 'steer', text }).seq;
}

/** Appends `steerRecalled` for `steerSeq` and returns true, unless it is already delivered,
 *  already recalled, or not a `steer` event at all, in which case it returns false and appends
 *  nothing: a recall answers a real pending steer or does not touch the log. */
export function recallSteer(log: SessionLog, steerSeq: number): boolean {
  const events = eventsOf(log);
  const isSteer = events.some((ev) => ev.kind === 'steer' && ev.seq === steerSeq);
  if (!isSteer) return false;
  const settled = events.some(
    (ev) =>
      (ev.kind === 'steerRecalled' || ev.kind === 'steerDelivered') && ev.steerSeq === steerSeq,
  );
  if (settled) return false;
  append(log, { kind: 'steerRecalled', steerSeq });
  return true;
}

/** Every queued steer not yet recalled, delivered or refused, in queue order. */
export function undeliveredSteers(log: SessionLog): { seq: number; text: string }[] {
  const events = eventsOf(log);
  const settled = new Set<number>();
  for (const ev of events) {
    if (ev.kind === 'steerRecalled' || ev.kind === 'steerDelivered') settled.add(ev.steerSeq);
    else if (ev.kind === 'noteRefused' && ev.steerSeq !== undefined) settled.add(ev.steerSeq);
  }
  return events
    .filter((ev) => ev.kind === 'steer' && !settled.has(ev.seq))
    .map((ev) => ({ seq: ev.seq, text: (ev as { text: string }).text }));
}

/**
 * Delivers each pending steer the content check lets through and refuses the rest, in queue order,
 * including notes queued while an earlier one was being checked, and returns how many it delivered.
 * `screen` answers the refusal line or null; an unavailable check answers null. Returns early once
 * `signal` aborts.
 */
export async function deliverScreenedSteers(
  log: SessionLog, screen: (text: string) => Promise<string | null>, signal: AbortSignal,
): Promise<number> {
  let delivered = 0;
  for (let next = undeliveredSteers(log)[0]; next; next = undeliveredSteers(log)[0]) {
    const steer = next;
    const reply = await screen(steer.text);
    if (signal.aborted) break;
    // A note recalled while it was checked stays recalled.
    if (!undeliveredSteers(log).some((s) => s.seq === steer.seq)) continue;
    if (reply === null) delivered++;
    append(log, reply === null ? { kind: 'steerDelivered', steerSeq: steer.seq } : { kind: 'noteRefused', steerSeq: steer.seq, reply });
  }
  return delivered;
}

/** Appends `steerDelivered` for every currently pending steer, in queue order, and returns the
 *  count; a second call with nothing new queued appends nothing and returns 0. */
export function deliverSteers(log: SessionLog): number {
  const pending = undeliveredSteers(log);
  for (const { seq } of pending) append(log, { kind: 'steerDelivered', steerSeq: seq });
  return pending.length;
}

/** Takes every pending steer out of the queue and returns their texts in queue order: the notes of
 *  a job whose loop is over, which go back to the user and are never read by a later job. */
export function returnSteers(log: SessionLog): string[] {
  const unread = undeliveredSteers(log);
  for (const { seq } of unread) append(log, { kind: 'steerRecalled', steerSeq: seq, returned: true });
  return unread.map((steer) => steer.text);
}

/** The notes `returnSteers` handed back that nothing typed has followed: no order, note or
 *  continuation since. A session read from storage gives these to the composer again, since the
 *  text handed back lives in memory until it is sent. */
export function returnedSteers(log: SessionLog): string[] {
  const events = eventsOf(log);
  const seqs: number[] = [];
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i]!;
    if (ev.kind === 'order' || ev.kind === 'steer' || ev.kind === 'resumed') break;
    if (ev.kind === 'steerRecalled' && ev.returned) seqs.unshift(ev.steerSeq);
  }
  return seqs.flatMap((seq) => {
    const steer = events.find((ev) => ev.seq === seq);
    return steer?.kind === 'steer' ? [steer.text] : [];
  });
}
