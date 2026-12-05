/** The examples a new library starts with, and each one laid whole on open flat ground at any turn:
 *  `examples-placed.test.ts` and `examples-placed-<n>.test.ts` each take a part of the examples
 *  (`examplesPlacedWholePart`). */
import { expect } from 'vitest';
import { spec } from '../../_support/spec';
import { shardOf } from '../../_support/shard';
import { BLUEPRINT_MAX_SIDE } from '../../../tools/blueprint';
import { layBlueprint } from '../../../editor/editing/blueprint';
import { isLegalMap } from '../../../rules/legality';
import { decodeBlueprints, type BlueprintRecord } from '../../../io/blueprint';
import { EXAMPLE_BLUEPRINTS_FILE } from '../../../config/blueprints';
import { world } from '../_world';

/** The examples a new library starts with, as their file holds them. */
export function examples(): BlueprintRecord[] {
  const read = decodeBlueprints(EXAMPLE_BLUEPRINTS_FILE);
  if ('error' in read) throw new Error(read.error);
  return read.records;
}

/** The number of files the examples laid whole are split across: part 1 in `examples-placed.test.ts`,
 *  part n in `examples-placed-<n>.test.ts`. */
export const EXAMPLES_PLACED_PARTS = 3;

/** Part `part` of the examples, each at most the largest blueprint and laid whole and legal on open
 *  flat ground at every turn. */
export function examplesPlacedWholePart(part: number): void {
  for (const record of shardOf(examples(), part, EXAMPLES_PLACED_PARTS)) {
    spec('BLUE-13', `${record.name} is at most the largest blueprint and places whole on open flat ground at any turn`, () => {
      const { body } = record;
      expect(Math.max(body.w, body.h)).toBeLessThanOrEqual(BLUEPRINT_MAX_SIDE);
      for (const quarters of [0, 1, 2, 3]) {
        const w = world();
        const at = w.openGround(Math.max(body.w, body.h), Math.max(body.w, body.h));
        const { skips } = layBlueprint(w.sandbox.door(), record, { at, quarters }, null);
        expect({ quarters, skips }).toEqual({ quarters, skips: { ground: 0, objects: 0, capped: 0, unknown: 0 } });
        expect(isLegalMap(w.state, w.sandbox.kit.registry), `quarters ${quarters}`).toBe(true);
      }
    });
  }
}
