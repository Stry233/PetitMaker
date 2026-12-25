/**
 * Persists the session envelope (`log-codec.ts`) under quota pressure and restores an interrupted
 * job as held. The marks of cleared records live beside the log and share its lifecycle. Both are
 * kept with the tab's map (`editor/live/tab-map.ts`): stored with its record and read back from it,
 * so a session comes back with its map and no other map shows it. Where the browser keeps one map
 * the slot's keys hold them and every call here answers before it returns; where maps are records
 * the answers come later, and a session whose map is not stored yet is saved once it is.
 */
import { liveMaps, liveTabMap, subscribeTabMap } from '../../editor/live/tab-map';
import { autosave } from '../../editor/live/autosave';
import { useEditorStore } from '../../state/store';
import { MAP_ATTACHMENTS } from '../../io/storage/maps/map-backend';
import { after } from '../../platform/async/after-value';
import { append, eventsOf, type SessionLog } from '../core/log';
import { isJobActive, jobOutside } from '../core/loop/job/job-reads';
import type { SessionEvent } from '../core/types';
import { eraseRecords } from './erase-records';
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

/** The map, as the tab counts its maps, whose session holds something no record could take yet;
 *  null while nothing is owed. */
let owedTo: number | null = null;

/** Whether a session is kept with one map among several, so that a map coming back replaces the session on screen. */
export function sessionKeptByMap(): boolean {
  return liveMaps().kind === 'many';
}

/** Calls `save` with the map a session is owed to once the tab stands with a stored map, on the
 *  tab's own word, which a new map gives right after the write that makes its record is issued;
 *  returns the stop. What `save` keeps then is written behind that write, and for a map the tab has
 *  left since it is kept nowhere (`saveLog`). */
export function whenSessionMapStored(save: (made: number) => void): () => void {
  return subscribeTabMap(() => {
    if (owedTo === null || liveTabMap().state().status !== 'own') return;
    const made = owedTo;
    owedTo = null;
    save(made);
  });
}

/** The map the tab has now, as the tab counts its maps: what a session is made on. */
export function tabMapNow(): number {
  return liveTabMap().made();
}

/** Calls `left` whenever the tab stands with no stored map, as it does once it has left its map for
 *  a new one, which goes on with the session on screen; returns the stop. */
export function whenTabHasNoMap(left: () => void): () => void {
  return subscribeTabMap(() => { if (liveTabMap().state().status === 'none') left(); });
}

/** Stores `log` with the map it was made on (`made`, the tab's map now where none is given);
 *  `flushing` as the page is hidden or left. A session whose map is not stored is not stored either,
 *  and is owed to the map (`whenSessionMapStored`); one whose map the tab has left since is stored
 *  with no map, the shorter form tried after a refusal included. */
export function saveLog(log: SessionLog, flushing = false, made: number = tabMapNow()): StorageHealth | Promise<StorageHealth> {
  const tab = liveTabMap();
  return after(tab.keep(MAP_ATTACHMENTS.assistantLog, serializeLog(log), flushing, made), (first) => {
    if (first === 'unkept') {
      owedTo = eventsOf(log).length > 0 ? made : null;
      // A conversation has no place until its map has a record: the map on screen is stored for
      // it, a fresh one included, and the session follows that first save (`whenSessionMapStored`).
      const onScreen = useEditorStore.getState().gridState;
      if (owedTo !== null && onScreen && liveTabMap().state().status === 'none') autosave.keepAnyway(onScreen);
    }
    if (first === 'stored' || first === 'unkept' || first === 'left') return 'saved';
    // Retry once with the compacted window if the full log cannot be stored.
    const pruned: SessionLog = { ...log, events: prunedBeforeLastCompaction(eventsOf(log)) };
    return after(tab.keep(MAP_ATTACHMENTS.assistantLog, serializeLog(pruned), flushing, made), (second): StorageHealth => (
      second === 'stored' ? 'pruned' : second === 'left' ? 'saved' : 'lost'));
  });
}

/** Record IDs removed from history. */
interface RecordMarks { cleared: readonly number[] }

export const NO_MARKS: RecordMarks = { cleared: [] };

interface StoredMarks { v: number; cleared: number[] }

const seqList = (value: unknown): number[] =>
  (Array.isArray(value) ? value.filter((n): n is number => typeof n === 'number') : []);

/** `marks` as they are stored. */
function marksText(marks: RecordMarks): string {
  return JSON.stringify({ v: LOG_VERSION, cleared: [...marks.cleared] } satisfies StoredMarks);
}

/** Stores `marks` with the map their session was made on (`made`), as `saveLog` stores its log:
 *  with no map once the tab has left that one. */
export function saveMarks(marks: RecordMarks, made: number): void {
  void liveTabMap().keep(MAP_ATTACHMENTS.assistantMarks, marksText(marks), false, made);
}

/** Reads matching-version marks, otherwise returns the empty set. Marks stored with a set of
 *  filed records keep only their cleared ones: those records read as ordinary past jobs. */
