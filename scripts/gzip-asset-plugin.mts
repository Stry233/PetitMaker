/**
 * Serves an import ending in `?gzip` as an asset URL: a build emits the file gzip-compressed, named
 * `<name>-<hash>.gzip`, since ESA Pages serves a file of tens of megabytes as it is; the dev server
 * and the test runner hand out the file's own URL (`?url`). The reader tells the two apart by the gzip
 * magic bytes. Not `.gz`: some servers (Vite's preview among them) send a `.gz` file with
 * `Content-Encoding: gzip`, so the browser inflates it and a download's byte count no longer matches
 * the size manifest's.
 */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { gzipSync, constants as zlib } from 'node:zlib';
import type { Plugin } from 'vite';

const SUFFIX = '?gzip';

export function gzipAssetPlugin(): Plugin {
  let build = false;
  return {
    name: 'petit:gzip-asset',
    enforce: 'pre',
    configResolved(config) {
      build = config.command === 'build';
    },
    async resolveId(source, importer) {
      if (!source.endsWith(SUFFIX)) return null;
      const bare = source.slice(0, -SUFFIX.length);
      if (!build) return this.resolve(`${bare}?url`, importer, { skipSelf: true });
      const file = await this.resolve(bare, importer, { skipSelf: true });
      return file ? `${file.id}${SUFFIX}` : null;
    },
    load(id) {
      if (!build || !id.endsWith(SUFFIX)) return null;
      const file = id.slice(0, -SUFFIX.length);
      const source = gzipSync(readFileSync(file), { level: zlib.Z_BEST_COMPRESSION });
      return `export default import.meta.ROLLUP_FILE_URL_${this.emitFile({ type: 'asset', name: `${basename(file)}.gzip`, source })};`;
    },
  };
}
