/** What the session does as another tab takes this tab's map over, beyond the save the tab makes before it lets go. */
import { restPageInput } from '../../platform/input/rest-input';
import { MODAL_IDS } from '../../state/slices/shell';
import { useEditorStore } from '../../state/store';
import { pausedTabPutsAway } from '../commands/commands';
import { whenMapTaken } from '../live/leave-map';
import { liveTabMap, subscribeTabMap } from '../live/tab-map';

/**
 * Brings the tab to rest as another tab takes its map, before the save the tab owes: a Show me gives
 * back the map it has on loan, so no try is saved, and whatever the page's input holds (a press on
 * the map, a held key, a drag) ends as losing the window's focus ends it, so a stroke stands as its
 * release leaves it. Then, as the tab comes to stand frozen, each open window that writes the map
 * out is put away (`commands/commands.ts:pausedTabPutsAway`): left open, its Export would write out
 * a map that is no longer the stored one. Every other window stays as it stood. Returns the stop.
 */
export function watchPausedTab(): () => void {
  const offTaken = whenMapTaken(() => {
    useEditorStore.getState().leaveShowMe();
    restPageInput();
  });
  let frozen = false;
  const putAway = (): void => {
    const was = frozen;
    frozen = liveTabMap().state().status === 'paused';
    if (!frozen) return;
    // A tab that learns it was taken from with no word, as one the browser had frozen, comes to rest then.
    if (!was) restPageInput();
    const { modals, setModal } = useEditorStore.getState();
    for (const id of MODAL_IDS) if (modals[id] && pausedTabPutsAway(id)) setModal(id, false);
  };
  putAway();
  const offTab = subscribeTabMap(putAway);
  return () => { offTaken(); offTab(); };
}
