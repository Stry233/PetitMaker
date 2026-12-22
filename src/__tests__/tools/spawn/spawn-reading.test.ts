/** What can spawn where on a built planet: the water classes, the fish tile rule and the creature verdicts. */
import { describe, expect, it } from 'vitest';
import type { MapMasks } from '../../../tools/reading/masks';
import { DEFAULT_WATER_PARAMS, classOfCode, readWater } from '../../../tools/spawn/water-classes';

/** Flat land of `size` x `size`, banks at `level`, with `cells` (x, y) made water at that level. */
function mapWith(size: number, cells: readonly (readonly [number, number])[], level = 0): MapMasks {
  const N = size * size;
  const m = { W: size, H: size, land: new Uint8Array(N).fill(1), elev: new Int8Array(N).fill(level), water: new Uint8Array(N) } as unknown as MapMasks;
  for (const [x, y] of cells) m.water[y * size + x] = 1;
  return m;
}
const block = (x0: number, y0: number, w: number, h = w): [number, number][] =>
  Array.from({ length: w * h }, (_, i) => [x0 + (i % w), y0 + Math.floor(i / w)]);
const at = (m: MapMasks, x: number, y: number) => y * m.W + x;
const fishTiles = (m: MapMasks) => Array.from(readWater(m).inWindow).filter(Boolean).length;
const classCount = (m: MapMasks, cls: string) => {
  const r = readWater(m);
  return Array.from(r.cls).filter((c, i) => r.inWindow[i] && classOfCode(c) === cls).length;
};

describe('fish tiles', () => {
  it('give a full 3x3 of water exactly one tile, its middle', () => {
    const m = mapWith(12, block(3, 3, 3));
    expect(fishTiles(m)).toBe(1);
    expect(readWater(m).inWindow[at(m, 4, 4)]).toBe(1);
  });

  it('give none to a plus shape, a 2x2, or a 2-wide channel, since every neighbour must be water', () => {
    const plus: [number, number][] = [[4, 3], [3, 4], [4, 4], [5, 4], [4, 5]];
    expect(fishTiles(mapWith(12, plus))).toBe(0);
    expect(fishTiles(mapWith(12, block(3, 3, 2)))).toBe(0);
    expect(fishTiles(mapWith(14, block(2, 5, 9, 2)))).toBe(0);
  });

  it('give none to a 3x3 with a corner missing', () => {
    const cells = block(3, 3, 3).filter(([x, y]) => !(x === 3 && y === 3));
    expect(fishTiles(mapWith(12, cells))).toBe(0);
  });

  it('count land 2 to 4 tiles away, diagonals included, and leave the middle of a 9x9 dead', () => {
    const m = mapWith(15, block(3, 3, 9));
    const r = readWater(m);
    expect(Array.from(r.inWindow).filter(Boolean).length).toBe(48);
    expect(r.shore[at(m, 7, 7)]).toBe(5);
    expect(r.inWindow[at(m, 7, 7)]).toBe(0);
    expect(r.shore[at(m, 3, 3)]).toBe(1);
  });
});

