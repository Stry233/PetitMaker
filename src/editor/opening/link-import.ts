/**
 * A map the page was opened with through a link, offered through the import confirmation every
 * import shows: read once the page's start has read its stored maps and no saved map stands on
 * offer, so the map it would replace is the one the visitor is on, and installed only on their word.
 */
import { createSignal } from '../../core/base/signal';
import { inspectMapLink } from '../../io/import/file';
import { mapLinkCode, withoutMapLink } from '../../io/share';
import { useEditorStore } from '../../state/store';
import { reportImport } from '../editing/import-report';
import { commitImport, type PendingMap } from './import-flow';
import { freeNewMapTitle } from './map-library';
import { shownPlanetName } from '../planet/planet-names';
import { restoreOffer, subscribeRestoreOffer } from './restore';

/** Decodes the map a link carried to wait for the visitor's word, named by its planet where it has no
 *  title; a link that opens no map is reported and yields nothing. */
async function readMapLink(code: string): Promise<PendingMap | null> {
  const inspection = await inspectMapLink(code);
  if (inspection.status === 'ready') {
    await freeNewMapTitle(inspection.preview.state);
    return { inspection, name: shownPlanetName(inspection.preview.state.template, useEditorStore.getState().locale) };
  }
  reportImport(inspection);
  return null;
}

/** The map code this page's address carries, in its query or its fragment, taken off the address so a
 *  reload asks nothing again; null where it carries none. */
export function takeArrivingMapCode(): string | null {
  const code = mapLinkCode(location.search, location.hash);
  if (code !== null) history.replaceState(history.state, '', `${location.pathname}${withoutMapLink(location.search, location.hash)}`);
  return code;
}

/** The page's arriving link, as an external store its confirmation reads. */
interface LinkImport {
  /** Waits while the page's start reads its stored maps (`mapArriving`) and while a saved map stands
   *  on offer; the link is read once, by whichever watch first finds both settled, and again whenever
   *  the open page is given a new fragment, as a link pasted over the app's own address is. Returns
   *  the stop. */
  watch(): () => void;
  /** Installs the linked map; nothing when none waits. */
  confirm(): void;
  /** Puts the linked map away. */
  dismiss(): void;
  subscribe(listener: () => void): () => void;
  /** The linked map waiting for the visitor's word, or null. */
  snapshot(): PendingMap | null;
}

/** `arriving` yields the map code the page was opened with, or null. */
export function createLinkImport(arriving: () => string | null): LinkImport {
  const pending = createSignal<PendingMap | null>(null);
  let read = false;
  const readOnceSettled = (): void => {
    if (read || useEditorStore.getState().mapArriving || restoreOffer()) return;
    read = true;
    const code = arriving();
    if (code) void readMapLink(code).then((map) => { pending.emit(map); });
  };
  return {
    watch() {
      const stopArriving = useEditorStore.subscribe(readOnceSettled);
      const stopOffer = subscribeRestoreOffer(readOnceSettled);
      const again = (): void => { read = false; readOnceSettled(); };
      window.addEventListener('hashchange', again);
      readOnceSettled();
      return () => { stopArriving(); stopOffer(); window.removeEventListener('hashchange', again); };
    },
    confirm() {
      const waiting = pending.get();
      if (!waiting) return;
      pending.emit(null);
      commitImport(waiting);
    },
    dismiss() {
      if (pending.get()) pending.emit(null);
    },
    subscribe: (listener) => pending.subscribe(() => listener()),
    snapshot: () => pending.get(),
  };
}
