/**
 * The live editor's page-wide wiring. `prepareEditor` runs before the first render; the edition
 * root installs `installEditorSession` once and disposes it with itself, so a remount (StrictMode's
 * double effect included) tears every piece down before installing it again.
 */
import { watchBackStack } from '../back/back-out';
import { watchBackGesture } from '../../platform/input/back-gesture';
import type { GridState, ValidationError } from '../../core/model/types';
import { onMapEdited } from '../../core/commands/map-edits';
import { showToast } from '../../platform/channels/toast-bus';
import { translate } from '../../i18n/context';
import { IS_LITE } from '../../platform/build/edition';
import { refusalKey, ruleToast } from '../../i18n/terms/rule-copy';
import { DEFAULT_MAP } from '../../config/maps';
import { useEditorStore } from '../../state/store';
import { setReducedMotion } from '../../platform/channels/motion-state';
import { osReducesMotion, watchOsReducedMotion } from '../../platform/device/os-motion';
import { watchVisit } from '../../platform/device/tab/visit-mark';
import { keepStartViewAfterUnleft } from '../../state/display/start-view';
import { resolveReducedMotion } from '../../platform/storage/setting-values';
import { textVerdictKnown } from '../../state/text-check/text-verdicts';
import { versionStore } from '../live/stylize-versions';
import { installStencilBrowser } from '../../tools/generation/stencil';
import { installSelectionViewSync } from '../../view/shared/overlay/selection-view-sync';
import { installOverlayViewSync } from '../../view/shared/overlay/overlay-view-sync';
import { DOM_STENCIL_BROWSER } from '../host/stencil-dom';
import { startRegionBrush, watchAgentRegionBrush, watchRegionOverlay } from '../editing/region-brush';
import { watchShareRange } from '../export/share-range';
import { watchCappedArming } from '../editing/object-shelf';
import { installClipboardBridge } from '../editing/clipboard';
import {
  editorBlueprintLibrary, giveBlueprintExamples, watchArmedBlueprint, watchBlankThumbs, watchUnreviewedBlueprints,
} from '../editing/blueprint';
import { BlueprintLibraryWiped } from '../../io/storage/blueprint-library';
import { designNotesTexts } from '../../core/model/design-notes';
import { reviewBlueprintText, reviewCustomTags, reviewDesignNotes, reviewGroupText, reviewMapTitles, reviewPlanetNames } from '../review/edition-review';
import { autosave } from '../live/autosave';
import { saveBeforeLettingGo } from '../live/leave-map';
import { watchMapThumb } from './map-thumb';
import { watchPausedTab } from './paused-tab';
import { watchMapTitle, watchPageTitle } from './map-title-watch';
import { watchAutosaveFault } from './autosave-notice';
import { watchStoreRefusal } from './store-refusal-notice';
import { watchStartUnread } from './start-notice';
import { installDeviceWiring } from './device-wiring';
import { editorPort } from '../live/context';
import { startEditorTools } from './editor-tools';
import { watchCurveSession } from './tool-wiring';
import { installPlanetOverlays } from './planet-overlays';
import { installRepairWatch } from '../opening/landmark-repair';
import { onSessionLibraryChange, sessionLibraryPlace, whenAssistantJobRuns } from '../planet/planet-editing';
import { restoreOffer, subscribeRestoreOffer, whenRestoreDeclined } from '../opening/restore';
import { watchPartedMap } from '../opening/stored-map-notices';
import { watchReturnedMap } from '../opening/take-back';
import { announceArrival } from '../opening/arrival';
import { watchUncheckedPlanetNames } from './planet-name-watch';
import { offerTourAtStart, watchStartChoice } from './greetings';
import { openFresh } from '../opening/planet-switch';
import { watchPointerRegion } from './pointer-region';
import { hasOriginalTerrain } from '../../core/model/planet/template';

/** Resolves the motion preference against the device's own setting and publishes the effective
 *  value to the gates that cannot read the store: the canvas loops and Framer's reading
 *  (`platform/channels/motion-state.ts`) and CSS (`<html data-reduced-motion>`). */
function publishReducedMotion(): void {
  const reduced = resolveReducedMotion(useEditorStore.getState().motionPref, osReducesMotion());
  setReducedMotion(reduced);
  // Always a definitive value, never absent, so a Full override beats an OS that asks for reduce.
  if (typeof document !== 'undefined') document.documentElement.dataset.reducedMotion = reduced ? '1' : '0';
}

