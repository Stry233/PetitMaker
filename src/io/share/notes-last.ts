// The map outranks what is said of it: a code or a link that holds the map only without its design
// notes leaves them out, and then its title and description, unless those are an image import's
// protected originals.
import { protectedImageNotes } from '../../state/map/notes-attribution';
import type { ExportableState } from '../save/exportable-state';

/** `state` without its title and description; null where it has none or they are protected. */
export const withoutNotes = (state: ExportableState): ExportableState | null =>
  (state.notes && !protectedImageNotes(state) ? { ...state, notes: undefined } : null);

/** `fit` of `state`, else of `state` without its design notes, else without its title and description
 *  too where they may be left out; `designNotesOmitted` and `notesOmitted` say which were left out
 *  to ask. `fitted` is null where none holds the map. */
export async function fitNotesLast<T>(
  state: ExportableState, fit: (of: ExportableState) => Promise<T | null>,
): Promise<{ fitted: T | null; notesOmitted: boolean; designNotesOmitted: boolean }> {
  const whole = await fit(state);
  if (whole) return { fitted: whole, notesOmitted: false, designNotesOmitted: false };
  const plain = state.designNotes ? { ...state, designNotes: undefined } : null;
  const second = plain ? await fit(plain) : null;
  if (second) return { fitted: second, notesOmitted: false, designNotesOmitted: true };
  const bare = withoutNotes(plain ?? state);
  return { fitted: bare ? await fit(bare) : null, notesOmitted: bare !== null, designNotesOmitted: plain !== null };
}
