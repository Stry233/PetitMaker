/**
 * When a visit's greetings may speak, and which one: What's new, the arrival notice and the menu's
 * speech bubbles share one gate, and the bubbles one ladder. A greeting never competes: it waits
 * behind the splash, the tour and its unanswered offer, the start question, What's new (which speaks
 * first) and a landmark repair, whose window or plate stands where it would. The saved-session offer is not a
 * gate: it asks whether to pick the last map back up, while a greeting says which planet is under
 * you, and both are true at once.
 *
 * What's new is owed (`whatsNewDue`) by the notes `release-notes.ts` reads out of the changelog; the
 * text comes in as an argument, since the changelog's owner ranks above this layer.
 *
 * The brush pointer's record (the `brushHintSeen` pref) lives here too: opening the brush bar
 * (`slices/edit.ts:setObjectBrushBar`) or closing the pointer marks it seen.
 */
import { createSignal } from '../../core/base/signal';
import { prefStorageAvailable, readPref, writePref } from '../../platform/storage/prefs';
import { anyModalOpen } from '../slices/shell';
import type { SceneView } from '../display/scene-view';
import type { EditorStore } from '../store';
import { notesSince } from './release-notes';
import type { TourStanding } from './tour-offer';

/** What a greeting waits on that the store does not hold. */
interface GreetingOutside {
  /** The boot splash still covers the app. */
  splashActive: boolean;
  /** The offer of this build's tour has been answered: the tour started, or it was waived. Until
   *  then a visit may be a frame away from opening the tour. */
  tourSettled: boolean;
}

type GateFields = Pick<EditorStore, 'tourRunning' | 'modals' | 'repairSession'>;

/** Whether a greeting may be said right now. */
export function greetingGate(s: GateFields, outside: GreetingOutside): boolean {
  return !outside.splashActive
    && !s.tourRunning
    && outside.tourSettled
    && !s.modals.whatsNew
    && !s.modals.startChoice
    && s.repairSession === null;
}

/** Whether a window the visitor opened stands: any but What's new and the start question, which a
 *  visit opens by itself. */
function chosenWindowOpen(s: Pick<EditorStore, 'modals'>): boolean {
  return anyModalOpen({ modals: { ...s.modals, whatsNew: false, startChoice: false } });
}

/** Whether the visitor has set to work on a surface they chose: `chosen` (a mode or the menu) open,
 *  the assistant, or any window but What's new and the start question. Nothing counts while the tour runs, since what its
 *  Show me opens is not the visitor's choice. */
export function shellEngagedIn(s: Pick<EditorStore, 'tourRunning' | 'assistantOpen' | 'modals'>, chosen: boolean): boolean {
  return !s.tourRunning && (chosen || s.assistantOpen || chosenWindowOpen(s));
}

/** Whether the saved-session offer may show in the shelf band: the tour and the start question hold
 *  it back until they end, and it gives way to the assistant's panel, What's new, a planet session's frame
 *  (`inSession`) and a landmark repair asked or under way. Showing is not declining: the offer still
 *  stands behind each of them (`editor/opening/restore.ts`). */
export function restoreOfferShown(
  s: Pick<EditorStore, 'tourRunning' | 'assistantOpen' | 'modals' | 'repairSession'>, outside: { inSession: boolean },
): boolean {
  return !s.tourRunning && !s.assistantOpen && !s.modals.whatsNew && !s.modals.startChoice && !outside.inSession && s.repairSession === null;
}

/** What What's new does as the visit's greetings come up: a first visit records the version and
 *  says nothing, since the tour is that visitor's welcome; a visit offering a returning browser a
 *  newer tour says nothing and records nothing, so the notes wait for its next visit; otherwise it
 *  waits until a greeting may speak and no window stands, then greets. */
export function whatsNewStep(standing: TourStanding, s: GateFields, outside: GreetingOutside): 'record' | 'skip' | 'wait' | 'greet' {
  if (standing === 'never') return 'record';
  if (standing === 'older') return 'skip';
  return greetingGate(s, outside) && !anyModalOpen(s) ? 'greet' : 'wait';
}

