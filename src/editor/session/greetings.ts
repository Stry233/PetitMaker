/** What the session offers a visit as it installs: the welcome tips once per version, and the start
 *  question (`greetings/start-choice.ts`) once no tips stand. */
import { hasOriginalTerrain } from '../../core/model/planet/template';
import { hasAutosave } from '../../io/storage/facts';
import { prefStorageAvailable, readStoredPref, writePref } from '../../platform/storage/prefs';
import { TOUR_VERSION, recordTourOffered, takeVisitStart, tourSettled } from '../../state/onboarding/tour-offer';
import { mapHeld } from '../../state/session/frame-pose';
import { useEditorStore } from '../../state/store';
import { startTour } from '../greetings/tour';
import { liveTabMap, subscribeTabMap } from '../live/tab-map';

/** Offers the tour once per version as the editor's session starts: the visit's start acts once a
 *  page, so a session installed again cannot start it again. A browser holding a saved map
 *  (`hasSavedMap`) has used the editor before. */
export function offerTourAtStart(hasSavedMap: boolean = hasAutosave()): void {
  const decision = takeVisitStart(TOUR_VERSION, hasSavedMap);
  if (decision === 'waive') recordTourOffered(TOUR_VERSION);
  else if (decision === 'run') startTour();
}

/** Whether this browser still owes the question; never where storage cannot keep its answer. */
function startChoiceOwed(): boolean {
  const stored = readStoredPref('newMapStart');
  return prefStorageAvailable() && stored.available && stored.raw === null;
}

/** Asks the question or passes it over, recording it asked either way with the start in force. */
function settleStartChoice(): void {
  const s = useEditorStore.getState();
  const map = s.gridState;
  writePref('newMapStart', s.newMapStart);
  if (!map || mapHeld(s) || !hasOriginalTerrain(map.template)) return;
  s.setModal('startChoice', true);
}

/** Settles the question once no welcome tips stand and a map is open; returns the stop. */
export function watchStartChoice(): () => void {
  if (!startChoiceOwed()) return () => {};
  // A tab whose map another tab took over is asked once it has a map of its own again.
  const ready = (): boolean => {
    const s = useEditorStore.getState();
    return !s.tourRunning && tourSettled() && s.gridState !== null && liveTabMap().state().status !== 'paused';
  };
  if (ready()) { settleStartChoice(); return () => {}; }
  let off = (): void => {};
  const settle = (): void => {
    if (!ready()) return;
    off();
    settleStartChoice();
  };
  const offStore = useEditorStore.subscribe(settle);
  const offTab = subscribeTabMap(settle);
  off = () => { offStore(); offTab(); };
  return () => off();
}
