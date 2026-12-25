/**
 * The offline edition's stand-in for `page-address.ts`. It keeps one map, so no address names a
 * stored map and no tab is opened for one, and its hosts refuse a package that opens a window.
 */

export function takeWantedMap(): string | null {
  return null;
}

export function openTabForMap(_id: string): boolean {
  return false;
}

export function newTabSharesStorage(): boolean {
  return false;
}