/** Whether What's new opens: a returning browser, a version it has not seen, and notes in
 *  `changelog` (the bundled changelog's text in the reader's language) newer than the one it saw. */
export function whatsNewDue(f: { returning: boolean; lastSeen: string | null; current: string; changelog: string }): boolean {
  return f.returning && f.lastSeen !== f.current && notesSince(f.changelog, f.lastSeen, f.current).length > 0;
}

/** The menu's speech bubbles, in the order they take turns. */
type MenuBubble = 'load' | 'farm' | 'help' | 'immersive' | 'scene' | 'brush';

/** Whether the menu's bubbles may speak: a greeting may, no window is open, no scanned planet's
 *  review chip stands under the nameplate (where a bubble from the menu can reach in a narrow window),
 *  and the arrival notice does not cover the band a bubble points into (`arrivalCovers`). */
export function bubblesReleased(
  s: GateFields & Pick<EditorStore, 'planetSession'>, outside: GreetingOutside, arrivalCovers: boolean,
): boolean {
  return !anyModalOpen(s) && !s.planetSession?.review && !arrivalCovers && greetingGate(s, outside);
}

/** What each bubble is owed. */
interface BubbleOwed {
  load: boolean;
  /** A map opened past the planet level's farm plots, which set the level to no limit. */
  farm: boolean;
  /** A tour has just ended. */
  help: boolean;
  /** A touch device that could go immersive and has not been invited this visit. */
  immersive: boolean;
  /** A walking view of the 3D map has something to say about how it is driven. */
  scene: boolean;
  /** The brush pointer is owed and the brush button stands usable with its bar shut. */
  brush: boolean;
}

/** The one bubble that speaks: the region-load notice, the farm-limit notice, then the pointer to
 *  Help, the immersive invitation, a walking view's guidance, the brush pointer; null when none is owed. */
export function menuBubble(owed: BubbleOwed): MenuBubble | null {
  if (owed.load) return 'load';
  if (owed.farm) return 'farm';
  if (owed.help) return 'help';
  if (owed.immersive) return 'immersive';
  if (owed.scene) return 'scene';
  return owed.brush ? 'brush' : null;
}

const brushHint = createSignal();

/** True until the brush pointer was seen; false where storage cannot be read, which could not remember it. */
export function brushHintOwed(): boolean {
  return prefStorageAvailable() && !readPref('brushHintSeen');
}

export function subscribeBrushHint(listener: () => void): () => void {
  return brushHint.subscribe(listener);
}

/** Records the brush pointer seen, for good in this browser. */
export function markBrushHintSeen(): void {
  if (!brushHintOwed()) return;
  writePref('brushHintSeen', true);
  brushHint.emit();
}

/** The walking views' guidance lines said this visit: each view's own line once, and the line of
 *  the taken pointer once each time the pointer is taken. */
const sceneLines = { said: new Set<SceneView>(), takenSaid: false };
const sceneHint = createSignal();

/** Whether the guidance line of walking view `view` is owed: its own, or with the pointer `taken`, the pointer's. */
export function sceneHintOwed(view: SceneView, taken: boolean): boolean {
  return taken ? !sceneLines.takenSaid : !sceneLines.said.has(view);
}

export function subscribeSceneHints(listener: () => void): () => void {
  return sceneHint.subscribe(listener);
}

/** Records the line of `view` said, the pointer's with `taken`. */
export function markSceneHintSaid(view: SceneView, taken: boolean): void {
  if (taken) sceneLines.takenSaid = true; else sceneLines.said.add(view);
  sceneHint.emit();
}

/** The pointer was taken in `view` or given back. Taking it is what the view's own line asks for,
 *  so that line has been read; given back, the pointer's line is owed again the next time. */
export function noteScenePointer(view: SceneView, taken: boolean): void {
  if (taken) sceneLines.said.add(view); else sceneLines.takenSaid = false;
  sceneHint.emit();
}
