/** Zustand bridge from the append-only session log and its in-flight stream to React. */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { append, createLog, eventsOf, subscribe, type SessionLog } from '../core/log';
import { helperView, type HelperSource, type HelperView } from '../core/view/helper-view';
import { isJobActive, jobOutside } from '../core/loop/job/job-reads';
import { returnedSteers, returnSteers } from '../core/loop/input/steering';
import { deriveView, type PanelView, type ProjectionFacts } from '../core/view/project-view';
import { jobOwnsMap } from '../core/phase/session-phase';
import { MAP_LEFT, type JobStopCause, type OrderPicture, type Part } from '../core/types';
import { deriveHold } from '../core/phase/phase-fold';
import { deserializeLog, serializeLog } from './log-codec';
import { eraseRecords } from './erase-records';
import { appendCarried } from './carried';
import {
  clearMarks, eraseKeptCopies, loadLog, loadMarks, NO_MARKS, saveLog, saveMarks,
  sessionKeptByMap, whenSessionMapStored, type StorageHealth, type StoredSession, tabMapNow, whenTabHasNoMap,
} from './persist';
import { after } from '../../platform/async/after-value';
import { debouncedWrite } from '../../platform/async/debounced-write';

const SAVE_DEBOUNCE_MS = 500;

/** The storage condition shown to the user: older history pruned to fit, a save lost, or an
 *  unreadable stored session set aside. */
export type StorageNotice = Exclude<StorageHealth, 'saved'> | 'corrupt' | null;

interface AgentSessionState {
  log: SessionLog;
  live: readonly Part[] | null;
  /** When the in-flight turn's parts last moved, in epoch ms; 0 before any did, as in a restored session. */
  liveAt: number;
  epoch: number;
  setLive(parts: readonly Part[] | null): void;
  /** The job's helpers as their executors last published them, by the call that started each, one
   *  that has ended included until the job does. Read as views through `helperViews`. */
  childLive: Readonly<Record<string, HelperSource>>;
  /** Sets or clears one call's helper; a null call clears them all. */
  setChildLive(callId: string | null, helper: HelperSource | null): void;
  /** Storage condition shown to the user. Corruption persists until dismissed or cleared. */
  storageNotice: StorageNotice;
  /** The pruned or lost notice standing was put down: its fault holds until a save clears it, and a
   *  notice that changes stands up again. */
  storageNoticeDown: boolean;
  /** Unreadable stored bytes retained for the recovery export until the notice is cleared. */
  corruptRaw: string | null;
  /** Dismisses the storage notice: a corrupt notice discards its set-aside bytes with it, and a
   *  pruned or lost one is put down. */
  dismissStorageNotice(): void;
  /** True from a log's restoring from storage until the first append that is not a rewind's record. */
  restored: boolean;
  /** Notes their job never read, one per line, held until a composer takes them as text. */
  returnedNotes: string | null;
  /** Hands `texts` back to the user, after any notes still waiting to be taken. */
  returnNotes(texts: readonly string[]): void;
  /** Answers the waiting notes and gives them up, so each reaches a composer once. */
  takeReturnedNotes(): string | null;
  /** The pictures of an order refused for its words, held by the page until a composer takes them with the words. */
  returnedPictures: readonly OrderPicture[] | null;
  returnPictures(pictures: readonly OrderPicture[]): void;
  /** Answers the waiting pictures and gives them up, so each reaches a composer once. */
  takeReturnedPictures(): readonly OrderPicture[] | null;
  clearSession(): void;
  /** Record IDs removed from history. */
  cleared: ReadonlySet<number>;
  clearRecord(orderSeq: number): void;
  /** Erases settled transcripts together, including summaries that may contain them. */
  clearRecords(orderSeqs: readonly number[]): void;
  /** Flushes pending storage and adopts a stored log unless the current log has an active job. */
  hydrate(): void;
  /** Stores what the session still owes now, as the tab is about to leave the map it is kept with. */
  storeOwed(): void;
  /** The tab takes a new map and the session goes on with it: every order from here on counts as
   *  that map's (`SessionLog.since`), and none before. */
  goOnWithNewMap(): void;
  /** The map the tab left for that new one is back on screen (a hand repair was cancelled): the
   *  session counts its orders from where it did before the leaving. */
  backOnMapLeft(): void;
  /** Makes `carried`, the conversation a map file brought (`carried.ts:readCarried`), the session of
   *  the map the tab has now and stores it with that map: in place of the session on screen where
   *  sessions are kept by map, and after it on the one slot, which keeps one session (with no job
   *  added twice, `carried.ts:appendCarried`). At once, or, while a job of the session on screen is
   *  still leaving the map that was open, once that job has left. Always true. */
  bringIn(carried: SessionLog): boolean;
  /** Notes that the running job was ordered to stop, by `by` where the user did not: from then on
   *  what is stored reads the job as stopped so, until its loop has left and closed the record itself. */
  stopOrdered(by?: JobStopCause): void;
  /** The tool facts the projection reads, present once the lazy tool surface has loaded. */
  toolFacts: ProjectionFacts | undefined;
}

