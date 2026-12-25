/** How this tab stands to the map it edits, as the editor's binding says it. */
import { useSyncExternalStore } from 'react';
import { liveTabMap, subscribeTabMap } from '../../../editor/live/tab-map';

const status = () => liveTabMap().state().status;

/** `own` while the tab edits a stored map, `paused` once another tab took that map over, `none`
 *  while its map is not stored yet. */
export function useTabMapStatus(): 'own' | 'paused' | 'none' {
  return useSyncExternalStore(subscribeTabMap, status, status);
}
