/**
 * The offline edition's stand-in for `web-host-place.ts`. A Lite package has no web host and runs only in
 * its host's container, so it reads no place from the agent: the agent readings name other platforms'
 * apps, which a host refuses in its package (`LiteHost.names`). The edition starts no download and writes
 * no clipboard, so of these traits only `ownBrowser` is read, and a container is not a browser of the
 * player's own.
 */
import type { PlaceTraits } from '../build/web-hosts';

export type { PlaceTraits };

const CONTAINER: PlaceTraits = { downloads: 'arrives', pictureCopy: true, textCopy: true };

let staged: PlaceTraits | null = null;

/** What the place this page runs in lets it do. */
export function placeTraits(): PlaceTraits {
  return staged ?? CONTAINER;
}

/** Stages a place's traits for a test or a harness, or with null returns to the container's. */
export function __setPlaceTraits(traits: PlaceTraits | null): void {
  staged = traits;
}