/** Publishes the effective reduced-motion value now and after every change of the preference or of
 *  the device's setting; returns the stop. */
export function watchReducedMotion(): () => void {
  publishReducedMotion();
  const offStore = useEditorStore.subscribe((next, previous) => { if (next.motionPref !== previous.motionPref) publishReducedMotion(); });
  const offOs = watchOsReducedMotion(publishReducedMotion);
  return () => { offStore(); offOs(); };
}

/** Readies the page before the first render: the DOM stencil browser every shelf draws stencils
 *  with, the device detectors' store mirror (page-wide, never stopped), the reduced-motion gates'
 *  first value, so no frame is drawn before it, the blueprint library's
 *  first read, its examples on a first visit and the text review of what it holds, and the first map when none is live, started as Settings'
 *  start for new maps says, so the views mount over a map rather than installing one themselves. */
export function prepareEditor(): void {
  installStencilBrowser(DOM_STENCIL_BROWSER);
  installDeviceWiring();
  publishReducedMotion();
  const library = editorBlueprintLibrary();
  // A local data wipe cutting the start short is no failure; the page reloads.
  const failed = (what: string) => (err: unknown): void => { if (!(err instanceof BlueprintLibraryWiped)) console.error(`[blueprint-library] ${what} failed:`, err); };
  void library.load()
    .then(() => giveBlueprintExamples(library).catch(failed('examples')))
    .then(reviewBlueprintText).catch(failed('load'));
  if (!editorPort.live()) openFresh(DEFAULT_MAP, hasOriginalTerrain(DEFAULT_MAP) ? useEditorStore.getState().newMapStart : 'flat');
}

/** What the session reads from the presentation layer and the edition. */
interface EditorSessionOptions {
  /** The planet frame flash's length, which the motion registry declares. */
  frameFlashMs: number;
  /** The edition's own part of declining the saved map on offer (`opening/restore.ts:declineRestoreOffer`):
   *  the assistant's session on the page is cleared where the edition has one. Where the browser
   *  keeps each map that session is the empty map's, and the declined map keeps its own. */
  onRestoreDeclined?: () => void;
  /** Whether an assistant job is working on the map, where the edition has an assistant: the planet
   *  editor does not open over one (`planet/planet-editing.ts:whenAssistantJobRuns`). */
  assistantJobRunning?: () => boolean;
}

/** The design notes a map was opened with are checked as the map arrives; only approved notes are shown or sent to a model. */
function watchDesignNotes(): () => void {
  const check = (map: GridState | null): void => {
    if (designNotesTexts(map?.designNotes).some((text) => !textVerdictKnown(text))) void reviewDesignNotes();
  };
  check(useEditorStore.getState().gridState);
  return useEditorStore.subscribe((next, previous) => { if (next.gridState !== previous.gridState) check(next.gridState); });
}

/** A map's custom tags are checked as the map arrives and as tags join it; only approved text is drawn. */
function watchCustomTags(): () => void {
  const check = (map: GridState | null): void => {
    if (map?.annotations?.customTags?.some((t) => !textVerdictKnown(t.text))) void reviewCustomTags();
  };
  check(useEditorStore.getState().gridState);
  return useEditorStore.subscribe((next, previous) => {
    if (next.gridState !== previous.gridState || next.annotationsEpoch !== previous.annotationsEpoch) check(next.gridState);
  });
}

/** A map's placed blueprint groups have their names and original authors checked as the map arrives
 *  and as groups join it, as a copy pasted from another tab does; groups placed on this page carry
 *  text the page already showed. */
function watchGroupText(): () => void {
  const check = (map: GridState | null): void => {
    if (map?.groups?.some((g) => !textVerdictKnown(g.name) || (g.origin !== null && !textVerdictKnown(g.origin)))) void reviewGroupText();
  };
  let seen = useEditorStore.getState().gridState?.groups;
  check(useEditorStore.getState().gridState);
  // The live map's groups are replaced, never mutated, by each edit that changes them.
  return useEditorStore.subscribe((next) => {
    if (next.gridState?.groups === seen) return;
    seen = next.gridState?.groups;
    check(next.gridState);
  });
}

/** While a planet session edits a library entry whose name has not passed the text check, the
 *  check runs as the entry becomes pending and after each library write, as the nameplate showed it. */
