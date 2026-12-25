// Crash-safe autosave: the working map saved shortly after each edit and at once as the page is
// hidden or left, into the tab's record (`AutosaveSink`), and restored on the next load. Built on the
// versioned codec (json-codec → io/save/format), so an autosave written by an older build still
// loads, and one written by a newer build is refused rather than mis-parsed.
import { SUPPORTS_WORKERS } from '../../platform/build/edition';
import { buildSaveFile } from '../save/json-codec';
import { encodeHistory, type HistorySection } from '../save/sections/history-codec';
import type { HistoryEntry } from '../../core/commands/command-apply';
import type { GridState } from '../../core/model/types';
import type { PersistedCamera } from '../save/format';
import { COMPRESS_RECORD_AT, fitsRecordRestoreLimit, encodeRecord } from './record-codec';
import { encodeRecordInWorker } from './record-compress';
import { AUTOSAVE_DEBOUNCE_MS, AUTOSAVE_LONGEST_WAIT_MS, AUTOSAVE_STARVED_QUIET_MS, autosaveWorthy } from './facts';
import { debouncedWrite } from '../../platform/async/debounced-write';
import { keepStorage } from '../../platform/storage/keep';
import { createSignal } from '../../core/base/signal';
import { readSlot, type MapWrite } from './maps/map-backend';
import { mapFacts, type MapFacts } from './maps/map-facts';
import { readStoredSave, type AutosaveFile, type RestoredAutosave } from './stored-save';

const HISTORY_STEPS = 60;

/** How a save handed to the sink ended: as storage says; `paused`, with nothing written, where
 *  another tab took the tab's map over; `nothing`, where the map holds nothing and has no record;
 *  `left`, with nothing written, where the tab has left the map the save was made of. */
export type SinkWrite = MapWrite | 'paused' | 'nothing' | 'left';

/** How a save is handed over. */
export interface SinkOptions {
  /** The page is being hidden or left and may run no further task. */
  immediate: boolean;
  /** The save holds something to keep: a map that is not a fresh one, or steps to undo. */
  worthy: boolean;
  /** The map the save was made of, as the sink counted it then (`AutosaveSink.made`): a save handed
   *  over again later, in a lighter form, still goes to that map or nowhere. */
  made?: number;
  /** The save came due early because the journal has no room for it (`AutosaveSink.starved`): it is
   *  stored now, with no journal entry, since the page lives and no entry would be taken. */
  prompt?: boolean;
}

/** Where the autosave stores a save of the live map: the tab's record. A sink that finishes on the
 *  calling thread (the one slot) answers at once, one that waits on the database answers later. */
export interface AutosaveSink {
  write(save: string, facts: MapFacts, how: SinkOptions): SinkWrite | Promise<SinkWrite>;
  /** The map the sink stores to now, as a count that changes with it; absent where it never changes. */
  made?(): number;
  /** Whether the journal that carries a leaving page's save has no room for this map's now. A save
   *  owed then does not wait out the debounce: a page closed inside it would lose the edit. */
  starved?(): boolean;
}

/** What a write reads at the moment it runs, roughly `AUTOSAVE_DEBOUNCE_MS` after the edit that
 *  owed it, so neither can describe a view or a map that has since moved on. */
interface AutosaveSources {
  sink: AutosaveSink;
  /** The camera of each view opened this session; a view never opened reports nothing. Camera
   *  movement alone never schedules a write: the camera rides along on the next content write. */
  camera(): PersistedCamera | undefined;
  /** The undo entries recorded against `state`, or none when `state` is no longer the live map. */
  history(state: GridState): readonly HistoryEntry[] | undefined;
}

/** Why the newest save is not in this browser: the browser lets the site read no storage
 *  (`unavailable`), says the site's space ran out (`full`), refused the write without a reason
 *  (`refused`), or the map is past what a session restores (`oversize`). */
export type AutosaveFault = 'unavailable' | 'full' | 'refused' | 'oversize';

