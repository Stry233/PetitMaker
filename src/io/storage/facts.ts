// What the autosave promises, read without loading its codec: the debounce and its longest wait, the content worth
// keeping and whether a save is stored.
import { isCustomTemplate } from '../../core/model/planet/planet';
import { isUntouchedMap } from '../../core/model/planet/template';
import { readStoredPref } from '../../platform/storage/prefs';
import type { GridState } from '../../core/model/types';

export const AUTOSAVE_DEBOUNCE_MS = 2000;

/** The longest an edit waits for its save while newer edits keep following it, in ms: one write of
 *  a large map is tens of milliseconds on a workstation, so a sitting with no pause spends a small
 *  part of its time saving and loses at most this much to a page killed without notice. */
export const AUTOSAVE_LONGEST_WAIT_MS = 10_000;

/** Visible map content shared by the restore offer and replacement confirmations: a custom planet
 *  (the map keeps it), or anything a fresh map of its planet would not hold (`isUntouchedMap`). */
export function autosaveWorthy(state: GridState): boolean {
  return isCustomTemplate(state.template) || !isUntouchedMap(state);
}

/** Whether a restorable autosave exists. */
export function hasAutosave(): boolean {
  const stored = readStoredPref('autosave');
  return stored.available && stored.raw !== null;
}
