/**
 * What the page's own address says beyond the site: the stored map a tab was opened for. The map's
 * id rides in the fragment, which a browser sends to no server and keeps out of the referrer, and
 * leaves the address as it is read, so a reload opens the tab's own map and a copied address names
 * no map of this browser.
 */

/** The fragment naming the stored map a new tab opens: `#open=` and a record id, and nothing else.
 *  Any other fragment is not this module's to touch. */
const OPEN_MAP_FRAGMENT = 'open';

/** The id an address of this page may carry: a record id as the library mints it. */
const MAP_ID = /^[A-Za-z0-9_-]{1,80}$/;

/** The stored map this page was opened for, read and taken out of the address; null where it names
 *  none, or where there is no address to read. */
export function takeWantedMap(): string | null {
  if (typeof location === 'undefined' || typeof history === 'undefined') return null;
  const head = `#${OPEN_MAP_FRAGMENT}=`;
  if (!location.hash.startsWith(head)) return null;
  const wanted = location.hash.slice(head.length);
  history.replaceState(history.state, '', `${location.pathname}${location.search}`);
  return MAP_ID.test(wanted) ? wanted : null;
}

/** Whether a tab this page opens reaches what this page stored: so for the top-level page and for
 *  a frame of its own origin. Where a page of another origin frames this one, a browser may keep
 *  the frame's storage apart by the site that holds it, and a new top-level tab is under no such
 *  site: it would find none of the maps. The framing is the page's own to read; no host is named. */
export function newTabSharesStorage(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.top === window.self) return true;
  // Reading a frame of another origin is refused, which is the answer.
  try { return window.top !== null && window.top.location.origin === location.origin; } catch { return false; }
}

/** Opens this page in a new tab for stored map `id`; false where the browser opened none. The new
 *  tab shares nothing of this one's session, so it starts as a tab of its own. */
export function openTabForMap(id: string): boolean {
  if (typeof window === 'undefined' || !MAP_ID.test(id) || !newTabSharesStorage()) return false;
  const address = `${location.pathname}#${OPEN_MAP_FRAGMENT}=${id}`;
  // With `noopener` the call answers null whether or not a tab opened, so the answer is only whether it threw.
  try { window.open(address, '_blank', 'noopener'); return true; } catch { return false; }
}
