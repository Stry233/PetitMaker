/**
 * Inlines the item records a catalog category's index imports (`src/config/catalog/<category>/index.ts`,
 * one `import x from './<id>.json'` per item), so the dev server and the test runner, which load every
 * module separately, load a category's few hundred records as one module. A build bundles the records
 * anyway and never runs it. Each record stays on its import's line.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';
import type {} from 'vitest/config';

const CATEGORY_INDEX = /\/src\/config\/catalog\/[a-z-]+\/index\.ts$/;
const ITEM_IMPORT = /^import (\w+) from '\.\/([\w-]+\.json)';$/gm;

/** A digest of the records `code`, a category index at `path`, inlines. */
function recordsDigest(code: string, path: string): string {
  const hash = createHash('sha1');
  for (const [, , file] of code.matchAll(ITEM_IMPORT)) hash.update(file!).update('\0').update(readFileSync(join(dirname(path), file!)));
  return hash.digest('hex');
}

export function catalogInlinePlugin(): Plugin {
  return {
    name: 'petit-catalog-inline',
    enforce: 'pre',
    apply: 'serve',
    // Vitest's module cache keys a module on its own source, which does not hold the records it inlines.
    configureVitest({ defineCacheKeyGenerator }) {
      defineCacheKeyGenerator(({ id, sourceCode }) => {
        const path = id.split('?')[0]!;
        return CATEGORY_INDEX.test(path) ? recordsDigest(sourceCode, path) : undefined;
      });
    },
    transform(code, id) {
      const path = id.split('?')[0]!;
      if (!CATEGORY_INDEX.test(path)) return null;
      const out = code.replace(ITEM_IMPORT, (_, name: string, file: string) => {
        const record = join(dirname(path), file);
        this.addWatchFile(record);
        return `const ${name} = ${JSON.stringify(JSON.parse(readFileSync(record, 'utf8')))};`;
      });
      return { code: out, map: null };
    },
  };
}