function watchSessionPlanetName(): () => void {
  let pending = false;
  const check = (libraryWrite: boolean): void => {
    const session = useEditorStore.getState().planetSession;
    const was = pending;
    pending = !!session && sessionLibraryPlace().entry?.nameReviewed === false;
    if (pending && (libraryWrite || !was)) void reviewPlanetNames();
  };
  const offStore = useEditorStore.subscribe((next, previous) => { if (next.planetSession !== previous.planetSession) check(false); });
  const offLibrary = onSessionLibraryChange(() => check(true));
  check(false);
  return () => { offStore(); offLibrary(); };
}

/**
 * Schedules an autosave after every map edit, every change in the map's step count and every change
 * of the map, its notes or its annotations, never while a planet session holds the scratch canvas or a landmark repair is under
 * way, and not for the map a cancelled repair brings back, which the autosave already holds. The map
 * live at install, the first one installed after none and one opened while a saved map is on offer
 * are saved as `initialize`, which writes only a map holding something, so the start's empty map is
 * never stored. While a saved map is on offer no edit is saved: the visitor's first edit ends the
 * offer, and the map open as the offer ends is saved as `initialize`; what a Show me tries and takes
 * back owes no save. The autosave is held while a Show me has the map on loan (`tourBorrow`), so a
 * try is never saved, and let go as the Show me gives the map back.
 */
/** After a visit that ended on screen without a leave, has the 2D view stored for the starts that
 *  follow, once that visit is known to be over (`state/display/start-view.ts`). Nothing to stop. */
function keepsStartView(): () => void {
  void keepStartViewAfterUnleft(() => useEditorStore.getState().viewMode);
  return () => {};
}

function installAutosaveTriggers(): () => void {
  const bus = useEditorStore.getState().eventBus;
  const save = (): void => {
    const { gridState: map, planetSession, repairSession } = useEditorStore.getState();
    if (map && !planetSession && !repairSession && !restoreOffer()) autosave.schedule(map);
  };
  const offEdits = onMapEdited(bus, save);
  const offOffer = subscribeRestoreOffer(() => {
    const { gridState: map, planetSession, repairSession } = useEditorStore.getState();
    if (!restoreOffer() && map && !planetSession && !repairSession) autosave.schedule(map, 'initialize');
  });
  // A stroke folding into its one step changes the saved history and not the map. Only a change in
  // the map's step count is saved, so a selection step is no edit, and never while a saved map is on offer.
  let steps = useEditorStore.getState().commandExecutor?.historyDepth();
  const saveSteps = (): void => {
    const now = useEditorStore.getState().commandExecutor?.historyDepth();
    if (now === steps) return;
    steps = now;
    if (!restoreOffer()) save();
  };
  bus.on('history-changed', saveSteps);
  const initial = useEditorStore.getState();
  autosave.setHeld(initial.tourBorrow !== null);
  if (initial.gridState && !initial.planetSession) autosave.schedule(initial.gridState, 'initialize');
  const offStore = useEditorStore.subscribe((next, previous) => {
    if (next.tourBorrow !== previous.tourBorrow) autosave.setHeld(next.tourBorrow !== null);
    if (!next.gridState || next.planetSession || next.repairSession) return;
    const was = previous.repairSession;
    if (was?.phase === 'hand' && next.gridState === was.cancelTo?.gridState) return;
    if (next.gridState !== previous.gridState || next.annotationsEpoch !== previous.annotationsEpoch
      || next.mapNotesEpoch !== previous.mapNotesEpoch) {
      // While a saved map is still on offer a map is written only where it holds something, so a
      // fresh map, as the start question's answer opens one, is never stored; a map on loan to a
      // Show me holds only what the loan takes back.
      if (previous.gridState && !restoreOffer()) autosave.schedule(next.gridState);
      else if (!(restoreOffer() && next.tourBorrow)) autosave.schedule(next.gridState, 'initialize');
    }
  });
  return () => { offEdits(); offOffer(); bus.off('history-changed', saveSteps); offStore(); autosave.setHeld(false); };
}

/** The map whose opening the session announced; a session installed again over it announces none. */
let bootAnnouncedFor: GridState | null = null;

/** Announces the map the session is installed over as an arrival, as soon as there is one. Later maps
 *  announce themselves where they open: a planet switch and a restore do, a file opened does not.
 *  Returns the stop. */
