/**
 * The selection's marks follow the store and the active view, in one place, so every path that
 * changes a selection (click, marquee, Ctrl+A, a delete, an agent tool, undo) shows the same marks:
 * each signal sets the active view's marks to those derived from the store (`state/selection/selection-marks.ts`).
 * Signals:
 *  - the selection, the picked block or the held blueprint placement changing;
 *  - the layer-number toggle, since a single selection labels its elevation only while the global
 *    numbers are off;
 *  - the active view changing, on `onActiveViewChange` rather than `viewMode` because the store flip
 *    and the overlay's registration are separate moments (view/active-view.ts); the outgoing
 *    overlay drops its marks;
 *  - `objects-changed` while something is selected, for geometry moving under the selection; a
 *    turn sets the marks of its own frames (`turn-marks.ts`).
 */
import { onActiveViewChange, getActiveView } from '../../active-view';
import type { ActiveView } from '../../../tools/pointer/runtime';
import { useEditorStore } from '../../../state/store';
import { layerNumbersDrawn } from '../../../state/map/layer-utils';
import { selectedObjectIds } from '../../../state/selection/selection';
import { NO_SELECTION_MARKS, selectionMarks } from '../../../state/selection/selection-marks';
import { selectedGroupFrame } from '../../../state/selection/placed-groups';

/** Set the active view's marks to the store's selection. */
function repaint(): void {
  const view = getActiveView();
  const store = useEditorStore.getState();
  if (!view || !store.gridState) return;
  view.overlay.setSelectionMarks(selectionMarks(store.gridState, store.selection, {
    showNumbers: layerNumbersDrawn(store), picked: store.pickedCell, frame: selectedGroupFrame(store),
  }));
}

/** The active-view signal's handler. */
function syncSelectionToView(view: ActiveView | null, previous: ActiveView | null): void {
  // The outgoing view drops its marks; a re-registration of the same view is set again below.
  if (previous && previous.overlay !== view?.overlay) previous.overlay.setSelectionMarks(NO_SELECTION_MARKS);
  repaint();
}

/** A terrain-only selection cannot be affected by an object change. The 3D overlay defers the
 *  repaint, so it bounds the instance after the scene remeshes it. */
function repaintObjects(): void {
  if (selectedObjectIds(useEditorStore.getState().selection).length > 0) repaint();
}

/** Subscribe the ring to the store, the editor's objects and the active-view signal. Returns the
 *  unsubscribe. */
export function installSelectionViewSync(): () => void {
  const offView = onActiveViewChange(syncSelectionToView);
  const bus = useEditorStore.getState().eventBus;
  bus.on('objects-changed', repaintObjects);
  const offStore = useEditorStore.subscribe((state, prev) => {
    if (state.selection !== prev.selection || state.pickedCell !== prev.pickedCell || state.editMode !== prev.editMode
      || layerNumbersDrawn(state) !== layerNumbersDrawn(prev)) repaint();
  });
  return () => { offView(); offStore(); bus.off('objects-changed', repaintObjects); };
}
