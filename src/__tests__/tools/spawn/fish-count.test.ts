/** The most fish a layout can hold: 3x3 spacing, 5 per location, river counted per layer. */
import { describe, expect, it } from 'vitest';
import type { MapMasks } from '../../../tools/reading/masks';
import { countFish } from '../../../tools/spawn/fish-count';
import { classBit, type SpawnReading } from '../../../tools/spawn/spawn-reading';
import { classOfCode, readWater } from '../../../tools/spawn/water-classes';

type Pool = readonly [x: number, y: number, size: number, level: number];

/** A 60x40 flat map with square pools, read into the masks the counter takes. */
function reading(pools: readonly Pool[]): SpawnReading {
  const W = 60, H = 40;
  const masks = { W, H, land: new Uint8Array(W * H).fill(1), elev: new Int8Array(W * H), water: new Uint8Array(W * H) } as unknown as MapMasks;
  for (const [x0, y0, size, level] of pools) {
    // Banks stand at the pool's own level, so no side of it pours.
    for (let y = y0 - 1; y <= y0 + size; y++) for (let x = x0 - 1; x <= x0 + size; x++) masks.elev[y * W + x] = level;
    for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) masks.water[y * W + x] = 1;
  }
  const water = readWater(masks);
  const mask = new Uint32Array(W * H);
  water.inWindow.forEach((on, i) => { if (on) mask[i] = classBit(classOfCode(water.cls[i]!)!); });
  return { W, H, masks, mask } as unknown as SpawnReading;
}

describe('countFish', () => {
  it('fits one fish in a 3x3 and in a 5x5', () => {
    expect(countFish(reading([[2, 2, 3, 0]])).river).toBe(1);
    expect(countFish(reading([[2, 2, 5, 0]])).river).toBe(1);
  });

  it('fits four in a 6x6 lake', () => {
    expect(countFish(reading([[2, 2, 6, 0]]))).toEqual({ river: 0, waterfall: 0, 'lake-low': 4, 'lake-high': 0 });
  });

  it('caps a location at 5 and counts river layers apart', () => {
    const row = (level: number, y: number): Pool[] => Array.from({ length: 7 }, (_, i) => [1 + i * 7, y, 3, level]);
    expect(countFish(reading(row(0, 1))).river).toBe(5);
    expect(countFish(reading([...row(0, 1), ...row(1, 8), ...row(2, 15), ...row(3, 22)])).river).toBe(15);
  });

  it('finds the four corners of a lake whatever order it places in', () => {
    expect(countFish(reading([[2, 2, 7, 3]]))['lake-high']).toBe(4);
    expect(countFish(reading([[2, 2, 9, 3]]))['lake-high']).toBe(5);
  });
});
