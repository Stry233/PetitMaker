// What the autosave promises, read without loading its codec: the debounce and its longest wait, the content worth
// keeping and whether a save is stored.
import { isCustomTemplate } from '../../core/model/planet/planet';
import { isUntouchedMap } from '../../core/model/planet/template';
import { otherKeyUnreadAtOpening, prefReadAtOpening, readStoredPref } from '../../platform/storage/prefs';
import { earlierDataUnread } from '../../platform/storage/carry-over';
import type { GridState } from '../../core/model/types';

export const AUTOSAVE_DEBOUNCE_MS = 2000;

/** How long the changes must pause before a save is made where the journal has no room for it
 *  (`AutosaveSink.starved`), in ms: three frames at 60 Hz, so a stroke under way is one save at its
 *  end and a closing page is left this long, and the save itself, with nothing to carry its edit. */
export const AUTOSAVE_STARVED_QUIET_MS = 50;

/** The longest an edit waits for its save while newer edits keep following it, in ms: one write of
 *  a large map is tens of milliseconds on a workstation, so a sitting with no pause spends a small
 *  part of its time saving and loses at most this much to a page killed without notice. */
export const AUTOSAVE_LONGEST_WAIT_MS = 10_000;

/** Visible map content, as the autosave, the start and the replacement confirmations read it: a custom planet
 *  (the map keeps it), or anything a fresh map of its planet would not hold (`isUntouchedMap`). */
export function autosaveWorthy(state: GridState): boolean {
  return isCustomTemplate(state.template) || !isUntouchedMap(state);
}

/** Whether a restorable autosave exists. */
export function hasAutosave(): boolean {
  const stored = readStoredPref('autosave');
  return stored.available && stored.raw !== null;
}

/** What this opening could not read of what was stored, which Welcome back tells: the newest saved map
 *  lost and the one before read in its place (`newest`), the saved map not read at all (`saved`), or
 *  part of what an earlier version kept not carried over this time or another stored key not read
 *  (`earlier`); null where all was read
 *  and where storage could not be used at all, which the autosave's own notice tells. */
export type OpeningReadNote = 'newest' | 'saved' | 'earlier';
export function openingReadNote(): OpeningReadNote | null {
  const slot = prefReadAtOpening('autosave');
  if (slot === 'before') return 'newest';
  if (slot === 'unread') return 'saved';
  // The carry-over's own marks hold nothing of the player's.
  return earlierDataUnread() || otherKeyUnreadAtOpening(['autosave', 'carried', 'carryUnanswered', 'carriedSums']) ? 'earlier' : null;
}
