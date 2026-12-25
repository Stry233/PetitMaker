/**
 * Installing the page as an app. A Chromium browser offers its own install dialog through
 * `beforeinstallprompt`, which fires once the page qualifies, often before the interface mounts; on
 * iPhone and iPad every browser is WebKit and has no install API. Many phone browsers (HarmonyOS's
 * ArkWeb, vendor Android browsers) fire the offer and open no dialog for it, and then `prompt()`'s
 * answer never settles; there, and where no offer comes, the page says where the browser's own menu
 * adds it to the home screen.
 */
import { SUPPORTS_APP_INSTALL } from '../../build/edition';
import { homeScreenSteps } from '../browser-env';
import { isInstalledApp } from '../fullscreen';

/** Chromium's install offer, which the DOM typings lack. `prompt` opens its dialog once, and only
 *  within a user activation. */
interface InstallOffer extends Event {
  prompt(): Promise<unknown>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let offer: InstallOffer | null = null;
const listeners = new Set<() => void>();
const tell = (): void => { for (const listener of listeners) listener(); };

/**
 * Holds the browser's install offer for the rest of the page: prevented, so the browser keeps it for
 * a press of the page's own, and let go once the app is installed. It takes an offer the page's early
 * script held before this ran, since on a first visit the offer comes before the app starts; returns
 * the unwatch.
 */
export function watchInstallOffer(): () => void {
  if (!SUPPORTS_APP_INSTALL || typeof window === 'undefined') return () => {};
  // An offer fired before this module ran was held by `public/install-offer.js`.
  const early = (window as Window & { petitInstallOffer?: Event | null }).petitInstallOffer;
  if (early) offer = early as InstallOffer;
  const offered = (event: Event): void => {
    event.preventDefault();
    offer = event as InstallOffer;
    tell();
  };
  const installed = (): void => {
    offer = null;
    tell();
  };
  window.addEventListener('beforeinstallprompt', offered);
  window.addEventListener('appinstalled', installed);
  return () => {
    window.removeEventListener('beforeinstallprompt', offered);
    window.removeEventListener('appinstalled', installed);
    offer = null;
  };
}

/** The steps through a browser's own menu (`browser-env.ts:homeScreenSteps`). */
export type HomeScreenSteps = 'share' | 'menu' | 'android';

/** How this page can be installed now: the browser's own dialog where it made an offer (`dialog`),
 *  except on iPhone and iPad, whose browsers have none; else the steps through the browser's own menu
 *  where it adds the page so; or not at all (already installed, an edition without it, an app's
 *  built-in browser, or a desktop browser that made no offer). */
export function installWay(): 'dialog' | HomeScreenSteps | null {
  if (!SUPPORTS_APP_INSTALL || isInstalledApp()) return null;
  const steps = homeScreenSteps();
  if (steps === 'share') return steps;
  return offer ? 'dialog' : steps;
}

/** Whether an install may still be offered during this visit: never in an edition without it or in
 *  an app already installed, whatever the browser does later. */
export function installMayArrive(): boolean {
  return SUPPORTS_APP_INSTALL && !isInstalledApp();
}

/** Subscribes to `installWay` changing as the browser makes or withdraws its offer. */
export function onInstallWayChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** How long a phone browser's dialog may take to take the page's focus before the press counts it
 *  as never opened, in ms. */
const DIALOG_SHOWS_MS = 2_000;

/** Resolves once the page loses focus or is hidden, as a browser dialog over it makes it; returns the stop. */
function whenPageCovered(covered: () => void): () => void {
  const hidden = (): void => { if (document.visibilityState === 'hidden') covered(); };
  window.addEventListener('blur', covered);
  document.addEventListener('visibilitychange', hidden);
  return () => { window.removeEventListener('blur', covered); document.removeEventListener('visibilitychange', hidden); };
}

/**
 * Opens the browser's install dialog and resolves how it went: `installed`, `dismissed` (closed, or
 * refused for want of a press's user activation, which leaves the offer standing), or `no-dialog`
 * where a phone browser with menu steps neither answered nor covered the page within
 * `DIALOG_SHOWS_MS`, which spends its offer so the next press goes straight to the steps; null where
 * the browser made no offer. Synchronous up to the browser's call, which needs the press's user
 * activation. An offer is spent once answered, and the browser makes another when it may ask again.
 */
export function openInstallDialog(): Promise<'installed' | 'dismissed' | 'no-dialog'> | null {
  const asked = offer;
  if (!SUPPORTS_APP_INSTALL || !asked) return null;
  const spend = (): void => {
    if (offer !== asked) return;
    offer = null;
    tell();
  };
  let covered = false;
  const stopWatch = whenPageCovered(() => { covered = true; });
  let shown: Promise<unknown>;
  try {
    shown = asked.prompt();
  } catch (error) {
    shown = Promise.reject(error);
  }
  const answered = Promise.resolve(shown).then(() => asked.userChoice).then(({ outcome }) => {
    spend();
    return outcome === 'accepted' ? 'installed' as const : 'dismissed' as const;
  }, () => 'dismissed' as const);
  // A desktop browser's dialog may leave the page focused, so only a phone browser with steps to fall back on is timed.
  if (homeScreenSteps() === null) return answered.finally(stopWatch);
  const unopened = new Promise<'no-dialog' | null>((resolve) => {
    setTimeout(() => resolve(covered ? null : 'no-dialog'), DIALOG_SHOWS_MS);
  });
  return Promise.race([answered, unopened]).then((first) => {
    if (first !== 'no-dialog') return first ?? answered;
    spend();
    return first;
  }).finally(stopWatch);
}
