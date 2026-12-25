/** The view a page starts in. */
import { lastVisitEnded, unleftVisits } from '../../platform/device/tab/visit-mark';
import { readPref, writePref } from '../../platform/storage/prefs';
import type { ViewMode } from '../../platform/storage/setting-values';

/** The stored view, or the 2D view after a visit of this tab that ended on screen without a leave:
 *  whatever ended it, and whatever the browser then lets be stored, the start does not walk back
 *  into the 3D view by itself. */
export function startViewMode(): ViewMode {
  return unleftVisits() > 0 ? '2d' : readPref('viewMode');
}

/** Stores the 2D view as the view of the starts after this one, once the visit before it is known
 *  to be over (`lastVisitEnded`), so no later start walks back into the 3D view either. That word
 *  may come after the player has switched the view themselves (`viewNow`), and their switch stands.
 *  The stored view is the browser's, read by every tab, and the mark is one tab's: a tab duplicated
 *  from one on screen carries the mark of a visit that goes on and stores nothing, and neither does
 *  a start that cannot tell. */
export async function keepStartViewAfterUnleft(viewNow: () => ViewMode): Promise<void> {
  if (unleftVisits() === 0 || readPref('viewMode') === '2d') return;
  if (await lastVisitEnded() && viewNow() === '2d') writePref('viewMode', '2d');
}