function announceBootArrival(): () => void {
  const announce = (): boolean => {
    const map = useEditorStore.getState().gridState;
    if (!map) return false;
    if (map !== bootAnnouncedFor) {
      bootAnnouncedFor = map;
      announceArrival({ kind: 'boot' });
    }
    return true;
  };
  if (announce()) return () => {};
  const off = useEditorStore.subscribe(() => { if (announce()) off(); });
  return off;
}

/** A refused edit on the live map says why in a toast: the first rule that refused it. */
function watchRefusalToasts(): () => void {
  const bus = useEditorStore.getState().eventBus;
  const tell = ({ errors }: { errors: ValidationError[] }): void => {
    const first = errors[0];
    if (first) showToast(ruleToast(translate, refusalKey(first.message), first.messageParams), 'error');
  };
  bus.on('validation-failed', tell);
  return () => bus.off('validation-failed', tell);
}

/** The region brush collects strokes for as long as region selection is on, wherever the control that arms it lives. */
function watchRegionBrush(): () => void {
  let stop: (() => void) | null = null;
  let starting = false;
  const sync = (): void => {
    const on = useEditorStore.getState().selectingRegion;
    if (on && !stop && !starting) {
      // A store write made while the brush starts reaches this listener again before `stop` is set.
      starting = true;
      try { stop = startRegionBrush(); } finally { starting = false; }
    } else if (!on && stop) { const done = stop; stop = null; done(); }
  };
  const off = useEditorStore.subscribe(sync);
  sync();
  return () => { off(); stop?.(); stop = null; };
}

/**
 * Installs the editor around the live map: the reduced-motion gates' value, the session's tools, what
 * closes an open curve and where its footprint draws, the selection and region view
 * syncs, the region under the pointer the load meter reads, the toast a refused edit raises, the background checks of a map's custom tags and title, the session planet's name and the blueprints the
 * library stores unreviewed, the autosave triggers, the save a tab makes before its map goes to another tab and the windows put away as it goes, the clipboard's page listeners, the disarming of a
 * blueprint the library lost and the redrawing of its blank pictures, the region brush and its overlay,
 * the release of the assistant's brush as its panel closes, the page's title that names the open map,
 * the planet session's overlays, the retirement of illustration takes a map edit made stale, open
 * window or not, and the back stack's reading of the editor's states from the start, so it holds
 * them in the order they were entered, with Android's back answering it. The visit's offer of the
 * welcome tips is made first, before anything here writes the autosave it reads, and the start
 * question follows the tips (`greetings/start-choice.ts`). Returns the stop,
 * which removes them in reverse order.
 */
export function installEditorSession({ frameFlashMs, onRestoreDeclined, assistantJobRunning }: EditorSessionOptions): () => void {
  offerTourAtStart();
  const stops = [
    watchStartChoice(),
    announceBootArrival(),
    watchReducedMotion(),
    onRestoreDeclined ? whenRestoreDeclined(onRestoreDeclined) : () => {},
    assistantJobRunning ? whenAssistantJobRuns(assistantJobRunning) : () => {},
    startEditorTools(),
    watchCurveSession(),
    watchRegionBrush(),
    watchPointerRegion(),
    watchRefusalToasts(),
    watchRegionOverlay(),
    watchAgentRegionBrush(),
    watchShareRange(),
    watchCappedArming(),
    installPlanetOverlays(frameFlashMs),
    installRepairWatch(),
    installSelectionViewSync(),
    watchCustomTags(),
    watchDesignNotes(),
    watchGroupText(),
    watchSessionPlanetName(),
    watchUncheckedPlanetNames(() => { void reviewPlanetNames(); }),
    watchMapTitle(() => { void reviewMapTitles(); }),
    // Lite keeps one map and names its page itself.
    IS_LITE ? () => {} : watchPageTitle(),
    installOverlayViewSync(),
    installAutosaveTriggers(),
    watchVisit(),
    keepsStartView(),
    saveBeforeLettingGo(),
    watchReturnedMap(),
    watchPartedMap(),
    watchPausedTab(),
    watchMapThumb(),
    watchAutosaveFault(),
    watchStoreRefusal(),
    watchStartUnread(),
    installClipboardBridge(),
    watchArmedBlueprint(),
    watchUnreviewedBlueprints(() => { void reviewBlueprintText(); }),
    watchBlankThumbs(),
    versionStore.bindMapEvents(useEditorStore.getState().eventBus),
    watchBackStack(),
    watchBackGesture(),
  ];
  return () => { for (const stop of stops.reverse()) stop(); };
}
