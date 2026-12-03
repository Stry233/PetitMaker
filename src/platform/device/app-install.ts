/**
 * Installing the page as an app. A Chromium browser offers its own install dialog through
 * `beforeinstallprompt`, which fires once the page qualifies, often before the interface mounts; on
 * iPhone and iPad every browser is WebKit and has no install API, so there the page can only say
 * where the Share menu's Add to Home Screen is, in a browser whose menu has it.
 */
import { SUPPORTS_APP_INSTALL } from '../build/edition';
import { addsToHomeScreen } from './browser-env';
import { isInstalledApp } from './fullscreen';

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

/** How this page can be installed now: the browser's own dialog (`dialog`), the Share menu's steps
 *  (`steps`, a browser on iPhone or iPad whose Share menu has Add to Home Screen), or not at all
 *  (already installed, an edition without it, an app's built-in browser, or a browser that offers
 *  neither). */
export function installWay(): 'dialog' | 'steps' | null {
  if (!SUPPORTS_APP_INSTALL || isInstalledApp()) return null;
  if (offer) return 'dialog';
  return addsToHomeScreen() ? 'steps' : null;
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

/**
 * Opens the browser's install dialog and resolves whether the app was installed; null where the
 * browser made no offer. Synchronous up to the browser's call, which needs the press's user activation.
 * An offer is spent once answered, and the browser makes another when it may ask again.
 */
export function openInstallDialog(): Promise<boolean> | null {
  const asked = offer;
  if (!asked) return null;
  let shown: Promise<unknown>;
  try {
    shown = asked.prompt();
  } catch (error) {
    shown = Promise.reject(error);
  }
  // A refused call (no user activation) leaves the offer standing for a press.
  return Promise.resolve(shown).then(() => asked.userChoice).then(({ outcome }) => {
    if (offer === asked) {
      offer = null;
      tell();
    }
    return outcome === 'accepted';
  }, () => false);
}