describe('water spawn classes', () => {
  it('reads a 5x5 pool as 9 river tiles and no lake', () => {
    const m = mapWith(12, block(3, 3, 5));
    expect(classCount(m, 'river')).toBe(9);
    expect(classCount(m, 'lake-low') + classCount(m, 'lake-high')).toBe(0);
  });

  it('reads a 6x6 pool as 16 lake tiles, low at layers 1 to 2 and high from layer 3', () => {
    expect(classCount(mapWith(12, block(3, 3, 6)), 'lake-low')).toBe(16);
    expect(classCount(mapWith(12, block(3, 3, 6), 3), 'lake-high')).toBe(16);
    expect(DEFAULT_WATER_PARAMS.lakeSide).toBe(6);
  });

  /** Two 8x8 pools side by side, the left one a layer above the right, a drop between them at x 9 | 10. */
  const falls = () => {
    const m = mapWith(20, [...block(2, 2, 8), ...block(10, 2, 8)], 3);
    for (const [x, y] of block(10, 2, 8)) m.elev[at(m, x, y)] = 2;
    return m;
  };

  it('[UI-NEW-FISH-CLASSES] tags fish tiles within 2 steps of a landing as waterfall, and none in the pool above', () => {
    const m = falls();
    const r = readWater(m);
    for (const x of [11, 12]) {
      expect(r.inWindow[at(m, x, 5)]).toBe(1);
      expect(classOfCode(r.cls[at(m, x, 5)]!)).toBe('waterfall');
    }
    for (const x of [8, 7]) expect(classOfCode(r.cls[at(m, x, 5)]!)).toBe('lake-high');
    expect(classOfCode(r.cls[at(m, 5, 5)]!)).not.toBe('waterfall');
    expect(classOfCode(r.cls[at(m, 14, 5)]!)).not.toBe('waterfall');
  });

  it('[UI-NEW-FISH-CLASSES] counts a middle pool of a cascade as below the fall above it only', () => {
    const m = mapWith(30, [...block(2, 2, 8), ...block(10, 2, 8), ...block(18, 2, 8)], 4);
    for (const [x, y] of block(10, 2, 8)) m.elev[at(m, x, y)] = 3;
    for (const [x, y] of block(18, 2, 8)) m.elev[at(m, x, y)] = 2;
    const r = readWater(m);
    const tag = (x: number) => classOfCode(r.cls[at(m, x, 5)]!);
    expect([tag(11), tag(16), tag(19)]).toEqual(['waterfall', 'lake-high', 'waterfall']);
  });

  it('[UI-NEW-FISH-CLASSES] makes no waterfall water where a fall lands on dry ground', () => {
    const r = readWater(mapWith(20, block(2, 2, 8), 3));
    expect(Array.from(r.cls, (c) => classOfCode(c))).not.toContain('waterfall');
  });

  it('gives the lip and the base no fish tile, since water on another layer is not water', () => {
    const m = falls();
    const r = readWater(m);
    expect(r.inWindow[at(m, 9, 5)]).toBe(0);
    expect(r.inWindow[at(m, 10, 5)]).toBe(0);
  });

  it('gives a 1-wide waterfall no fish tile at all', () => {
    const cells: [number, number][] = Array.from({ length: 10 }, (_, i) => [6, 2 + i]);
    const m = mapWith(16, cells, 3);
    for (let y = 7; y < 12; y++) m.elev[at(m, 6, y)] = 2;
    const r = readWater(m);
    expect(Array.from(r.inWindow).some(Boolean)).toBe(false);
  });

  it('keeps a lake tile out of the window when a step runs along its side', () => {
    const m = mapWith(20, block(2, 2, 8), 3);
    for (const [x, y] of block(10, 2, 1, 8)) { m.water[at(m, x, y)] = 1; m.elev[at(m, x, y)] = 2; }
    const r = readWater(m);
    expect(r.inWindow[at(m, 9, 5)]).toBe(0);
    expect(r.inWindow[at(m, 8, 5)]).toBe(1);
  });
});

describe('fishTagAt', () => {
  it('names a tile by its most specific tag and none outside fish tiles', async () => {
    const { fishTagAt, classBit } = await import('../../../tools/spawn/spawn-reading');
    const mask = new Uint32Array(4);
    mask[0] = classBit('river') | classBit('lake-high');
    mask[1] = classBit('river');
    const r = { W: 2, H: 2, mask } as never;
    expect(fishTagAt(r, 0, 0)).toBe('lake-high');
    expect(fishTagAt(r, 1, 0)).toBe('river');
    expect(fishTagAt(r, 0, 1)).toBeNull();
    expect(fishTagAt(r, 5, 5)).toBeNull();
  });
});
