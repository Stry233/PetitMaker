// What a sparse band's writer and reader both derive, and never send, is wire layout: a picture
// already shared reads only while the code's graph, the symbols' order, the mask and the pilots stay
// as they were written. And a read that fails must end: its work is bounded by a count, not a clock.
import { describe, it, expect } from 'vitest';
import { ldpcMessages } from '../../../../io/share/glyph/ldpc';
import { planFor, SPARSE_PROFILES } from '../../../../io/share/glyph/profiles';
import { FIRST_PASSES, MESSAGE_BUDGET } from '../../../../io/share/glyph/sparse-read';
import { sparseWireOf } from '../../../_support/sparse-wire';
import WIRE from '../../../fixtures/glyph/sparse-wire.json';

describe('the wire layout of a sparse band', () => {
  it.each(Object.entries(WIRE))('derives the same layout for %s', async (name, pinned) => {
    const [id, length] = name.split(':').map(Number);
    expect(await sparseWireOf(id!, length!)).toEqual(pinned);
  });

  it('never spends more than its budget of messages on a read, whatever the payload', () => {
    for (const profile of SPARSE_PROFILES) {
      for (const length of [1, 500, 9_000, 30_000, 49_638, 0xffff]) {
        const plan = planFor(length, profile)!;
        // The largest code still gets its first passes, which settle a picture as exported; the
        // rounds after them take only what the budget leaves.
        expect(ldpcMessages(length * 8, plan.checks!) * FIRST_PASSES, `${profile.name}, ${length} bytes`).toBeLessThan(MESSAGE_BUDGET);
      }
    }
  });
});
