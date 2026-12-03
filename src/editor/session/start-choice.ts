/**
 * The start question: once per browser, the editor asks whether the map starts from its planet's
 * original terrain or from flat ground. It is owed until `PREFS.newMapStart` is stored, which the
 * question's opening, its answer and Settings all write, and the full reset clears; it is asked as
 * soon as no welcome tips stand, a build on the map or on the welcome-back offer included, and
 * passed over for good where a planet session holds the map or the planet has no terrain of its own.
 * The answer opens the map afresh only where the open map holds no build; the saved session on offer
 * is never touched.
 */
import { hasOriginalTerrain, type PlanetStart } from '../../core/model/template';
import { isCustomTemplate } from '../../core/model/planet';
import { prefStorageAvailable, readStoredPref, writePref } from '../../platform/storage/prefs';
import { mapHeld } from '../../state/frame-pose';
import { useEditorStore } from '../../state/store';
import { tourSettled } from '../../state/tour-offer';
import { hasCarriableContent } from '../operations/transfer-map';
import { changePlanet } from './planet-switch';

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
  const ready = (): boolean => {
    const s = useEditorStore.getState();
    return !s.tourRunning && tourSettled() && s.gridState !== null;
  };
  if (ready()) { settleStartChoice(); return () => {}; }
  let off = (): void => {};
  off = useEditorStore.subscribe(() => {
    if (!ready()) return;
    off();
    settleStartChoice();
  });
  return () => off();
}

/** The question's answer, as its main action and its close give it (a close answers the original
 *  terrain): Settings' start becomes `start`, the window closes and, where the open map holds no
 *  build as Change Planet reads one, the map opens afresh on the same planet as Change Planet's fresh
 *  start opens it. False when the question is not on screen. */
export function answerStartChoice(start: PlanetStart): boolean {
  const s = useEditorStore.getState();
  if (!s.modals.startChoice) return false;
  s.setNewMapStart(start);
  s.setModal('startChoice', false);
  const map = s.gridState;
  if (map && !hasCarriableContent(map)) changePlanet(isCustomTemplate(map.template) ? map.template : map.template.id, start);
  return true;
}
