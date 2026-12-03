// What the autosave promises, read without loading its codec: the debounce, the content worth
// keeping and whether a save is stored.
import { isCustomTemplate } from '../../core/model/planet';
import { isUntouchedMap } from '../../core/model/template';
import { readStoredPref } from '../../platform/storage/prefs';
import type { GridState } from '../../core/model/types';

export const AUTOSAVE_DEBOUNCE_MS = 2000;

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
