/**
 * What every property test passes to fast-check: one fixed seed, so a commit always runs the same
 * cases and a verdict depends only on the product, and step lists that shrink a failing run to the
 * few steps that still fail.
 */
import fc from 'fast-check';
import type { Rng } from '../../core/base/rng';

const SEED = 20_261_203;

/** `fc.assert`'s options for `numRuns` cases from the shared seed; separate `stream`s of one test (one
 *  per template, say) start from distinct seeds, so they draw distinct cases. */
export function runs(numRuns: number, stream = 0): { seed: number; numRuns: number } {
  return { seed: SEED + stream, numRuns };
}

/** Lists of exactly `length` items drawn from `item`, as a session of that many steps is; a failing
 *  list shrinks to shorter ones too, the way `fc.array(item, { maxLength: length })` shrinks. */
export function steps<T>(item: fc.Arbitrary<T>, length: number): fc.Arbitrary<T[]> {
  return new FullLength(fc.array(item, { minLength: length, maxLength: length }), fc.array(item, { maxLength: length }));
}

class FullLength<T> extends fc.Arbitrary<T[]> {
  constructor(private readonly full: fc.Arbitrary<T[]>, private readonly shorter: fc.Arbitrary<T[]>) { super(); }
  generate(mrng: fc.Random, biasFactor: number | undefined): fc.Value<T[]> { return this.full.generate(mrng, biasFactor); }
  canShrinkWithoutContext(value: unknown): value is T[] { return this.shorter.canShrinkWithoutContext(value); }
  shrink(value: T[], context: unknown): fc.Stream<fc.Value<T[]>> { return this.shorter.shrink(value, context); }
}

const UNIT = fc.noBias(fc.integer({ min: 0, max: 2 ** 32 - 1 })).map((n) => n / 2 ** 32);

/** A run's random draws, `count` numbers spread evenly over [0, 1) that a test reads in order where it
 *  once read a seeded generator (`reader`); a failing run shrinks toward smaller draws. `fc.double`
 *  would not do: it spreads over representable floats, so nearly every draw lands within 1e-6 of 0 or 1. */
export function draws(count: number): fc.Arbitrary<number[]> {
  return fc.array(UNIT, { minLength: count, maxLength: count });
}

/** Reads `list` in order as a generator does; past its end it answers 0. */
export function reader(list: readonly number[]): () => number {
  let i = 0;
  return () => list[i++] ?? 0;
}

/** `list` read in order as the kernel's `Rng`, for a test that hands its draws to code taking one. */
export function tapeRng(list: readonly number[]): Rng {
  const float = reader(list);
  return {
    float,
    int: (maxExcl) => Math.floor(float() * maxExcl),
    range: (min, max) => min + float() * (max - min),
    pick: (arr) => arr[Math.floor(float() * arr.length)]!,
    gaussian: () => Math.sqrt(-2 * Math.log(1 - float())) * Math.cos(2 * Math.PI * float()),
  };
}

