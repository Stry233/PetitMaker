/** A tab's start: the stored maps settled, the map the page was opened for opened, else the
 *  saved-map offer stood or the window of maps opened, within a limit on how long the start may
 *  hold the editor. */
import { hasAutosave } from '../../io/storage/facts';
import { mapLinkCode } from '../../io/share';
import { takeWantedMap } from '../../platform/device/tab/page-address';
import { unleftVisits } from '../../platform/device/tab/visit-mark';
import { adoptOldSlot } from '../../io/storage/maps/old-slot';
import { createSignal } from '../../core/base/signal';
import { useEditorStore } from '../../state/store';
import { liveMaps, liveTabMap, settleLiveMaps } from '../live/tab-map';
import { oneOpening, openStoredMap, openUnstoredApart, restoreOffer, setAfterUnleft, standReadNote, standSlotOffer, standStoredOffer } from './restore';
import { sayUnread, sayUnstored } from './stored-map-notices';
/** The start each tab ran or is running, a cache keyed by the tab: a shell mounted again (a remount,
 *  a development build's second mount) joins the one start and never opens the stored map over the
 *  live one a second time. */
const starts = new WeakMap<object, Promise<void>>();

/**
 * What a tab does as its page starts: the slot of earlier releases is taken into the library first,
 * by one tab at a time. The map the page was opened for (`platform/device/tab/page-address.ts`) then
 * opens with no question. Otherwise the tab's own map, or for a new tab the most recently changed
 * map no tab holds, is read and stood as the page's offer, held by no tab, the start's empty map
 * staying on screen; where another tab holds that map it is offered all the same, Resume taking it
 * from that tab, and where nothing is stored nothing is offered. A page that arrived with a map link asked for that map:
 * where the browser keeps each map nothing is offered, and the saved maps stay in the library. While
 * the start reads, the store says so (`mapArriving`), and nothing edits the empty map on screen.
 * Where the browser keeps one map the slot is read on the calling thread and offered at once, and a
 * slot the library could not take in is offered from where it is. A library that cannot be read
 * leaves the empty map and says so in the console; the autosave's own notice follows the first save.
 */
export function openTabMap(): Promise<void> {
  const tab = liveTabMap();
  let start = starts.get(tab);
  if (!start) {
    // The start may find the page's storage failing and go on with another tab binding: it is that one's start too.
    const begun: Promise<void> = startTab(() => { starts.set(liveTabMap(), begun); });
    start = begun;
    starts.set(tab, start);
  }
  return start;
}

/** Told when a start did not get the stored maps: they did not answer in time, or reading them failed. */
const unread = createSignal();

/** Hears a start that left the empty map on screen because the stored maps did not open; returns the stop. */
export function onStartUnread(listener: () => void): () => void {
  return unread.subscribe(() => listener());
}

/** How long a start may hold the editor while it reads the stored maps, in ms. Storage that stalls,
 *  or another tab stalled inside its own start, must not leave an editor that takes no press: past
 *  this the tab goes on with the empty map, and whatever the start still finds later it leaves alone. */
export const START_HANG_MS = 12_000;

/** Whether this page's address carries a map link, which its confirmation reads later (`link-import.ts`). */
function pageCarriesMapLink(): boolean {
  return typeof location !== 'undefined' && mapLinkCode(location.search, location.hash) !== null;
}

async function startTab(settledMaps: () => void): Promise<void> {
  // Taken before anything else, so the address names no map whatever the start finds.
  const wanted = takeWantedMap();
  const linked = pageCarriesMapLink();
  // The one slot is read on the calling thread, and its offer stands before the first paint. A link's
  // map would replace what the slot holds, so the offer stands there with a link too, and the link waits.
  if (liveMaps().kind === 'one') {
    if (hasAutosave()) standSlotOffer();
    else standReadNote();
    return;
  }
  useEditorStore.getState().setMapArriving(true);
  let givenUp = false;
  const limit = setTimeout(() => {
    givenUp = true;
    console.error('[maps] the stored maps did not answer in time; the tab goes on with an empty map');
    useEditorStore.getState().setMapArriving(false);
    unread.emit();
  }, START_HANG_MS);
  try {
    // Which storage works is proved before anything is read from it.
    await settleLiveMaps();
    settledMaps();
    const maps = liveMaps();
    if (givenUp) return;
    if (maps.kind === 'one') {
      if (hasAutosave()) standSlotOffer();
      else standReadNote();
      return;
    }
    const tab = liveTabMap();
    if ((await tab.alone(() => adoptOldSlot(maps))) === 'failed') {
      // The slot stays where it is, which no record's save writes: it is offered from there.
      if (!givenUp && !linked) standSlotOffer();
      return;
    }
    if (givenUp) return;
    // The map a start finds for itself is only offered, so it is named and not held; the map the page was opened for is held to be opened.
    const found = await tab.start(wanted, true);
    if (givenUp) {
      // The map a late answer held for this tab is let go: the visitor is already on the empty map.
      tab.unreserve();
      return;
    }
    if ('library' in found && wanted === null && !linked && found.library !== null && !found.unready && !found.unread && unleftVisits() < 2) {
      // The map the tab would come back to is open in another tab: it is offered all the same, its
      // Resume taking it from that tab, and it never resumes by itself while that tab has it.
      const unleft = unleftVisits();
      await standStoredOffer(found.library, unleft > 0, () => !givenUp, unleft > 0, true);
      // A map that could not be read for the offer leaves the stored maps to choose from, as before.
      if (!givenUp && !restoreOffer()) useEditorStore.getState().setModal('maps', true);
    } else if ('library' in found) {
      useEditorStore.getState().setModal('maps', true);
      if (found.unready && found.library !== null) {
        const wantedMap = found.library;
        const apart = await oneOpening(() => openUnstoredApart(wantedMap, true, false, () => !givenUp));
        if (givenUp) return;
        if (apart === 'separate' || apart === 'asked') useEditorStore.getState().setModal('maps', false);
        else sayUnstored();
      } else if (found.unread) sayUnread();
    } else if ('open' in found && found.open === wanted) {
      await openStoredMap(found.open, true, () => !givenUp, true);
    } else if ('open' in found && !linked) {
      // A page that arrived with a map link asked for that map: nothing else is offered.
      const unleft = unleftVisits();
      // Two visits in a row ended on screen without a leave, the second after this map was offered:
      // it is not read a third time, and the stored maps stand in its place.
      if (unleft >= 2) {
        setAfterUnleft('maps');
        useEditorStore.getState().setModal('maps', true);
      } else await standStoredOffer(found.open, unleft > 0, () => !givenUp, unleft > 0);
    }
  } catch (err) {
    console.error('[maps] the stored maps could not be read', err);
    // A start that had already given up has said so.
    if (!givenUp) unread.emit();
  } finally {
    clearTimeout(limit);
    if (!givenUp) useEditorStore.getState().setMapArriving(false);
  }
}