/** The debounced writer of the working map. */
export interface Autosave {
  /** Owe a write of `state`. Initialization must not replace a pending restore with the startup's empty canvas. */
  schedule(state: GridState, reason?: 'initialize' | 'edit'): void;
  /** Write the owed save now, and finish on this thread a save still being compressed. A phone
   *  browser discards a hidden tab without another timer tick, so `visibilitychange` and `pagehide`
   *  are the last chance the pending edits get. */
  flush(): void;
  /** While held, the live map is on loan (a Show me's tries), so no save is written and whatever is
   *  owed waits: the save keeps the map as the loan found it, through a reload, a closed tab or a
   *  discarded one. Taking the hold writes what is owed first, which the loan has not touched yet;
   *  letting go writes what is owed then. */
  setHeld(on: boolean): void;
  /** Owes a save of `state` that is stored whatever the map holds, a fresh map included: something
   *  is kept with the map on screen (the assistant's conversation), which has no place until the map
   *  has a record. Holds for the map the sink stores to now, and no longer once it stores to another. */
  keepAnyway(state: GridState): void;
  /** Says the map on screen is stored as it stands, as a stored map is the moment it opens: what was
   *  owed for it and not yet handed over is dropped, so the record keeps its text and its time
   *  until the map is edited. Saves already handed over go on. */
  kept(): void;
  /** Forgets the tab's unsaved work: what is owed, parked or being compressed is dropped, a save
   *  already handed over is no longer waited for, and the fault is cleared. What is stored stays stored. */
  clear(): void;
  /** Resolves once every save handed to the sink so far has ended. */
  settled(): Promise<void>;
  /** While suspended, no save is scheduled or serialized: the live map is a scratch canvas, not the user's map. */
  setSuspended(on: boolean): void;
  isSuspended(): boolean;
  /** Why the save that came due last is not stored, null once one is stored and before any came due.
   *  The save stored before it is still there (a refused write leaves the earlier record whole), so
   *  the fault is of the edits since. */
  fault(): AutosaveFault | null;
  /** Calls `listener` whenever `fault()` changes; returns the stop. */
  onFault(listener: (fault: AutosaveFault | null) => void): () => void;
}

