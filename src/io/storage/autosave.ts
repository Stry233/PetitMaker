// Crash-safe autosave: debounced localStorage persistence of the working map,
// restored on the next load. Built on the versioned codec (json-codec →
// io/save/format), so an autosave written by an older build still loads, and one
// written by a newer build is ignored rather than mis-parsed.
import { SUPPORTS_WORKERS } from '../../platform/build/edition';
import { buildSaveFile } from '../save/json-codec';
import { parseSave } from '../save/parse';
import { isInputRefusal } from '../save/admission/import-error';
import { readParsedSaveCamera } from '../save/sections/camera';
import type { LandmarkClearance } from '../../tools/repair';
import { loadParsedSave } from '../save/open-save';
import { encodeHistory, decodeHistory, type HistorySection } from '../save/sections/history-codec';
import { historyFootprintsOf } from '../save/admission/footprints';
import { prefStorageAvailable, readStoredPref, removePref, storePref, writePref, type PrefWrite } from '../../platform/storage/prefs';
import type { HistoryEntry } from '../../core/commands/command-apply';
import type { GridState } from '../../core/model/types';
import type { PersistedCamera, SaveFile } from '../save/format';
import { COMPRESS_RECORD_AT, fitsRecordRestoreLimit, decodeRecord, encodeRecord } from './record-codec';
import { encodeRecordInWorker } from './record-compress';
import { AUTOSAVE_DEBOUNCE_MS, AUTOSAVE_LONGEST_WAIT_MS, autosaveWorthy } from './facts';
import { debouncedWrite } from '../../platform/async/debounced-write';
import { keepStorage } from '../../platform/storage/keep';
import { createSignal } from '../../core/base/signal';

const HISTORY_STEPS = 60;
type AutosaveFile = SaveFile & { autosave: 1; history?: HistorySection };

/** What a write reads at the moment it runs, roughly `AUTOSAVE_DEBOUNCE_MS` after the edit that
 *  owed it, so neither can describe a view or a map that has since moved on. */
interface AutosaveSources {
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
  /** Forget the autosave (e.g. a deliberate reset), its history with it. */
  clear(): void;
  /** While suspended, no save is scheduled or serialized: the live map is a scratch canvas, not the user's map. */
  setSuspended(on: boolean): void;
  isSuspended(): boolean;
  /** Why the save that came due last is not stored, null once one is stored and before any came due.
   *  The session stored before it is still there (`writeSnapshot`), so the fault is of the edits since. */
  fault(): AutosaveFault | null;
  /** Calls `listener` whenever `fault()` changes; returns the stop. */
  onFault(listener: (fault: AutosaveFault | null) => void): () => void;
}

/** A single key replacement stores the map and its matching history together; says how it ended. */
function writeSnapshot(record: string): PrefWrite {
  const first = storePref('autosave', record);
  if (first === 'stored' && removePref('autosaveHistory')) return 'stored';
  // Free the history's space and retry; put the history back if the map still does not fit.
  const prior = readStoredPref('autosaveHistory');
  const priorHistory = prior.available ? prior.raw : null;
  if (!removePref('autosaveHistory')) return first === 'stored' ? 'refused' : first;
  const second = storePref('autosave', record);
  if (second !== 'stored' && priorHistory !== null) writePref('autosaveHistory', priorHistory);
  return second;
}

