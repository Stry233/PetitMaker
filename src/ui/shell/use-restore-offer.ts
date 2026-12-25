/** The offer to resume the map this browser saved, which the page's start stands. */
import { useLayoutEffect, useSyncExternalStore } from 'react';
import { openTabMap } from '../../editor/opening/tab-start';
import { restoreNoteAlone, restoreOffer, subscribeRestoreOffer } from '../../editor/opening/restore';
import type { RestoredAutosave } from '../../io/storage/stored-save';

/**
 * The page's saved-map offer (`editor/opening/restore.ts`), which the tab's start stands once the
 * live shell is mounted (`openTabMap`); a pictured shell (`live` false) starts nothing and only
 * reads it. Its answers, its clock and its end once the visitor sets to work are the editor's.
 */
export function useRestoreOffer(live: boolean): RestoredAutosave | null {
  useLayoutEffect(() => { if (live) void openTabMap(); }, [live]);
  return useSyncExternalStore(subscribeRestoreOffer, restoreOffer);
}

/** Whether Welcome back stands with the start's read note alone, nothing to continue. */
export function useRestoreNoteAlone(): boolean {
  return useSyncExternalStore(subscribeRestoreOffer, restoreNoteAlone);
}