export function createAutosave(sources: AutosaveSources): Autosave {
  /** The save being compressed off this thread: its cancel, and its finish on this thread. */
  let compression: { abort(): void; finishHere(): void } | null = null;
  let revision = 0;
  let suspended = false;
  let held = false;
  /** The write that came due while held, made once the hold ends, of the map the sink stored to
   *  when it came due: a hold that outlasts the map on screen writes it to that map or nowhere. */
  let parked: { state: GridState; revision: number; made: number | undefined } | null = null;
  /** The map of the sink a save is owed for whatever it holds (`keepAnyway`), as the sink counts its maps. */
  let wanted: number | null = null;
  const fault = createSignal<AutosaveFault | null>(null);
  const settle = (next: AutosaveFault | null): void => { if (fault.get() !== next) fault.emit(next); };

  const history = (state: GridState): HistorySection | undefined => {
    const entries = sources.history(state);
    return entries?.length ? encodeHistory([...entries], HISTORY_STEPS) : undefined;
  };

  /** The saves handed to the sink and not yet ended. */
  let handed: Promise<unknown> = Promise.resolve();

  /** `immediate` gives up the compression worker and encodes on this thread, because a page being
   *  hidden or unloaded may never run another task. */
  const write = (state: GridState, current: number, immediate: boolean, of?: { made: number | undefined }, prompt = false): void => {
    if (suspended) return;
    const made = of ? of.made : sources.sink.made?.();
    if (held) { parked = { state, revision: current, made }; return; }
    const save: AutosaveFile = { ...buildSaveFile(state, sources.camera()), autosave: 1, history: history(state) };
    const worthy = autosaveWorthy(state) || save.history !== undefined || (wanted !== null && wanted === (made ?? 0));
    const how: SinkOptions = { immediate: immediate && !prompt, worthy, ...(made !== undefined ? { made } : {}), ...(prompt ? { prompt } : {}) };
    let json = JSON.stringify(save);
    if (!fitsRecordRestoreLimit(json)) {
      const { history: _history, ...map } = save;
      json = JSON.stringify(map);
      if (!fitsRecordRestoreLimit(json)) { settle('oversize'); return; }
    }
    const facts = mapFacts(state);
    /** `leaving` where the record is handed over as the page is hidden or the tab leaves the map,
     *  whatever the save was when it was made: one still being compressed then is a leaving page's. */
    const store = (record: string, leaving = false): void => {
      if (current !== revision) return;
      const handover: SinkOptions = leaving && !how.immediate ? { ...how, immediate: true } : how;
      // Preserve the map if storage cannot hold history, then try without provenance as a last resort.
      const lighter: (() => string)[] = [
        () => record,
        () => { const { history: _history, ...map } = JSON.parse(json) as AutosaveFile; return encodeRecord(JSON.stringify(map)); },
        () => {
          const { history: _history, provenance: _provenance, ...minimal } = JSON.parse(json) as AutosaveFile;
          return encodeRecord(JSON.stringify(minimal));
        },
      ];
      const attempt = (index: number): void => {
        const ended = (result: SinkWrite): void => {
          if (result === 'stored') {
            if (index === 0) keepStorage();
            settle(null);
          } else if (result === 'paused' || result === 'nothing' || result === 'left' || result === 'stale' || result === 'gone') {
            // Not this map's to store, or nothing to store: no lighter form would fare otherwise.
          } else if (result === 'unavailable' || index === lighter.length - 1) settle(result);
          else attempt(index + 1);
        };
        const result = sources.sink.write(lighter[index]!(), facts, handover);
        if (!(result instanceof Promise)) { ended(result); return; }
        handed = Promise.all([handed, result.then(ended, (err) => { console.error('[autosave] save failed', err); ended('refused'); })]);
      };
      attempt(0);
    };
    if (!SUPPORTS_WORKERS || immediate || json.length < COMPRESS_RECORD_AT || typeof Worker === 'undefined') {
      store(encodeRecord(json));
      return;
    }
    const controller = new AbortController();
    const inFlight = { abort: () => controller.abort(), finishHere: () => store(encodeRecord(json), true) };
    compression = inFlight;
    void encodeRecordInWorker(json, controller.signal).then(store, () => {
      if (!controller.signal.aborted && current === revision) store(encodeRecord(json));
    }).finally(() => { if (compression === inFlight) compression = null; });
  };

  /** A page hidden or left may never hear the worker answer, so its save is encoded here instead. */
  const finishCompression = (): void => {
    const inFlight = compression;
    if (!inFlight) return;
    compression = null;
    inFlight.abort();
    inFlight.finishHere();
  };

  const starved = (): boolean => sources.sink.starved?.() === true;
  const owed = debouncedWrite<{ state: GridState; revision: number }>(
    // Where the journal has no room the save waits only for the changes to pause.
    () => (starved() ? AUTOSAVE_STARVED_QUIET_MS : AUTOSAVE_DEBOUNCE_MS),
    (o, flushing) => {
      // Such a save is encoded on this thread, as one made while the page leaves is: the sooner it
      // is handed over, the shorter a closing page has nothing to carry its edit.
      const prompt = !flushing && starved();
      write(o.state, o.revision, flushing || prompt, undefined, prompt);
    },
    { longestMs: AUTOSAVE_LONGEST_WAIT_MS, onFlush: finishCompression },
  );

  return {
    schedule(state, reason = 'edit') {
      if (suspended || (reason === 'initialize' && !autosaveWorthy(state))) return;
      const current = ++revision;
      compression?.abort();
      compression = null;
      owed.schedule({ state, revision: current });
    },
    flush: () => owed.flush(),
    setHeld(on) {
      if (on === held) return;
      if (on) owed.flush();
      held = on;
      if (on) return;
      const due = parked;
      parked = null;
      // A save still owed is newer than the one that came due, and is written as its debounce ends.
      if (due && !owed.owed()) write(due.state, due.revision, false, { made: due.made });
    },
    keepAnyway(state) {
      if (suspended) return;
      wanted = sources.sink.made?.() ?? 0;
      const current = ++revision;
      compression?.abort();
      compression = null;
      owed.schedule({ state, revision: current });
    },
    kept() {
      owed.cancel();
      parked = null;
    },
    clear() {
      revision++;
      compression?.abort();
      compression = null;
      owed.cancel();
      parked = null;
      wanted = null;
      handed = Promise.resolve();
      settle(null);
    },
    async settled() {
      let seen: Promise<unknown>;
      do {
        seen = handed;
        await seen;
      } while (seen !== handed);
    },
    setSuspended(on) { suspended = on; },
    isSuspended: () => suspended,
    fault: () => fault.get(),
    onFault: (listener) => fault.subscribe((next) => listener(next)),
  };
}

/** The saved map of the autosave slot restored, when it is worth restoring: one that holds
 *  something, or an empty edited map that still carries undo history. Null when the slot is empty,
 *  cannot be read or holds a save this build cannot read. */
export function readRestorableAutosave(): RestoredAutosave | null {
  let record: string | null;
  try { record = readSlot(); } catch { return null; }
  const candidate = record === null ? null : readStoredSave(record);
  return candidate && (autosaveWorthy(candidate.state) || candidate.history?.length) ? candidate : null;
}