export function loadMarks(): RecordMarks | Promise<RecordMarks> {
  return after(liveTabMap().kept(MAP_ATTACHMENTS.assistantMarks), marksOf);
}

function marksOf(raw: string | null): RecordMarks {
  if (raw === null) return NO_MARKS;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return NO_MARKS; }
  if (!parsed || typeof parsed !== 'object') return NO_MARKS;
  const { v, cleared } = parsed as Partial<StoredMarks>;
  if (v !== LOG_VERSION) return NO_MARKS;
  return { cleared: seqList(cleared) };
}

/** Removes the marks envelope of the map `made` counts, and of none once the tab has left it. */
export function clearMarks(made: number): void {
  void liveTabMap().keep(MAP_ATTACHMENTS.assistantMarks, null, false, made);
}

/** A stored session as read: its log, or the unreadable source bytes kept for the recovery export. */
export interface StoredSession { log: SessionLog | null; corrupt: boolean; corruptRaw?: string }

/** Reads the session stored with the tab's map, which replaces whatever the session on screen still owed. */
export function loadLog(): StoredSession | Promise<StoredSession> {
  owedTo = null;
  return after(liveTabMap().kept(MAP_ATTACHMENTS.assistantLog), sessionOf);
}

function sessionOf(raw: string | null): StoredSession {
  const log = deserializeLog(raw);
  if (!log) {
    return raw !== null ? { log: null, corrupt: true, corruptRaw: raw } : { log: null, corrupt: false };
  }
  // A session stored without the place its map's orders count from was stored by a version that kept
  // none: which of its jobs were given on this very map is unknown, so none counts as this map's.
  if (log.since === undefined) {
    log.since = log.nextSeq;
    log.unplaced = true;
  }
  // A job the reload cut off is held, as a stop holds it; one already held keeps its own cause. A caller's from
  // outside the app is ended: its connection went with the page, so nobody is left to continue it.
  if (isJobActive(log)) append(log, jobOutside(log) === undefined ? { kind: 'paused', by: 'reload' } : { kind: 'jobEnd', outcome: 'aborted', stoppedBy: 'reload' });
  return { log, corrupt: false };
}

/** An order whose record is cleared, as every copy of the session holds it: its place in the log and
 *  the moment it was given. */
interface ClearedOrder { seq: number; at: number }

/**
 * Erases the records of `orders` from the copy of this session each other stored map keeps. A map
 * the tab left for a new one keeps the session as it stood then, so a record cleared afterwards
 * would come back with that map: its events leave that map's stored log now, and its mark joins
 * that map's marks. A copy is known by an order at the same place in its log given at the same
 * moment, so another session's record is never taken for one. A map that keeps a copy is held for
 * this tab while the copy is read again and written, as a rename holds it, so no tab opens it with
 * the record in hand; a map that keeps none is only read, and one another tab has open is that
 * tab's to write and is left as it is. Where the browser keeps one map there is no copy.
 */
export async function eraseKeptCopies(orders: readonly ClearedOrder[]): Promise<void> {
  const maps = liveMaps();
  if (maps.kind !== 'many' || orders.length === 0) return;
  const tab = liveTabMap();
  const entries = await maps.list();
  const own = tab.state().id;
  /** The orders of `orders` that `log` holds a copy of, by their place in it. */
  const copied = (log: SessionLog | null): number[] => {
    if (!log) return [];
    const given = new Map(eventsOf(log).flatMap((event) => (event.kind === 'order' ? [[event.seq, event.at] as const] : [])));
    return orders.filter((order) => given.get(order.seq) === order.at).map((order) => order.seq);
  };
  for (const entry of entries) {
    if (entry.id === own || entry.unreadable) continue;
    // One map whose copy cannot be read or written leaves the maps after it their turn.
    try {
      // Most maps keep no copy: such a map is read and left free, neither held nor claimed.
      if (copied(deserializeLog(await maps.attachment(entry.id, MAP_ATTACHMENTS.assistantLog))).length === 0) continue;
      await tab.holding(entry.id, async () => {
        const log = deserializeLog(await maps.attachment(entry.id, MAP_ATTACHMENTS.assistantLog));
        const found = copied(log);
        if (!log || found.length === 0) return;
        const marks = marksOf(await maps.attachment(entry.id, MAP_ATTACHMENTS.assistantMarks));
        const cleared = [...new Set([...marks.cleared, ...found])];
        const retained = serializeLog(eraseRecords(log, new Set(cleared)));
        // A record this page has not read whole takes no write until it has (`MapLibrary.setAttachment`).
        if ((await maps.setAttachment(entry.id, MAP_ATTACHMENTS.assistantLog, retained)) === 'refused') {
          await maps.read(entry.id);
          await maps.setAttachment(entry.id, MAP_ATTACHMENTS.assistantLog, retained);
        }
        await maps.setAttachment(entry.id, MAP_ATTACHMENTS.assistantMarks, marksText({ cleared }));
      });
    } catch (err) {
      console.error(`[agent] a cleared record could not be erased from the copy map ${entry.id} keeps`, err);
    }
  }
}
