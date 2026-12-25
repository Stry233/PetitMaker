/**
 * Where a web host's package runs (`build/web-hosts.ts`). A host serves one package to its website and
 * to its own clients, and each lets a page do different things: a place is told by the marks measured
 * in it and gives the traits measured there, and a place no mark tells is one the host's package knows
 * nothing of (`WebHost.elsewhere`). The app's own site is a browser, except where the user agent
 * names another app or a browser measured to save nothing (`device/browser-env.ts`). Interface code
 * asks a trait and never a place.
 */
import { activeWebHost, type PageMarks, type PlaceTraits } from '../build/web-hosts';
import { browserEnv, unknownDownloadPlace } from '../device/browser-env';

export type { PlaceTraits };

/** A browser of its own, and every page the agent tells nothing of: every way of handing something
 *  to the player works. */
const BROWSER: PlaceTraits = { downloads: 'arrives', pictureCopy: true, textCopy: true };

/** The app's own site in another app's built-in browser: the page hears nothing of a download there,
 *  as in a host's unmeasured place. A picture written to the clipboard was measured in none of them
 *  and is not offered; text goes by the clipboard interface or the copy command, and a refused copy
 *  is told. */
const OTHER_APP: PlaceTraits = { downloads: 'untold', pictureCopy: false, textCopy: true };

/** The app's own site in a browser measured to save nothing: the same, and the player is in a
 *  browser already. */
const UNSAVING_BROWSER: PlaceTraits = { ...OTHER_APP, ownBrowser: true };

/** The app's own site, by the browser it is opened in. */
function ownSitePlace(): PlaceTraits {
  const env = browserEnv();
  const place = env && unknownDownloadPlace(env);
  return place === 'app' ? OTHER_APP : place === 'browser' ? UNSAVING_BROWSER : BROWSER;
}

/** What this page can tell of where it runs; null outside a page. */
function pageMarks(): PageMarks | null {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return null;
  // A frame of another origin still reads which window is the top one; only that window's contents are refused.
  return { userAgent: navigator.userAgent, framed: window.self !== window.top };
}

let staged: PlaceTraits | null = null;
let read: PlaceTraits | null = null;

/** What the place this page runs in lets it do. */
export function placeTraits(): PlaceTraits {
  if (staged) return staged;
  if (!read) {
    const marks = pageMarks();
    const host = activeWebHost();
    read = marks && host ? host.places.find((place) => place.holds(marks))?.traits ?? host.elsewhere : ownSitePlace();
  }
  return read;
}

/** Stages a place's traits for a test or a harness, or with null reads the page again. */
export function __setPlaceTraits(traits: PlaceTraits | null): void {
  staged = traits;
  read = null;
}