/** Stands a save's outcome as the storage notice, now where the save ended on this thread, else once it ends. */
function noteSaved(health: StorageHealth | Promise<StorageHealth>): void {
  if (health instanceof Promise) void health.then(applyStorageHealth, () => applyStorageHealth('lost'));
  else applyStorageHealth(health);
}

/** The stop ordered of a job whose loop has not left it yet, with its cause where the user did not
 *  order it. A loop leaves at its next await, which a slow tool or a request can hold; a tab that
 *  lets its map go, or a page that closes, before then would store a job that still reads as running,
 *  and the map's next opening would take it for one a reload cut. */
let orderedStop: { by?: JobStopCause } | null = null;

/** `log` as it is stored: itself, or while a stop ordered of its job has not been recorded by its
 *  loop, a copy that records it as the loop will (held, or ended for a caller outside the app, whom
 *  nobody is left to continue). */
function storedForm(log: SessionLog): SessionLog {
  if (orderedStop === null) return log;
  if (!isJobActive(log)) {
    orderedStop = null;
    return log;
  }
  const copy = deserializeLog(serializeLog(log));
  if (!copy) return log;
  const { by } = orderedStop;
  append(copy, jobOutside(copy) === undefined
    ? { kind: 'paused', ...(by ? { by } : {}) }
    : { kind: 'jobEnd', outcome: 'aborted', ...(by ? { stoppedBy: by } : {}) });
  return copy;
}

// The module-level save and subscription follow whichever log the singleton store adopts.
/** The map the session on screen was made on, as the tab counts its maps: what the session stores
 *  goes to that map or nowhere. Null until it is stored or read for a map, and again once the tab has
 *  left its map for a new one, which goes on with the session on screen. */
let madeOn: number | null = null;
const sessionMap = (): number => (madeOn ??= tabMapNow());
whenTabHasNoMap(() => { madeOn = null; });
/** A stored map was installed while a job was still appending to the session of the map before it:
 *  the installed map's own session is read once that job has left. */
let readOwed = false;
/** A conversation a map file brought while a job was still leaving the map that was open, with the
 *  map it came with as the tab counts its maps: adopted once that job has left, and dropped where
 *  the tab holds another map by then. */
let broughtOwed: { carried: SessionLog; made: number } | null = null;

/** A session begun in this version: its orders count for the map it began on from the first
 *  (`SessionLog.since`). A session stored without that place was stored by a version that kept
 *  none, and `persist.ts:loadLog` gives it one as it is read. */
function freshLog(): SessionLog {
  const log = createLog();
  log.since = 1;
  return log;
}

/** The log the tab's last leaving found on screen and the place it counted its map's orders from
 *  then, for a return to the map left (`backOnMap`). */
let sinceBeforeLeaving: { log: SessionLog; since: number | undefined; unplaced: boolean } | null = null;

