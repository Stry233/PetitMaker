/** A frozen tab taking back the map another tab took from it, and a tab going on with its map where
 *  the tab that asked for it did not take it after all. */
import { mapHeld } from '../../state/session/frame-pose';
import { useEditorStore } from '../../state/store';
import { relayParkedMap } from '../live/context';
import { autosave } from '../live/autosave';
import { frozenMapOwesSave, mapNotKept, mapTakenFromTab } from '../live/leave-map';
import { liveMaps, liveTabMap } from '../live/tab-map';
import { asksRepair, endRepairUnopened } from './landmark-repair';
import { emitSessionRestored, installStored, oneOpening, openUnstoredApart, restoreSession } from './restore';
import { sayHanded, sayUnread, sayUnstored, type ResumePress } from './stored-map-notices';
/** Has the tab go on with its map where the tab that asked for it did not take it after all
 *  (`TabMap.onReturned`): the record stands as this tab left it, so nothing on screen changes, what
 *  the record did not get of the map is saved, and what is kept with the map is read again, as
 *  where Edit here finds the record unchanged. Returns the stop. */
export function watchReturnedMap(): () => void {
  return liveTabMap().onReturned(() => {
    void oneOpening(async () => {
      const tab = liveTabMap();
      const { id, status } = tab.state();
      const owes = frozenMapOwesSave();
      if (status !== 'paused' || id === null || !(await tab.takeBack(id))) return;
      const s = useEditorStore.getState();
      if (owes && s.gridState && !mapHeld(s)) autosave.schedule(s.gridState, 'edit');
      emitSessionRestored();
    });
  });
}

/** How taking the tab's map back ended: the tab goes on where it stood, on the map as it stands
 *  there, which the record still held (`resumed`); the record had changed and its map stands in the
 *  tab, under what the tab was in the middle of where that could stay (`opened`), or waits for the
 *  repair's answer (`asked`); the tab keeps what it shows as a map of its own that is not stored
 *  yet, since no record can take it (`apart`); the tab had its map already (`open`); another
 *  stored map is being opened in this tab (`busy`); or the browser refused to store what another
 *  tab left of the map in the journal: where no tab holds the map, that newest save opens as a map
 *  of its own (`separate`, `asked` where its repair asks first), else the tab stays frozen and says
 *  so (`unstored`), as it does where it holds work the browser refused to store or a planet being drawn. */
export type Resumed = 'resumed' | 'opened' | 'asked' | 'apart' | 'open' | 'busy' | 'unstored' | 'separate' | 'unread' | 'handed';

/**
 * Takes back the map another tab took from this one, whatever this tab is in the middle of: the tab
 * that has it saves, lets go and freezes in turn, as for any take-over, and this tab goes on.
 * Where the record still stands as this tab left it, nothing on screen changes: the map, its
 * history, the selection, a planet being drawn or a repair by hand, and every open window stay as
 * they stood, and what the record did not get of the map on screen is saved now. Where the record
 * holds a save since, the stored map is the map: it opens as a chosen map does, a repair by hand of
 * the older content ends first, and a planet being drawn stays on its canvas with the stored map
 * laid behind it. Where no record can take what the tab shows (the map was deleted, this build
 * cannot read what was stored since, the stored map would first ask for a repair behind a planet
 * being drawn, or the map on screen holds work the browser refused to store), the tab lets the
 * record go and keeps what it shows as a map of its own, so nothing stored is written over and
 * nothing on screen is lost. A refusal names the control pressed (`press`).
 */
export function resumeTabMap(press: ResumePress = 'resume'): Promise<Resumed> {
  const resume = async (): Promise<Resumed> => {
    const tab = liveTabMap();
    const was = mapTakenFromTab();
    const { id, status } = tab.state();
    if (status !== 'paused' || id === null) return 'open';
    const how = await tab.takeToOpen(id);
    // The store refused, or did not reach, what another tab left of the map in the journal: the map is not
    // this tab's to take, and the tab stays as it stood. Only where no living tab had the map does
    // its newest save open apart: one that had it was told it has it back, and goes on with it.
    if (how === 'unread') {
      sayUnread(press);
      return 'unread';
    }
    if (how === 'handed') {
      sayHanded();
      return 'handed';
    }
    if (how !== 'taken') {
      const s = useEditorStore.getState();
      if (how === 'unready' && !mapNotKept() && !s.planetSession) {
        // A repair by hand worked on what the record held before: it ends, and the newest save opens apart.
        if (s.repairSession) endRepairUnopened();
        const apart = await openUnstoredApart(id, true, press === 'export');
        if (apart !== 'unstored') return apart;
      }
      sayUnstored(press);
      return 'unstored';
    }
    const now = liveMaps().next(id);
    if (was?.id === id && now.bind > was.next.bind && now.seq === was.next.seq) {
      const owes = frozenMapOwesSave();
      if ((await tab.bind(id)) !== 'bound') return apart();
      const s = useEditorStore.getState();
      // A map a session holds is saved as the session ends; any other is saved now where it holds more than the record.
      if (owes && s.gridState && !mapHeld(s)) autosave.schedule(s.gridState, 'edit');
      // What is kept with the map may have been kept again in the tab that had it, with no save of the map.
      emitSessionRestored();
      return 'resumed';
    }
    const read = await liveMaps().read(id).catch(() => 'missing' as const);
    const s = useEditorStore.getState();
    // Work the browser never stored is on no record: the stored map is not opened over it.
    if (typeof read === 'string' || mapNotKept()) return apart();
    if (s.planetSession) {
      if (asksRepair(read.opened.cleared?.report)) return apart();
      relayParkedMap(() => installStored(read.opened, id));
      emitSessionRestored();
      return 'opened';
    }
    // A repair by hand worked on what the record held before: it ends, and the stored map opens.
    if (s.repairSession) endRepairUnopened();
    restoreSession(read.opened, id, true);
    return useEditorStore.getState().repairSession ? 'asked' : 'opened';
  };
  /** The tab lets the record go and keeps the map on screen as its own, saved as a new record. */
  const apart = (): Resumed => {
    const tab = liveTabMap();
    tab.unreserve();
    tab.release();
    const s = useEditorStore.getState();
    if (s.gridState && !mapHeld(s)) autosave.schedule(s.gridState, 'edit');
    return 'apart';
  };
  return oneOpening(resume);
}
