/**
 * The start question: once per browser, the editor asks whether the map starts from its planet's
 * original terrain or from flat ground. It is owed until `PREFS.newMapStart` is stored, which the
 * question's opening, its answer and Settings all write, and the full reset clears; it is asked as
 * soon as no welcome tips stand, a build on the map or on the welcome-back offer included, and
 * passed over for good where a planet session holds the map or the planet has no terrain of its own.
 * The answer opens the map afresh only where the open map holds no build; the saved session on offer
 * is never touched. The session asks it (`session/greetings.ts:watchStartChoice`); its answer is here.
 */
import type { PlanetStart } from '../../core/model/planet/template';
import { isCustomTemplate } from '../../core/model/planet/planet';
import { useEditorStore } from '../../state/store';
import { hasCarriableContent } from '../operations/transfer-map';
import { changePlanet } from '../opening/planet-switch';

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