const save = debouncedWrite<SessionLog>(SAVE_DEBOUNCE_MS, (log, flushing) => noteSaved(saveLog(storedForm(log), flushing, sessionMap())));
// A session begun before its map was first saved is kept with that map as the save is issued, behind
// the write that makes the record and before the tab can take another map: a save that waited for
// its delay would find the tab on that other map and be kept nowhere. It is journaled first where
// the page is hidden, which may run no later task.
whenSessionMapStored((made) => {
  save.cancel();
  const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  noteSaved(saveLog(storedForm(useAgentSession.getState().log), hidden, made));
});
let unwireLog: (() => void) | undefined;

/* Coalesce token-rate live snapshots to display rate. Log appends flush pending data atomically,
 * while `setLive(null)` clears immediately after the committed assistant event. */
const NO_PENDING = Symbol('no pending live');
let liveFrame: number | undefined;
let pendingLive: readonly Part[] | typeof NO_PENDING = NO_PENDING;
const canAnimate = (): boolean => typeof requestAnimationFrame === 'function';

function cancelPendingLive(): void {
  if (liveFrame !== undefined && canAnimate()) cancelAnimationFrame(liveFrame);
  liveFrame = undefined;
  pendingLive = NO_PENDING;
}

/** Frame coalescing bounds publication; reasoning characters still reach an open transcript. */
function liveDigest(parts: readonly Part[]): string {
  return parts.map((p) => (
    p.kind === 'reasoning' ? `r${p.text.length}`
      : p.kind === 'text' ? `t${p.text.length}`
        : `c${p.callId}:${String(p.argsDone)}`
  )).join('|');
}

/** Takes and clears the pending live snapshot as a Zustand state patch, stamped as a movement. */
function takePendingLive(): { live: readonly Part[]; liveAt: number } | undefined {
  if (pendingLive === NO_PENDING) return undefined;
  const live = pendingLive;
  cancelPendingLive();
  return { live, liveAt: Date.now() };
}

const NO_SEQS: ReadonlySet<number> = new Set();
const NO_HELPERS: Readonly<Record<string, HelperSource>> = {};

/* A helper's arriving turn moves at token rate, as the lead's does: those publications wait for the
 * frame, the latest per call standing. Any other publication lands at once and drops the waiting one. */
const pendingHelpers = new Map<string, HelperSource>();
let helperFrame: number | undefined;

function cancelPendingHelpers(): void {
  if (helperFrame !== undefined && canAnimate()) cancelAnimationFrame(helperFrame);
  helperFrame = undefined;
  pendingHelpers.clear();
}

/** Adds a record ID without changing set identity when it is already present. */
function withSeq(set: ReadonlySet<number>, seq: number): ReadonlySet<number> {
  return set.has(seq) ? set : new Set([...set, seq]);
}

/** Installs the tool facts the projection reads once the lazy tool surface has loaded. */
export function setToolFacts(facts: ProjectionFacts | undefined): void {
  if (facts !== useAgentSession.getState().toolFacts) useAgentSession.setState({ toolFacts: facts });
}

/** The patch that stands `next` as the storage notice; a changed notice stands up again. */
function noticePatch(s: AgentSessionState, next: StorageNotice): Partial<AgentSessionState> {
  return next === s.storageNotice ? {} : { storageNotice: next, storageNoticeDown: false };
}

/** Updates the storage notice; a successful write clears capacity failures but not corruption. */
function applyStorageHealth(health: StorageHealth): void {
  useAgentSession.setState((s) => noticePatch(s, health !== 'saved' ? health
    : s.storageNotice === 'pruned' || s.storageNotice === 'lost' ? null : s.storageNotice));
}

