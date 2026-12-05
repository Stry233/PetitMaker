/**
 * Inlines the item records a catalog category's index imports (`src/config/catalog/<category>/index.ts`,
 * one `import x from './<id>.json'` per item), so the dev server and the test runner, which load every
 * module separately, load a category's few hundred records as one module. A build bundles the records
 * anyway and never runs it. Each record stays on its import's line.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

const CATEGORY_INDEX = /\/src\/config\/catalog\/[a-z-]+\/index\.ts$/;
const ITEM_IMPORT = /^import (\w+) from '\.\/([\w-]+\.json)';$/gm;

export function catalogInlinePlugin(): Plugin {
  return {
    name: 'petit-catalog-inline',
    enforce: 'pre',
    apply: 'serve',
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
