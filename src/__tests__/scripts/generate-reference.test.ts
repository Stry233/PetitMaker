/**
 * The engine reference's marked sections are generated from the code they describe, so a reader of
 * `docs/ARCHITECTURE.md` reads the contracts as they stand; a change that moves one regenerates the
 * document (`npm run docs:generate`).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { referenceBlocks, rewriteReferenceDoc } from '../../../scripts/generate-reference-core.mts';

const ROOT = resolve(__dirname, '..', '..', '..');
const read = (file: string): string => readFileSync(resolve(ROOT, file), 'utf8');

describe('engine reference', () => {
  it('holds the sections the code generates today', () => {
    const current = read('docs/ARCHITECTURE.md');
    expect(rewriteReferenceDoc(current, referenceBlocks(read)) === current).toBe(true);
  });
});
