/** The welcome tips started: this build's tour from its first card. */
import { tourOpenable } from '../../state/slices/tour';
import { useEditorStore } from '../../state/store';
import { TOUR_VERSION } from '../../state/onboarding/tour-offer';

/** Runs this build's tour from its first card, over a run standing too; false where none may start
 *  (`tourOpenable`). */
export function startTour(): boolean {
  const store = useEditorStore.getState();
  if (!tourOpenable(store)) return false;
  store.startTour(TOUR_VERSION);
  return true;
}
