/** Which recommended tasks stand in a welcome's rows, over any run of turns. */
import { describe, expect, it } from 'vitest';
import { deal, exchange } from '../../../../ui/agent/welcome/shuffle';

/** A small seeded source, so a failing run can be replayed. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

const MEMBERS = Array.from({ length: 12 }, (_, i) => `m${i}`);

describe('dealing the rows', () => {
  it('puts the leading members first and never a member twice, at any count', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const random = seeded(seed);
      const lead = seed % 5;
      const count = 1 + (seed % 9);
      const shown = deal([], MEMBERS, lead, count, random);
      expect(shown).toHaveLength(Math.min(count, MEMBERS.length));
      expect(new Set(shown).size).toBe(shown.length);
      expect(shown.slice(0, Math.min(lead, count))).toEqual(MEMBERS.slice(0, Math.min(lead, count)));
    }
  });

  it('keeps the rows that stand when the count grows', () => {
    const random = seeded(7);
    const three = deal([], MEMBERS, 0, 3, random);
    expect(deal(three, MEMBERS, 0, 5, random).slice(0, 3)).toEqual(three);
  });
});

describe('a run of turns', () => {
  it('keeps the count, shows no member twice, leaves the kept row and brings in only members not shown', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const random = seeded(seed);
      let shown = deal([], MEMBERS, 0, 2 + (seed % 5), random);
      const kept = shown[seed % shown.length]!;
      for (let turn = 0; turn < 30; turn++) {
        const swaps = 1 + (turn % 2);
        const next = exchange(shown, MEMBERS, swaps, kept, random);
        expect(next).toHaveLength(shown.length);
        expect(new Set(next).size).toBe(next.length);
        expect(next).toContain(kept);
        const arrived = next.filter((id) => !shown.includes(id));
        expect(arrived).toHaveLength(Math.min(swaps, shown.length - 1));
        shown = next;
      }
    }
  });

  it('changes nothing when every member already stands', () => {
    const all = MEMBERS.slice(0, 4);
    expect(exchange(all, all, 2, null, seeded(3))).toEqual(all);
  });
});
