// The autosave slot of the releases before maps were records, taken into the library at a start:
// the saved map becomes a record, and the slot's keys are removed only once that record is stored. A
// slot found again (a tab still running an earlier release writes it) is taken in as another record
// unless a record already carries its digest, so an interrupted adoption never makes a second copy
// and a later find never loses a map.
import { bytesToHex, sha256 } from '../../../platform/device/sha256';
import { readStoredPref, removePref } from '../../../platform/storage/prefs';
import { autosaveWorthy } from '../facts';
import { SLOT_ATTACHMENTS } from './map-backend';
import type { MapLibrary } from './map-library';
import { readStoredSave, withSeparateHistory } from '../stored-save';

/** A stored key's text, null when it holds none or storage cannot be read. */
const stored = (id: Parameters<typeof readStoredPref>[0]): string | null => {
  const pref = readStoredPref(id);
  return pref.available ? pref.raw : null;
};

/** Removes what was kept beside the slot, which the library holds with the map from now on. */
function removeKept(): void {
  for (const pref of Object.values(SLOT_ATTACHMENTS)) removePref(pref);
}

/**
 * Takes the slot's saved map into `library`: `adopted` once it is a record, `already` when a record
 * carries the same find, `none` when the slot holds nothing to keep (empty, or a fresh map with
 * nothing to undo, which no release offered to resume), and `failed` when the record could not be
 * stored, which leaves the slot as it is. A text this build cannot read is kept as an unreadable
 * record. The slot is removed only where it still holds the text that was taken in and the record
 * took everything kept beside it: what the record could not take (the browser had no room for the
 * assistant's session) stays with the slot, and a later start, which finds the record made, takes
 * it in then. Nothing is adopted where the library keeps its one map in the slot.
 */
export async function adoptOldSlot(library: MapLibrary): Promise<'none' | 'adopted' | 'already' | 'failed'> {
  if (library.kind === 'one') return 'none';
  const slot = stored('autosave');
  if (!slot) {
    removeKept();
    return 'none';
  }
  const separate = stored('autosaveHistory');
  const removeSlot = (): void => {
    if (stored('autosave') !== slot) return;
    removePref('autosave');
    removePref('autosaveHistory');
    removeKept();
  };
  const text = withSeparateHistory(slot, separate);
  const restored = readStoredSave(text);
  if (restored && !autosaveWorthy(restored.state) && !restored.history?.length) {
    removeSlot();
    return 'none';
  }
  const source = bytesToHex(await sha256(new TextEncoder().encode(`${slot}\u0000${separate ?? ''}`)));
  const kept = Object.fromEntries(Object.entries(SLOT_ATTACHMENTS).flatMap(([name, pref]) => {
    const value = stored(pref);
    return value === null ? [] : [[name, value]];
  }));
  const { how, unkept } = await library.adopt(text, source, kept);
  if (how !== 'stored' && how !== 'already') return 'failed';
  if (unkept.length === 0) removeSlot();
  return how === 'stored' ? 'adopted' : 'already';
}
