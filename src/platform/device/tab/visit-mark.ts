/**
 * Whether the visit before this one, in this tab, ended while its page was on screen and was never
 * left: the browser ended the page (a phone's browser does so to a page that holds too much), or
 * the device did. A page is told nothing before such an end, so the tab keeps a mark while a visit
 * is on screen and takes it down when the page is hidden or left; a start that still finds it
 * follows such an end. A reload, another address, a closed tab and the back-forward cache all leave
 * the page, and a page ended while hidden was not on screen, so none of them counts.
 */
import { IS_LITE } from '../../build/edition';
import { browserTabChannel, browserTabLocks, tabLockFreed, tabLocksAvailable } from '../../async/tab-locks';
import { readTabVisit, writeTabVisit } from '../../storage/prefs';

/** The channel on which a start asks whether the page of a visit lives, and that page answers. */
const VISITS = 'petit-visit';
type VisitWord = { asks: string } | { lives: string };

/** The page's one answer, read from the tab's mark before this visit writes its own. */
let unleft: number | null = null;
/** The lock the visit that left the mark held while its page lived, as the mark names it. */
let lastLock: string | null = null;

/** How many visits in a row, this one not counted, ended on screen without a leave: 0 after a page
 *  that was left or hidden as it ended, and at a tab's first start. Always 0 in the offline edition,
 *  which keeps no mark: whether a host's container tells a page that it is closed is not measured,
 *  and a host that does not would make every start one after such an end. */
export function unleftVisits(): number {
  if (unleft === null) {
    const mark = IS_LITE ? null : readTabVisit();
    unleft = mark === null ? 0 : mark.ends + 1;
    lastLock = mark?.lock ?? null;
  }
  return unleft;
}

/** Whether the visit whose mark this start found is over: its page held a lock for as long as it
 *  lived, and the answer comes as the browser lets that lock go, which nothing places before the
 *  next page's start. False where the visit goes on: a living page answers for its lock on the
 *  tabs' channel, as the page of the tab a duplicate was copied from does. False too where it
 *  cannot be told (a mark that names no lock, a browser without the locks, the offline edition),
 *  and once this page is hidden or left, when the question is no longer this start's. */
export async function lastVisitEnded(): Promise<boolean> {
  const lock = unleftVisits() > 0 ? lastLock : null;
  if (IS_LITE || lock === null || !tabLocksAvailable()) return false;
  const dropped = new AbortController();
  const visits = browserTabChannel<VisitWord>(VISITS);
  const deaf = visits.listen((word) => { if ('lives' in word && word.lives === lock) dropped.abort(); });
  const hidden = (): void => { if (document.visibilityState !== 'visible') dropped.abort(); };
  const left = (): void => dropped.abort();
  document.addEventListener('visibilitychange', hidden);
  window.addEventListener('pagehide', left);
  try {
    visits.post({ asks: lock });
    await tabLockFreed(lock, dropped.signal);
    return !dropped.signal.aborted;
  } catch {
    return false;
  } finally {
    deaf();
    document.removeEventListener('visibilitychange', hidden);
    window.removeEventListener('pagehide', left);
  }
}

/** A lock of this visit's own, held for as long as its page lives, once the browser reports it
 *  held; null where the browser has no locks, grants none or does not report this one. */
async function holdVisitLock(): Promise<{ name: string; release: () => void } | null> {
  if (!tabLocksAvailable()) return null;
  const name = `petit-visit:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  try {
    const hold = await browserTabLocks.take(name);
    if (!hold) return null;
    if ((await browserTabLocks.names()).includes(name)) return { name, release: hold.release };
    hold.release();
  } catch {
    // A browser that refuses its locks: the visit goes without one.
  }
  return null;
}

/** Keeps the tab's mark of this visit, standing while the page is in view, and answers a start
 *  that asks whether this page lives; the mark names the visit's lock only once it is held.
 *  Returns the stop, which leaves the mark as it stands. Nothing in the offline edition. */
export function watchVisit(): () => void {
  if (IS_LITE) return () => {};
  const ends = unleftVisits();
  let lock: { name: string; release: () => void } | null = null;
  let stopped = false;
  let gone = false;
  const stand = (): void => writeTabVisit(!gone && document.visibilityState === 'visible' ? ends : null, lock?.name ?? null);
  const leave = (): void => { gone = true; writeTabVisit(null); };
  // A page taken back out of the back-forward cache is on screen again without a start.
  const back = (e: PageTransitionEvent): void => { if (e.persisted) { gone = false; stand(); } };
  const visits = browserTabChannel<VisitWord>(VISITS);
  const deaf = visits.listen((word) => { if ('asks' in word && lock !== null && word.asks === lock.name) visits.post({ lives: lock.name }); });
  stand();
  void holdVisitLock().then((held) => {
    if (stopped) { held?.release(); return; }
    lock = held;
    if (held) stand();
  });
  document.addEventListener('visibilitychange', stand);
  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', back);
  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', stand);
    window.removeEventListener('pagehide', leave);
    window.removeEventListener('pageshow', back);
    deaf();
    lock?.release();
  };
}

/** Tests only: the next reading is a new page's. */
export function __resetVisitMark(): void {
  unleft = null;
  lastLock = null;
}
