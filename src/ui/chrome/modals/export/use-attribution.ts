import { useEditorStore } from '../../../../state/store';
import { noteAttribution } from '../../../../state/map/notes-attribution';
import { useMapDerived } from '../../../session/readings/use-map-derived';
import { pressCommand } from '../../../../editor/commands/run';
import type { MapNotes } from '../../../../core/model/types';
import { freeOpenMapTitle } from '../../../../editor/opening/map-library';

const UNLOCKED = { titleLocked: false, descriptionLocked: false, locked: false } as const;

/** Settles the open map's title among the stored maps once it is given, at an export and as the window
 *  closes, never per keystroke: another map that holds it is renamed (`freeOpenMapTitle`). */
export const settleMapTitle = (): void => { void freeOpenMapTitle(useEditorStore.getState().gridState?.notes?.title); };

/** The title and description fields' write: the map's notes are set by their command. */
export const setMapNotes = ({ title = '', description = '' }: MapNotes): void => pressCommand('map.notes', { title, description });

/** The map's notes and which of them an image import still holds (`noteAttribution`), read again
 *  after map edits and undo, even while the export window stays mounted. A closed window reads the
 *  notes as they stand and holds nothing. */
export function useAttribution(open: boolean) {
  const map = useEditorStore(s => s.gridState);
  const notesEpoch = useEditorStore(s => s.mapNotesEpoch);
  // The notes change on the map in place, apart from its revision.
  return useMapDerived(
    () => (open && map ? noteAttribution(map) : { notes: { ...map?.notes }, ...UNLOCKED }),
    [open, map, notesEpoch], { listening: open },
  );
}
