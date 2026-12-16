/**
 * The page's reading of a pairing link (`live-wire.ts:pairingLink`), as the page opens and whenever
 * its address's fragment changes. A fragment that is `#pair=` and a whole code is taken out of the
 * address at once, so the code stays in no address a person copies or a history keeps, and is handed
 * to the page's link as a typed code would stand in the pairing step, with the assistant's panel
 * opened on it. It begins no connection: the user's press does. Any other fragment is left as it is,
 * and an edition without the live connection reads none.
 */
import { pressCommand } from '../../editor/commands/run';
import { SUPPORTS_OUTSIDE_AGENT } from '../../platform/build/edition';
import { readPairingFragment } from './live-wire';

/** Reads the address now and at each change of its fragment; returns the stop. */
export function watchPairAddress(): () => void {
  if (!SUPPORTS_OUTSIDE_AGENT) return () => {};
  const read = (): void => {
    const code = readPairingFragment(location.hash);
    if (code === undefined) return;
    history.replaceState(history.state, '', `${location.pathname}${location.search}`);
    // The link is the panel's lazy load; a connection that stands or is being made keeps its place and the code is dropped.
    void import('./live-link').then(({ outsideLink }) => {
      if (outsideLink.offer(code)) pressCommand('app.assistant', { on: true });
    });
  };
  read();
  addEventListener('hashchange', read);
  return () => removeEventListener('hashchange', read);
}
