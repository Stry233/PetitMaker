// The tab leaving its map for another: what every way of opening a map runs first, so that the map
// the tab had is saved and stays stored, and the map that opens is saved as a record of its own.
import { createSignal } from '../../core/base/signal';
import { mapRevisionOf } from '../../core/model/grid-model';
import type { GridState } from '../../core/model/types';
import { cancelEditsInFlight, editsInFlight, onEditsInFlightChange } from '../../state/session/edits-in-flight';
import { hasUnsavedEdits } from '../../state/slices/engine';
import { useEditorStore } from '../../state/store';
import type { MapStamp } from '../../io/storage/maps/map-backend';
import { autosave } from './autosave';
import { liveMaps, liveTabMap, subscribeTabMap } from './tab-map';

const leaving = createSignal<void>(undefined, (err) => console.error('[maps] a listener of the map being left failed:', err));
/** The map the tab left last, where it had a stored one, and what its next save of that map would
 *  have carried then: what tells, on the way back, whether the record still stands as the tab left it. */
let left: { id: string; next: MapStamp } | null = null;

const returned = createSignal<void>(undefined, (err) => console.error('[maps] a listener of the map come back to failed:', err));

/** Hears the tab bound again to the stored map it had left (`returnToLeftMap`): whatever is kept
 *  with a map (the assistant's session) is on screen as the map that took its place brought it,
 *  and reads this map's again. Returns the stop. */
export function whenBackOnLeftMap(listener: () => void): () => void {
  return returned.subscribe(() => listener());
}

/** Hears the tab about to leave its map, while the tab is still bound to it: whatever is kept with
 *  the map (the assistant's session) stores what it owes then. Returns the stop. */
export function whenLeavingMap(listener: () => void): () => void {
  return leaving.subscribe(() => listener());
}

const takingNew = createSignal<void>(undefined, (err) => console.error('[maps] a listener of the new map being taken failed:', err));
const comingBack = createSignal<void>(undefined, (err) => console.error('[maps] a listener of the map left coming back failed:', err));

/** Hears the tab leaving its map for a new one (`leaveTabMap`), after what it owed was handed over:
 *  whatever goes on with the new map (the assistant's session) counts what follows as that map's.
 *  A map another tab takes over, which stays on this tab's screen, is not such a leaving. Returns the stop. */
export function whenTakingNewMap(listener: () => void): () => void {
  return takingNew.subscribe(() => listener());
}

/** Hears the map the tab left last coming back on screen (`returnToLeftMap`), whether the browser
 *  keeps one map or several and whether that map had a record: what was counted as the new map's
 *  since the leaving is that map's no longer. Returns the stop. */
export function whenMapLeftComesBack(listener: () => void): () => void {
  return comingBack.subscribe(() => listener());
}

/** What stops working on the map as another tab asks for it. */
const taken = new Set<() => void | Promise<void>>();

/** Hears another tab asking for the tab's map, before the tab saves what it owes and lets the map
 *  go: whatever is working on the map (a job of the assistant) stops then, and the tab waits for it,
 *  so that its stop is saved with the map and nothing changes the map after its last save. Returns
 *  the stop. */
export function whenMapTaken(listener: () => void | Promise<void>): () => void {
  taken.add(listener);
  return () => { taken.delete(listener); };
}

/** How long a build still landing as another tab asks for the map is given to finish, in ms, inside
 *  the wait the asking tab gives the answer (`TAKE_OVER_WAIT_MS`): past it the build is stopped and
 *  taken back, as whatever takes the map back stops one. */
export const LANDING_WAIT_MS = 800;

/** Waits until no edit is landing on the live map, `LANDING_WAIT_MS` at the longest, then cancels
 *  what still is: the owed save holds a map with nothing half landed on it. */
function editsAtRest(): Promise<void> {
  if (!editsInFlight()) return Promise.resolve();
  return new Promise((resolve) => {
    let off = (): void => {};
    const rest = (): void => {
      clearTimeout(limit);
      off();
      resolve();
    };
    const limit = setTimeout(() => {
      cancelEditsInFlight();
      rest();
    }, LANDING_WAIT_MS);
    off = onEditsInFlightChange(() => { if (!editsInFlight()) rest(); });
  });
}

/** The map on screen as its content stands: what tells whether it changed since a save of it was made. */
interface Standing { state: GridState | null; revision: string; notes: number; mapNotes: number; steps: number | undefined }
const standing = (): Standing => {
  const s = useEditorStore.getState();
  const steps = s.commandExecutor?.historyDepth();
  return { state: s.gridState, revision: mapRevisionOf(s.gridState), notes: s.annotationsEpoch, mapNotes: s.mapNotesEpoch, steps };
};
const same = (a: Standing, b: Standing): boolean => (
  a.state === b.state && a.revision === b.revision && a.notes === b.notes && a.mapNotes === b.mapNotes && a.steps === b.steps);