export const useAgentSession: UseBoundStore<StoreApi<AgentSessionState>> = create<AgentSessionState>((set, get) => {
  /** Replaces the active log subscription. */
  function wire(log: SessionLog): void {
    unwireLog?.();
    unwireLog = subscribe(log, () => {
      save.schedule(log);
      // The job that kept the installed map's session from being read has left.
      if (readOwed && !isJobActive(log)) queueMicrotask(() => { if (readOwed) get().hydrate(); });
      // So has the job that kept a file's conversation from taking its place.
      if (broughtOwed && !isJobActive(log)) {
        queueMicrotask(() => {
          const owed = broughtOwed;
          broughtOwed = null;
          if (owed && owed.made === tabMapNow() && get().log === log) get().bringIn(owed.carried);
        });
      }
      // The first append turns a restored snapshot into a live session, except the record of a
      // rewind, which the user's press writes with no job taken up.
      const events = eventsOf(log);
      const rewind = events[events.length - 1]?.kind === 'rewound';
      set((s) => ({ ...takePendingLive(), epoch: s.epoch + 1, restored: s.restored && rewind }));
    });
  }

  function adopt(log: SessionLog): void {
    orderedStop = null;
    // No loop runs on a log as it is adopted, so the notes queued in it go back to the user.
    get().returnNotes(returnSteers(log));
    wire(log);
    cancelPendingLive();
    cancelPendingHelpers();
    set({ log, live: null, liveAt: 0, epoch: 0, childLive: NO_HELPERS, restored: false });
  }

  // The initial empty log needs the same render and persistence subscription as an adopted log.
  const bootLog = freshLog();
  wire(bootLog);

  return {
    log: bootLog,
    live: null,
    liveAt: 0,
    epoch: 0,
    childLive: NO_HELPERS,
    restored: false,
    returnedNotes: null,
    returnNotes: (texts) => {
      if (texts.length > 0) set((s) => ({ returnedNotes: [...(s.returnedNotes === null ? [] : [s.returnedNotes]), ...texts].join('\n') }));
    },
    takeReturnedNotes: () => {
      const text = get().returnedNotes;
      if (text !== null) set({ returnedNotes: null });
      return text;
    },
    returnedPictures: null,
    returnPictures: (pictures) => {
      if (pictures.length > 0) set((s) => ({ returnedPictures: [...(s.returnedPictures ?? []), ...pictures] }));
    },
    takeReturnedPictures: () => {
      const pictures = get().returnedPictures;
      if (pictures !== null) set({ returnedPictures: null });
      return pictures;
    },
    cleared: NO_SEQS,
    toolFacts: undefined,
    clearRecord: (orderSeq) => get().clearRecords([orderSeq]),
    clearRecords: (orderSeqs) => {
      const cleared = orderSeqs.reduce(withSeq, get().cleared);
      if (cleared === get().cleared) return;
      save.cancel();
      const previous = get().log;
      const newly = new Set(orderSeqs.filter((seq) => !get().cleared.has(seq)));
      const orders = eventsOf(previous).flatMap((event) => (event.kind === 'order' && newly.has(event.seq) ? [{ seq: event.seq, at: event.at }] : []));
      const retained = eraseRecords(previous, cleared);
      if (retained !== previous) adopt(retained);
      set({ cleared });
      saveMarks({ cleared: [...cleared] }, sessionMap());
      noteSaved(saveLog(retained, false, sessionMap()));
      // A map the tab left for a new one keeps a copy of the record, which is cleared with it.
      void eraseKeptCopies(orders).catch((err: unknown) => console.error('[agent] a cleared record could not be erased from the copy another map keeps', err));
    },
    storageNotice: null,
    storageNoticeDown: false,
    corruptRaw: null,
    dismissStorageNotice: () => set((s) => (s.storageNotice === 'corrupt' ? { ...noticePatch(s, null), corruptRaw: null }
      : s.storageNotice === null ? {} : { storageNoticeDown: true })),
    setChildLive: (callId, helper) => {
      if (callId === null) {
        cancelPendingHelpers();
        set({ childLive: NO_HELPERS });
        return;
      }
      if (helper?.live && canAnimate()) {
        pendingHelpers.set(callId, helper);
        helperFrame ??= requestAnimationFrame(() => {
          helperFrame = undefined;
          const arrived = Object.fromEntries(pendingHelpers);
          pendingHelpers.clear();
          set((s) => ({ childLive: { ...s.childLive, ...arrived } }));
        });
        return;
      }
      pendingHelpers.delete(callId);
      set((s) => {
        const { [callId]: _gone, ...rest } = s.childLive;
        return { childLive: helper ? { ...rest, [callId]: helper } : rest };
      });
    },
    setLive: (parts) => {
      if (parts === null || !canAnimate()) {
        cancelPendingLive();
        // Clearing the parts is the turn closing, which the log stamps itself.
        set((s) => ({ live: parts, epoch: s.epoch + 1, ...(parts ? { liveAt: Date.now() } : {}) }));
        return;
      }
      pendingLive = parts;
      if (liveFrame !== undefined) return;
      liveFrame = requestAnimationFrame(() => {
        liveFrame = undefined;
        // Keep an equivalent snapshot pending so the next log append can flush it atomically.
        const current = get().live;
        if (pendingLive !== NO_PENDING && current !== null && liveDigest(pendingLive) === liveDigest(current)) return;
        const flushed = takePendingLive();
        if (flushed) set((s) => ({ ...flushed, epoch: s.epoch + 1 }));
      });
    },
    clearSession: () => {
      save.cancel();
      cancelPendingLive();
      const log = freshLog();
      broughtOwed = null;
      adopt(log);
      // A fresh session clears notices and record marks owned by the discarded log, and is the
      // session of the map the tab has now.
      madeOn = null;
      clearMarks(sessionMap());
      set((s) => ({ ...noticePatch(s, null), corruptRaw: null, cleared: NO_SEQS, returnedNotes: null, returnedPictures: null }));
      noteSaved(saveLog(log, false, sessionMap())); // Persist the empty session immediately.
    },
    storeOwed: () => save.flush(),
    goOnWithNewMap: () => {
      const { log } = get();
      sinceBeforeLeaving = { log, since: log.since, unplaced: log.unplaced === true };
      log.since = log.nextSeq;
      // Every order so far was given before the new map: none is of unknown standing for it.
      delete log.unplaced;
      // The one slot holds the session beside whatever map it holds, so the new place is stored at
      // once. Where maps are records the map left keeps the session as it stood, and the new map's
      // copy is written when the session is next saved.
      if (!sessionKeptByMap()) save.schedule(log);
    },
    backOnMapLeft: () => {
      const left = sinceBeforeLeaving;
      sinceBeforeLeaving = null;
      const { log } = get();
      if (!left || left.log !== log) return;
      if (left.since === undefined) delete log.since; else log.since = left.since;
      if (left.unplaced) log.unplaced = true;
      if (!sessionKeptByMap()) save.schedule(log);
    },
    bringIn: (carried) => {
      // A job still leaving the map that was open, which the opened map stops as any opened map
      // does, closes its own record first: the conversation comes in once it has.
      if (isJobActive(get().log)) {
        broughtOwed = { carried, made: tabMapNow() };
        return true;
      }
      readOwed = false;
      broughtOwed = null;
      // The one slot keeps one session, beside whatever map it holds: the file's jobs follow the
      // session on screen, which stays as it was, and are the opened map's own.
      if (!sessionKeptByMap()) {
        const { log } = get();
        // A job held on the map that was open ends as another map ends it (ASST-26), before them.
        if (deriveHold(log)) append(log, { kind: 'jobEnd', outcome: 'aborted', stoppedBy: MAP_LEFT });
        const since = log.nextSeq;
        log.since = appendCarried(log, carried) ?? since;
        save.cancel();
        set({ restored: true });
        noteSaved(saveLog(log, false, sessionMap()));
        return true;
      }
      // What the session on screen owed was stored with the map the tab left; nothing of it is this map's.
      save.cancel();
      // Its orders are the opened map's own, from the first.
      carried.since = 1;
      adopt(carried);
      madeOn = null;
      clearMarks(sessionMap());
      // The record stands as one read from storage does: past jobs, with no job behind them.
      set((s) => ({ ...noticePatch(s, null), corruptRaw: null, cleared: NO_SEQS, returnedNotes: null, restored: true }));
      noteSaved(saveLog(carried, false, sessionMap()));
      return true;
    },
    stopOrdered: (by) => {
      if (!isJobActive(get().log)) return;
      orderedStop = by ? { by } : {};
      save.schedule(get().log);
    },
    hydrate: () => {
      // Flush before adopting another log so a stale debounce cannot overwrite the replacement. Where a
      // session is kept with its map, the map just installed is another one: what the session on
      // screen still owed is not that map's, and is dropped instead.
      if (sessionKeptByMap()) save.cancel(); else save.flush();
      // Rehydration cannot replace a log while its job is still appending: the session on screen
      // stays the map's it was made on, is stored with no other, and gives way once the job has left.
      if (isJobActive(get().log)) {
        readOwed = true;
        return;
      }
      readOwed = false;
      const adoptStored = ({ log: loaded, corrupt, corruptRaw }: StoredSession, marks: { cleared: readonly number[] }): void => {
        if (isJobActive(get().log)) {
          readOwed = true;
          return;
        }
        if (corrupt) set((s) => ({ ...noticePatch(s, 'corrupt'), corruptRaw: corruptRaw ?? null }));
        // A stored cleared mark erases its record's provider context as well as hiding it.
        const retained = loaded ? eraseRecords(loaded, new Set(marks.cleared)) : freshLog();
        adopt(retained);
        madeOn = tabMapNow();
        if (loaded && retained !== loaded) noteSaved(saveLog(retained, false, madeOn));
        // The notes handed back live in memory, so a session read from storage takes them from its log.
        const returned = returnedSteers(retained);
        // Only a log read from storage begins in the restored state.
        set({ cleared: new Set(marks.cleared), restored: loaded !== null, returnedNotes: returned.length > 0 ? returned.join('\n') : null });
      };
      const read = (stored: StoredSession): void | Promise<void> => {
        // Record marks are valid only with the log whose order sequence they reference.
        if (!stored.log) {
          // The map just read keeps no session: marks left beside it name no record of it.
          clearMarks(tabMapNow());
          adoptStored(stored, NO_MARKS);
          return undefined;
        }
        return after(loadMarks(), (marks) => adoptStored(stored, marks));
      };
      const stored = loadLog();
      if (stored instanceof Promise) void stored.then(read).catch((err) => console.error('[agent] the stored session could not be read', err));
      else void read(stored);
    },
  };
});

