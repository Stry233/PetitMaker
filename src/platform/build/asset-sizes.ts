/**
 * The build's size manifest, written beside `index.html`: every file the page may warm, by its
 * base-relative path, with its size in bytes as served before compression. The development server
 * answers the same path from the source tree (`scripts/warm-build.mts:assetSizeManifest`).
 */
import { siteRoot } from './site-root';

export const ASSET_SIZES_FILE = 'asset-sizes.json';

/** The manifest's shape: base-relative path to byte size. */
export type AssetSizes = Readonly<Record<string, number>>;

/** The manifest's key for `url`: its path under the site's root (`site-root.ts`), both resolved
 *  against the running script's address. */
export function assetSizeKey(url: string, root: string = siteRoot()): string {
  const here = typeof location !== 'undefined' ? location.href : 'http://localhost/';
  const rootPath = new URL(root, here).pathname;
  const path = decodeURI(new URL(url, here).pathname);
  return path.startsWith(rootPath) ? path.slice(rootPath.length) : path.replace(/^\//, '');
}
