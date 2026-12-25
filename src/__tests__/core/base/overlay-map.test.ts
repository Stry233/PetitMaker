import { describe, expect, it } from 'vitest';
import { OverlayMap } from '../../../core/base/overlay-map';

/** A fixed sequence of pseudo-random integers below `n`. */
function dice(seed: number): (n: number) => number {
  let s = seed;
  return (n) => { s = (s * 1103515245 + 12345) % 2 ** 31; return Math.floor((s / 2 ** 31) * n); };
}

describe('a map that reads through to its base', () => {
  it('answers as a copy of the base with the same edits would, order and size included', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const roll = dice(seed);
      const base = new Map<string, number>(Array.from({ length: roll(8) }, (_, i): [string, number] => [`k${i * 2}`, i]));
      const before = [...base];
      const copy = new Map(base), overlay = new OverlayMap(base);
      for (let step = 0; step < 60; step++) {
        const key = `k${roll(12)}`, act = roll(20);
        if (act === 0) { copy.clear(); overlay.clear(); }
        else if (act < 9) expect(overlay.delete(key), `seed ${seed} step ${step}`).toBe(copy.delete(key));
        else { copy.set(key, step); overlay.set(key, step); }
        expect([...overlay], `seed ${seed} step ${step}`).toEqual([...copy]);
        expect(overlay.size).toBe(copy.size);
        expect([overlay.has(key), overlay.get(key)]).toEqual([copy.has(key), copy.get(key)]);
      }
      expect([...overlay.keys()]).toEqual([...copy.keys()]);
      expect([...overlay.values()]).toEqual([...copy.values()]);
      const walked: [string, number][] = [];
      overlay.forEach((value, key) => walked.push([key, value]));
      expect(walked).toEqual([...copy]);
      expect([...base], 'the base is never written').toEqual(before);
    }
  });
});