interface PanelViewCacheEntry {
  epoch: number;
  live: readonly Part[] | null;
  facts: ProjectionFacts | undefined;
  view: PanelView;
}

// Cache by log instance and every deriveView input that can change its result.
const cache = new WeakMap<SessionLog, PanelViewCacheEntry>();

/** Returns the shared cached panel projection for the current store inputs. */
export function panelView(state: AgentSessionState): PanelView {
  const entry = cache.get(state.log);
  const facts = state.toolFacts;
  if (entry && entry.epoch === state.epoch && entry.live === state.live && entry.facts === facts) {
    return entry.view;
  }
  const view = deriveView(state.log, { live: state.live ?? undefined, facts });
  cache.set(state.log, { epoch: state.epoch, live: state.live, facts, view });
  return view;
}

/** Each published helper's view per facts value: a publication is a new object, so one is read once. */
const helperViewOf = new WeakMap<HelperSource, { facts: ProjectionFacts | undefined; view: HelperView }>();
let helpersRead: { childLive: AgentSessionState['childLive']; facts: ProjectionFacts | undefined; views: Readonly<Record<string, HelperView>> } | undefined;

/** The job's helpers as views, by the call that started each: the lead's projection of each one's log. */
export function helperViews(state: AgentSessionState): Readonly<Record<string, HelperView>> {
  const { childLive, toolFacts: facts } = state;
  if (helpersRead?.childLive === childLive && helpersRead.facts === facts) return helpersRead.views;
  const views = Object.fromEntries(Object.entries(childLive).map(([callId, source]) => {
    const read = helperViewOf.get(source);
    if (read && read.facts === facts) return [callId, read.view];
    const view = helperView(source, facts);
    helperViewOf.set(source, { facts, view });
    return [callId, view];
  }));
  helpersRead = { childLive, facts, views };
  return views;
}

/** Whether an assistant job is live in `state`. A log restored from storage has no job behind it. */
export function jobRunningIn(state: AgentSessionState): boolean {
  return !state.restored && jobOwnsMap(panelView(state).phase);
}
