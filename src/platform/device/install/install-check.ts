/**
 * A development build's readout of how a real phone's browser treats the page (`?install-check`):
 * its agent, the install way, the pointer and zoom readings the interface starts from, and the
 * events an install dialog moves (the offer and its answer, focus, visibility, presses).
 */
import { installWay } from './app-install';
import { homeScreenSteps, zoomedRectsAreVisual } from '../browser-env';
import { inputReadings } from '../input-mode';

interface HeldOffer extends Event { readonly userChoice?: Promise<{ outcome: string }> }

/** Whether this page asked for the readout. */
export function installCheckAsked(): boolean {
  return typeof location !== 'undefined' && new URLSearchParams(location.search).has('install-check');
}

const displayMode = (): string => ['standalone', 'fullscreen', 'minimal-ui', 'browser']
  .find((mode) => window.matchMedia?.(`(display-mode: ${mode})`).matches) ?? 'unknown';

/** The readings as they stand now, one line each. */
export function installCheckFacts(): string[] {
  const input = Object.entries(inputReadings()).map(([name, value]) => `${name} ${String(value)}`).join('  ');
  return [
    `ua ${navigator.userAgent}`,
    `steps ${String(homeScreenSteps())}  way ${String(installWay())}  display ${displayMode()}`,
    input,
    `zoom-standard ${String(zoomedRectsAreVisual())}  dpr ${window.devicePixelRatio}  window ${window.innerWidth}x${window.innerHeight}  screen ${screen.width}x${screen.height}`,
  ];
}

/** Reports each event as a line, timed from the call; returns the stop function. */
export function watchInstallCheck(report: (line: string) => void): () => void {
  const start = performance.now();
  const log = (line: string): void => report(`${Math.round(performance.now() - start)} ms ${line}`);
  const answer = (offer: HeldOffer, from: string): void => {
    log(`offer ${from}`);
    void offer.userChoice?.then(({ outcome }) => log(`offer answered: ${outcome}`), () => log('offer answer failed'));
  };
  const early = (window as Window & { petitInstallOffer?: HeldOffer | null }).petitInstallOffer;
  if (early) answer(early, 'held before the app started');
  const listeners: [EventTarget, string, (event: Event) => void][] = [
    [window, 'beforeinstallprompt', (event) => answer(event as HeldOffer, 'came')],
    [window, 'blur', () => log('page lost focus')],
    [window, 'focus', () => log('page focused')],
    [window, 'appinstalled', () => log('appinstalled')],
    [window, 'pointerdown', (event) => log(`press ${(event as PointerEvent).pointerType}`)],
    [document, 'visibilitychange', () => log(`page ${document.visibilityState}`)],
  ];
  for (const [target, type, fn] of listeners) target.addEventListener(type, fn, true);
  return () => { for (const [target, type, fn] of listeners) target.removeEventListener(type, fn, true); };
}