export function createAutosave(sources: AutosaveSources): Autosave {
  /** The save being compressed off this thread: its cancel, and its finish on this thread. */
  let compression: { abort(): void; finishHere(): void } | null = null;
  let revision = 0;
  let suspended = false;
  let held = false;
  /** The write that came due while held, made once the hold ends. */
  let parked: { state: GridState; revision: number } | null = null;
  const fault = createSignal<AutosaveFault | null>(null);
  const settle = (next: AutosaveFault | null): void => { if (fault.get() !== next) fault.emit(next); };

  const history = (state: GridState): HistorySection | undefined => {
    const entries = sources.history(state);
    return entries?.length ? encodeHistory([...entries], HISTORY_STEPS) : undefined;
  };

  /** `immediate` gives up the compression worker and encodes on this thread, because a page being
   *  hidden or unloaded may never run another task. */
  const write = (state: GridState, current: number, immediate: boolean): void => {
    if (suspended) return;
    if (held) { parked = { state, revision: current }; return; }
    if (!prefStorageAvailable()) { settle('unavailable'); return; }
    const save: AutosaveFile = { ...buildSaveFile(state, sources.camera()), autosave: 1, history: history(state) };
    let json = JSON.stringify(save);
    if (!fitsRecordRestoreLimit(json)) {
      const { history: _history, ...map } = save;
      json = JSON.stringify(map);
      if (!fitsRecordRestoreLimit(json)) { settle('oversize'); return; }
    }
    const store = (record: string) => {
      if (current !== revision) return;
      if (writeSnapshot(record) === 'stored') { keepStorage(); settle(null); return; }
      // Preserve the map if storage cannot hold history, then try without provenance as a last resort.
      const { history: _history, ...map } = JSON.parse(json) as AutosaveFile;
      if (writeSnapshot(encodeRecord(JSON.stringify(map))) === 'stored') { settle(null); return; }
      const { provenance: _provenance, ...minimal } = map;
      const last = writeSnapshot(encodeRecord(JSON.stringify(minimal)));
      settle(last === 'stored' ? null : last);
    };
    if (!SUPPORTS_WORKERS || immediate || json.length < COMPRESS_RECORD_AT || typeof Worker === 'undefined') {
      store(encodeRecord(json));
      return;
    }
    const controller = new AbortController();
    const inFlight = { abort: () => controller.abort(), finishHere: () => store(encodeRecord(json)) };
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

  const owed = debouncedWrite<{ state: GridState; revision: number }>(
    AUTOSAVE_DEBOUNCE_MS, (o, flushing) => write(o.state, o.revision, flushing),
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
      if (due && !owed.owed()) write(due.state, due.revision, false);
    },
    clear() {
      revision++;
      compression?.abort();
      compression = null;
      owed.cancel();
      parked = null;
      removePref('autosave');
      removePref('autosaveHistory');
      settle(null);
    },
    setSuspended(on) { suspended = on; },
    isSuspended: () => suspended,
    fault: () => fault.get(),
    onFault: (listener) => fault.subscribe((next) => listener(next)),
  };
}

/** A restored autosave: the map plus whatever camera(s) and undo steps rode along with it. Each is
 *  independently optional — a save written before that feature, a view never opened this session, a
 *  history that did not fit the quota. */
export interface RestoredAutosave {
  state: GridState;
  camera?: PersistedCamera;
  history?: HistoryEntry[];
  /** What the restore took off the map from under its landmarks. */
  cleared?: LandmarkClearance;
  /** The save's text as stored, before the clearance, kept only when the clearance reported a change. */
  source?: string;
}

/** The saved undo steps, if they are readable and fit the map being restored. Bounds-checked
 *  against that map: undo replays entries straight into the grid with no rule validation, so a
 *  history written for a different template is dropped rather than trusted. */
function readHistory(state: GridState, save: Partial<AutosaveFile>, migrated: Partial<AutosaveFile>): HistoryEntry[] | undefined {
  // A migration that drops the history drops the separately stored one with it.
  if (save.history !== undefined && migrated.history === undefined) return undefined;
  const written = historyFootprintsOf(save.footprints, save.objects);
  if (save.autosave === 1) {
    return decodeHistory(save.history, state.template, written, state.objects) ?? undefined;
  }
  if (migrated.version !== save.version) return undefined;
  const stored = readStoredPref('autosaveHistory');
  const json = stored.available ? stored.raw : null;
  if (!json) return undefined;
  try {
    return decodeHistory(JSON.parse(json), state.template, written, state.objects) ?? undefined;
  } catch (err) {
    if (!isInputRefusal(err)) console.error('[autosave] history restore failed', err);
    return undefined;
  }
}

/**
 * Restore the last autosaved map, resolving its template from the saved id or the embedded planet.
 * Returns null when there's nothing to restore or the save can't be read
 * (corrupt, or saved by a newer build: parseSave refuses it). Never throws; a fault other than a
 * refused input is logged.
 */
function readAutosave(): RestoredAutosave | null {
  const stored = readStoredPref('autosave');
  const json = stored.available ? stored.raw : null;
  if (!json) return null;
  try {
    const text = decodeRecord(json);
    const parsed = parseSave(JSON.parse(text));
    const { state, cleared, historyHolds } = loadParsedSave(parsed);
    // A save with no `camera` key restores with `camera` undefined, and the camera is left alone.
    // The history is read the same way: absent or unreadable, the map still restores and simply
    // arrives with nothing to undo.
    const save = parsed.raw as Partial<AutosaveFile>;
    return {
      state, camera: readParsedSaveCamera(save), history: historyHolds ? readHistory(state, save, parsed.file as Partial<AutosaveFile>) : undefined, cleared,
      ...(cleared.report ? { source: text } : {}),
    };
  } catch (err) {
    if (!isInputRefusal(err)) console.error('[autosave] restore failed', err);
    return null;
  }
}

/** An empty edited map is worth restoring when it still carries undo history. */
export function readRestorableAutosave(): RestoredAutosave | null {
  const candidate = readAutosave();
  return candidate && (autosaveWorthy(candidate.state) || candidate.history?.length) ? candidate : null;
}
