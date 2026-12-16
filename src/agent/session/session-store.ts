/** Zustand bridge from the append-only session log and its in-flight stream to React. */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { createLog, eventsOf, subscribe, type SessionLog } from '../core/log';
import { helperView, type HelperSource, type HelperView } from '../core/view/helper-view';
import { isJobActive } from '../core/loop/job/job-reads';
import { returnedSteers, returnSteers } from '../core/loop/input/steering';
import { deriveView, type PanelView, type ProjectionFacts } from '../core/view/project-view';
import { jobOwnsMap } from '../core/phase/session-phase';
import type { Part } from '../core/types';
import { eraseRecords } from './erase-records';
import {
  clearMarks, loadLog, loadMarks, NO_MARKS, saveLog, saveMarks, type StorageHealth,
} from './persist';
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
  clearSession(): void;
  /** Record IDs removed from history. */
  cleared: ReadonlySet<number>;
  clearRecord(orderSeq: number): void;
  /** Erases settled transcripts together, including summaries that may contain them. */
  clearRecords(orderSeqs: readonly number[]): void;
  /** Flushes pending storage and adopts a stored log unless the current log has an active job. */
  hydrate(): void;
  /** The tool facts the projection reads, present once the lazy tool surface has loaded. */
  toolFacts: ProjectionFacts | undefined;
}

// The module-level save and subscription follow whichever log the singleton store adopts.
const save = debouncedWrite<SessionLog>(SAVE_DEBOUNCE_MS, (log) => applyStorageHealth(saveLog(log)));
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
      // The first append turns a restored snapshot into a live session, except the record of a
      // rewind, which the user's press writes with no job taken up.
      const events = eventsOf(log);
      const rewind = events[events.length - 1]?.kind === 'rewound';
      set((s) => ({ ...takePendingLive(), epoch: s.epoch + 1, restored: s.restored && rewind }));
    });
  }

  function adopt(log: SessionLog): void {
    // No loop runs on a log as it is adopted, so the notes queued in it go back to the user.
    get().returnNotes(returnSteers(log));
    wire(log);
    cancelPendingLive();
    cancelPendingHelpers();
    set({ log, live: null, liveAt: 0, epoch: 0, childLive: NO_HELPERS, restored: false });
  }

  // The initial empty log needs the same render and persistence subscription as an adopted log.
  const bootLog = createLog();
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
    cleared: NO_SEQS,
    toolFacts: undefined,
    clearRecord: (orderSeq) => get().clearRecords([orderSeq]),
    clearRecords: (orderSeqs) => {
      const cleared = orderSeqs.reduce(withSeq, get().cleared);
      if (cleared === get().cleared) return;
      save.cancel();
      const previous = get().log;
      const retained = eraseRecords(previous, cleared);
      if (retained !== previous) adopt(retained);
      set({ cleared });
      saveMarks({ cleared: [...cleared] });
      applyStorageHealth(saveLog(retained));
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
      const log = createLog();
      adopt(log);
      // A fresh session clears notices and record marks owned by the discarded log.
      clearMarks();
      set((s) => ({ ...noticePatch(s, null), corruptRaw: null, cleared: NO_SEQS, returnedNotes: null }));
      applyStorageHealth(saveLog(log)); // Persist the empty session immediately.
    },
    hydrate: () => {
      // Flush before adopting another log so a stale debounce cannot overwrite the replacement.
      save.flush();
      // Rehydration cannot replace a log while its job is still appending.
      if (isJobActive(get().log)) return;
      const { log: loaded, corrupt, corruptRaw } = loadLog();
      if (corrupt) set((s) => ({ ...noticePatch(s, 'corrupt'), corruptRaw: corruptRaw ?? null }));
      // Record marks are valid only with the log whose order sequence they reference.
      if (!loaded) clearMarks();
      const marks = loaded ? loadMarks() : NO_MARKS;
      // A stored cleared mark erases its record's provider context as well as hiding it.
      const retained = loaded ? eraseRecords(loaded, new Set(marks.cleared)) : createLog();
      adopt(retained);
      if (loaded && retained !== loaded) applyStorageHealth(saveLog(retained));
      // The notes handed back live in memory, so a session read from storage takes them from its log.
      const returned = returnedSteers(retained);
      // Only a log read from storage begins in the restored state.
      set({ cleared: new Set(marks.cleared), restored: loaded !== null, returnedNotes: returned.length > 0 ? returned.join('\n') : null });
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
