// A stored save read back from its text: the map with the cameras and undo steps that rode along,
// through the versioned codec, so a save an older build wrote still opens and one a newer build wrote
// is refused, never misread. The reading takes the text alone and touches no storage.
import { parseSave } from '../save/parse';
import { isInputRefusal } from '../save/admission/import-error';
import { readParsedSaveCamera } from '../save/sections/camera';
import type { LandmarkClearance } from '../../tools/repair';
import { loadParsedSave } from '../save/open-save';
import { decodeHistory, type HistorySection } from '../save/sections/history-codec';
import { historyFootprintsOf } from '../save/admission/footprints';
import type { HistoryEntry } from '../../core/commands/command-apply';
import type { GridState } from '../../core/model/types';
import { CURRENT_VERSION, type PersistedCamera, type SaveFile } from '../save/format';
import { decodeRecord, encodeRecord } from './record-codec';
import { mapFacts, type MapEntry } from './maps/map-facts';

/** The save file as the autosave stores it: marked, with the undo steps recorded against its map. */
export type AutosaveFile = SaveFile & { autosave: 1; history?: HistorySection };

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
  // A migration that drops the history drops it from the restore too.
  if (save.autosave !== 1 || (save.history !== undefined && migrated.history === undefined)) return undefined;
  try {
    return decodeHistory(save.history, state.template, historyFootprintsOf(save.footprints, save.objects), state.objects) ?? undefined;
  } catch (err) {
    if (!isInputRefusal(err)) console.error('[autosave] history restore failed', err);
    return undefined;
  }
}

/**
 * The stored save `record` restored, its template resolved from the saved id or the embedded planet.
 * Null when the text cannot be read (corrupt, or saved by a newer build: parseSave refuses it). Never
 * throws; a fault other than a refused input is logged.
 */
export function readStoredSave(record: string): RestoredAutosave | null {
  try {
    const text = decodeRecord(record);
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

/**
 * The save text of a slot whose undo steps an earlier release stored under a key of their own
 * (`separate`), as one record: the steps join the save where that release's reader took them, for a
 * save of the current version only, and every other text is returned as it is.
 */
export function withSeparateHistory(record: string, separate: string | null): string {
  if (!separate) return record;
  try {
    const save = JSON.parse(decodeRecord(record)) as Partial<AutosaveFile> | null;
    if (!save || typeof save !== 'object' || Array.isArray(save) || save.autosave === 1 || save.version !== CURRENT_VERSION) return record;
    const history = JSON.parse(separate) as HistorySection;
    return encodeRecord(JSON.stringify({ ...save, autosave: 1, history }));
  } catch {
    return record;
  }
}

/** When the stored save `record` says it was written, in epoch ms; `otherwise` where it says none. */
export function savedAt(record: string, otherwise: number): number {
  try {
    const at = Date.parse(String((JSON.parse(decodeRecord(record)) as { metadata?: { savedAt?: unknown } }).metadata?.savedAt));
    return Number.isFinite(at) && at >= 0 ? at : otherwise;
  } catch {
    return otherwise;
  }
}

/** The entry a list shows for the stored save `record`, without its id: the map's facts, made and
 *  last changed when the text says it was saved (`otherwise` where it says none). Null for a text
 *  this build cannot read. */
export function entryOfStoredSave(record: string, otherwise = 0): Omit<MapEntry, 'id'> | null {
  const restored = readStoredSave(record);
  if (!restored) return null;
  const at = savedAt(record, otherwise);
  return { ...mapFacts(restored.state), createdAt: at, changedAt: at };
}
