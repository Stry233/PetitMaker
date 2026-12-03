/**
 * The build's size manifest, written beside `index.html`: every file the page may warm, by its
 * base-relative path, with its size in bytes as served before compression. The development server
 * answers the same path from the source tree (`scripts/warm-build.mts:assetSizeManifest`).
 */
export const ASSET_SIZES_FILE = 'asset-sizes.json';

/** The manifest's shape: base-relative path to byte size. */
export type AssetSizes = Readonly<Record<string, number>>;

/** The manifest's key for `url`: its path under `base`, the build's `import.meta.env.BASE_URL`,
 *  both resolved against the running script's address. */
export function assetSizeKey(url: string, base: string): string {
  const here = typeof location !== 'undefined' ? location.href : 'http://localhost/';
  const root = new URL(base, here).pathname;
  const path = decodeURI(new URL(url, here).pathname);
  return path.startsWith(root) ? path.slice(root.length) : path.replace(/^\//, '');
}
