/**
 * The saves the repair-legality tests open, a fixture save or a released build's export, and the map
 * each opens as once its automatic repair has landed: `repair-legality.test.ts` and
 * `repair-legality-<n>.test.ts` each take a part of the saves (`repairedSavesPart`).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parseSave } from '../../../io/save/parse';
import { loadParsedSave } from '../../../io/import/open-save';
import { createDefaultRegistry } from '../../../rules';
import { applyRelocation } from '../../../tools/repair/relocation-plan';
import { isLegalMap } from '../../../rules/legality';
import { createExecutor } from '../../../state/executor';
import { shardOf } from '../../_support/shard';

const FIXTURES = join(__dirname, '..', '..', 'fixtures');
const SAVES_DIR = join(FIXTURES, 'saves');
const COMPAT = join(FIXTURES, 'compat', '1.5.557');
const SAVES: [string, string][] = [
  ...readdirSync(SAVES_DIR).filter((f) => f.endsWith('.json.gz')).sort()
    .map((f): [string, string] => [f.replace('.json.gz', ''), join(SAVES_DIR, f)]),
  ...readdirSync(COMPAT).filter((f) => f.endsWith('.json-min.json.gz')).sort()
    .map((f): [string, string] => [`${f.replace('.json-min.json.gz', '')} (released 1.5.557)`, join(COMPAT, f)]),
];

/** The number of files the saves are split across: part 1 in `repair-legality.test.ts`, part n in
 *  `repair-legality-<n>.test.ts`. */
export const REPAIRED_SAVE_PARTS = 3;

/** The map a load opens from `json` once its automatic repair has landed, with what the repair did. */
export function autoRepaired(json: string) {
  const rules = createDefaultRegistry();
  const { state, cleared } = loadParsedSave(parseSave(JSON.parse(json)));
  const result = cleared.report ? applyRelocation(createExecutor(state, rules), state, cleared.report.plan) : null;
  return { state, cleared, result, legal: isLegalMap(state, rules) };
}

/** Part `part` of the saves as a test file runs it: each opens, once repaired, as a map every rule
 *  accepts, with nothing the repair's picture did not show. */
export function repairedSavesPart(part: number): void {
  describe.each(shardOf(SAVES, part, REPAIRED_SAVE_PARTS))('auto repair of %s', (_name, file) => {
    it('[PLAN-27, PLAN-29] leaves a map every rule accepts, as its picture showed', () => {
      const { result, legal } = autoRepaired(gunzipSync(readFileSync(file)).toString('utf8'));
      expect(legal).toBe(true);
      expect(result?.unplanned ?? 0).toBe(0);
    });
  });
}