/** The map another tab took from this one: what the tab's next save of it would have carried as the
 *  tab came to stand frozen, which tells on the way back whether the record still stands as this tab
 *  left it, and the map on screen as the last save before letting go stored it (null where that save
 *  was not stored, or the tab was frozen with no word and saved nothing first). */
let frozen: { id: string; next: MapStamp; saved: Standing | null } | null = null;
/** The map on screen as the save made before letting go stored it, until the tab stands frozen. */
let lastLetGo: Standing | null = null;

/** The stored map another tab took from this tab, with what this tab's next save of it would have
 *  carried then; null while the tab is not frozen. */
export function mapTakenFromTab(): { id: string; next: MapStamp } | null {
  return frozen;
}

/** Whether the map on screen holds what the record of the map taken from this tab did not get: an
 *  edit made since the save before letting go, or that save itself where the browser refused it. A
 *  tab that takes its map back unchanged stores it then. */
export function frozenMapOwesSave(): boolean {
  return frozen !== null && (frozen.saved === null || !same(frozen.saved, standing()));
}

/** Has the tab bring what works on its map to rest and save what it owes, and waits for both, before
 *  the map goes to another tab, and notes how the tab stood to the record as it froze; returns the
 *  stop. Whatever the tab is in the middle of stays as it stands: nothing is refused for it. */
export function saveBeforeLettingGo(): () => void {
  const tab = liveTabMap();
  const offLetGo = tab.onLetGo(async () => {
    await Promise.all([...taken].map(async (stop) => {
      try { await stop(); } catch (err) { console.error('[maps] a listener of the map being taken failed:', err); }
    }));
    await editsAtRest();
    leaving.emit();
    autosave.flush();
    await autosave.settled();
    lastLetGo = autosave.fault() === null ? standing() : null;
  });
  const note = (): void => {
    const { id, status } = liveTabMap().state();
    if (status === 'paused' && id !== null) {
      if (frozen?.id !== id) frozen = { id, next: liveMaps().next(id), saved: lastLetGo };
    } else frozen = null;
    lastLetGo = null;
  };
  note();
  const offTab = subscribeTabMap(note);
  return () => { offLetGo(); offTab(); };
}

/** Whether the map on screen holds work that is kept nowhere: the browser refused its newest save
 *  (`autosave.fault`) and no file of it was saved since. Leaving it would lose that work, so no
 *  surface says the map stays kept, and each offers the way to keep it first. */
export function mapNotKept(): boolean {
  if (autosave.fault() === null) return false;
  const { commandExecutor, exportedAt } = useEditorStore.getState();
  return hasUnsavedEdits(commandExecutor?.historyDepth(), exportedAt);
}

/** Hands over what the tab still owes the map it has, while it is bound to it, and notes which map
 *  that is. */
export function saveMapBeingLeft(): void {
  leaving.emit();
  autosave.flush();
  const { id, status } = liveTabMap().state();
  left = status === 'own' && id !== null ? { id, next: liveMaps().next(id) } : null;
}

/** Leaves the tab's map for a new one, as each way of opening a map does before it installs it: the
 *  map the tab had is saved and stays stored, and the tab has no stored map, so the next save that
 *  holds something makes the new map's record. Where the browser keeps one map the slot stays the
 *  tab's, and the new map replaces what it held. */
export function leaveTabMap(): void {
  saveMapBeingLeft();
  takingNew.emit();
  liveTabMap().release();
}

/** Lets go of a stored map that was held for the tab and never opened, as when the repair's
 *  question about it is cancelled: other tabs find it free again. */
export function letGoOfUnopenedMap(): void {
  liveTabMap().unreserve();
}

/** Takes the tab back to the map it left last, as a cancelled hand repair brings that map back on
 *  screen: the tab lets go of the map whose repair was cancelled at once, so nothing drawn on the
 *  map back on screen is saved over it, and is bound again to the map it left where it had a stored
 *  one, which says so (`whenBackOnLeftMap`). Where it had none, or another tab has that map open or
 *  saved it meanwhile, the tab has no stored map and its saves make a record of their own: the map
 *  on screen is the one this page remembers, never written over what that tab stored. */
export function returnToLeftMap(): void {
  comingBack.emit();
  const was = left;
  left = null;
  const tab = liveTabMap();
  tab.release();
  if (was === null) return;
  void tab.bind(was.id, was.next).then((how) => {
    if (how !== 'bound') tab.release();
    // On the one slot the tab never left its map, and what is kept beside it never left the screen.
    else if (liveMaps().kind === 'many') returned.emit();
  });
}
