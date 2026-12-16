/** The live editor's side of a press's facts: its store, held keys, active view and tools, gathered
 *  one way for the press path, the nav tap and the hover probe (`press-runner.ts`). */
import { mapLookOnly, walksMap } from '../../../state/display/scene-view';
import { useEditorStore, type EditorStore } from '../../../state/store';
import { getActiveToolManager, getActiveView } from '../../active-view';
import type { ActiveView } from '../../../tools/pointer/runtime';
import { armingOf } from '../../../state/editing/arming';
import { isCommandHeld } from '../../../state/keymap/held';
import type { GridState } from '../../../core/model/types';
import type { PressFacts } from '../press/press-plan';
import { modalityOf } from '../../../platform/input/gesture-timing';
import { canTakePointer, pointerTaken } from '../../../platform/input/pointer-lock';
import { pasteOffered } from '../../../state/selection/clipboard';
import { shownOn } from '../../../state/selection/selection';
import { armedPlacement, gatherPressFacts, probeGround, type PressProbe, type PressReadings } from './press-runner';

/** What one press places under `store`'s arming. */
export function armedPlacementOf(store: EditorStore): string | null {
  return armedPlacement(armingOf(store));
}

/** What a press reads of the live editor's session. */
function storeReadings(store: EditorStore): PressReadings {
  const walks = walksMap(store.sceneView);
  return {
    arming: armingOf(store),
    groups: store,
    copyHeld: pasteOffered(store),
    selectingRegion: store.selectingRegion,
    panDragHeld: isCommandHeld('camera.pan_drag'),
    multiSelectHeld: isCommandHeld('selection.multi'),
    moveLatched: store.moveLatched,
    lookOnly: mapLookOnly(store),
    walks,
    takesPointer: walks && canTakePointer() && !pointerTaken(),
  };
}

/** What is under the pointer of the live view, with the view and the store it was read from: the
 *  hover probe reads it for its box and its change key, and builds the press facts from it without
 *  picking again. */
interface PointerProbe extends PressProbe {
  view: ActiveView;
  store: EditorStore;
  gridState: GridState;
}

/** Resolves what is under screen (x, y) of the view on screen. Null without a live view or a
 *  loaded map. */
export function probePointer(x: number, y: number): PointerProbe | null {
  const view = getActiveView();
  const store = useEditorStore.getState();
  const gridState = store.gridState;
  if (!view || !gridState) return null;
  return { view, store, gridState, ...probeGround({ map: gridState, view, tools: getActiveToolManager(), shown: shownOn(store) }, x, y) };
}

/**
 * Everything `resolvePress` needs, gathered from the store, the view and the active tool. The
 * press path, the nav tap and the hover probe build it the same way, which is what keeps them one
 * rule.
 *
 * Null without a live view or a loaded map: there is no cell under the pointer to resolve a press
 * against, and nothing on screen for one to act on.
 */
export function buildPressFacts(button: number, pointerType: string, x: number, y: number): PressFacts | null {
  const probe = probePointer(x, y);
  return probe ? pressFactsAt(button, pointerType, probe) : null;
}

/** The press facts for a resolved pointer; `pointerType` is the pressing pointer's. */
export function pressFactsAt(button: number, pointerType: string, probe: Omit<PointerProbe, 'point' | 'view' | 'gridState'>): PressFacts {
  return gatherPressFacts(button, modalityOf({ pointerType }), storeReadings(probe.store), probe);
}
