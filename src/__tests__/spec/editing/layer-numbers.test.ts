/** The layer numbers' plan: which cells carry a number, and the lengths along each outline. */
import { describe, expect, it } from 'vitest';
import { spec } from '../../_support/spec';
import { rect, TerrainType, world } from '../_world';
import type { GridState } from '../../../core/model/types';
import { limitSides, planNumbers, surfaceAt, type OutlineEdge } from '../../../view/shared/terrain/number-cells';
import { numberMarks } from '../../../view/shared/terrain/number-marks';

const NONE: ReadonlySet<number> = new Set();

/** Every edge of the map that starts in the box. */
const edgesNear = (state: GridState, box: { x: number; y: number; w: number; h: number }): OutlineEdge[] =>
  planNumbers(state, NONE).edges.filter((e) => e.x >= box.x && e.x < box.x + box.w && e.y >= box.y && e.y < box.y + box.h);
const lengths = (edges: OutlineEdge[]): string[] => edges.map((e) => `${e.side} ${e.count}`).sort();

describe('outline edge lengths', () => {
  spec('EDIT-108', 'writes a rectangle\'s width and height once each', () => {
    const w = world();
    const at = w.openGround(24, 8);
    expect(w.stroke(rect({ x: at.x + 2, y: at.y + 2 }, 18, 4), TerrainType.Mountain, 1).ok).toBe(true);
    expect(lengths(edgesNear(w.state, { ...at, w: 24, h: 8 }))).toEqual(['left 4', 'top 18']);
  });

  spec('EDIT-108', 'writes both of two opposite sides that differ, and no side one cell long', () => {
    const w = world();
    const at = w.openGround(12, 10);
    expect(w.stroke(rect({ x: at.x + 2, y: at.y + 2 }, 6, 2), TerrainType.Mountain, 1).ok).toBe(true);
    expect(w.stroke(rect({ x: at.x + 2, y: at.y + 4 }, 3, 1), TerrainType.Mountain, 1).ok).toBe(true);
    expect(lengths(edgesNear(w.state, { ...at, w: 12, h: 10 }))).toEqual(['bottom 3', 'bottom 3', 'left 3', 'right 2', 'top 6']);
  });
});

describe('the limit of the ground that takes terrain', () => {
  spec('EDIT-108', 'runs between a cell that takes a block and one that refuses it, and nowhere else', () => {
    const w = world(), sides = limitSides(w.state);
    const row = Math.floor(w.state.template.height / 2);
    const west = sides.filter((s) => s.side === 'left' && s.y === row).sort((a, b) => a.x - b.x)[0]!;
    expect(w.stroke([{ x: west.x - 1, y: row }], TerrainType.Mountain, 1).ok).toBe(false);
    expect(w.stroke([{ x: west.x, y: row }], TerrainType.Mountain, 1).ok).toBe(true);
    expect(sides.filter((s) => s.side === 'top').length).toBe(sides.filter((s) => s.side === 'bottom').length);
  });
});

describe('numbered cells', () => {
  /** Every numbered cell in the box of `w` by `h` cells at `at`. */
  const numbered = (state: GridState, at: { x: number; y: number }, w: number, h: number): { x: number; y: number }[] =>
    planNumbers(state, NONE).numbers.map(({ x, y }) => ({ x, y }))
      .filter((c) => c.x >= at.x && c.x < at.x + w && c.y >= at.y && c.y < at.y + h);

  spec('EDIT-108', 'writes one number in the middle of a small patch, whatever stands on it', () => {
    const w = world();
    const at = w.openGround(8, 8);
    expect(w.stroke(rect(at, 5, 5), TerrainType.Mountain, 1).ok).toBe(true);
    expect(w.place('tree-fir', at.x + 2, at.y + 2).ok).toBe(true);
    expect(numbered(w.state, at, 8, 8)).toEqual([{ x: at.x + 2, y: at.y + 2 }]);
  });

  spec('EDIT-108', 'writes the number of a strip one cell wide in its middle', () => {
    const w = world();
    const at = w.openGround(9, 3);
    expect(w.stroke(rect({ x: at.x + 1, y: at.y + 1 }, 7, 1), TerrainType.Mountain, 1).ok).toBe(true);
    expect(numbered(w.state, at, 9, 3)).toEqual([{ x: at.x + 4, y: at.y + 1 }]);
  });

  spec('EDIT-108', 'writes the number again along a long patch, at least nine cells apart', () => {
    const w = world();
    const at = w.openGround(24, 4);
    expect(w.stroke(rect(at, 24, 3), TerrainType.Mountain, 1).ok).toBe(true);
    const xs = numbered(w.state, at, 24, 4).map((c) => c.x).sort((a, b) => a - b);
    expect(xs.length).toBeGreaterThan(1);
    expect(xs.slice(1).every((x, i) => x - xs[i]! >= 9)).toBe(true);
  });

  spec('EDIT-108', 'leaves a patch of one or two cells to its tint', () => {
    const w = world();
    const at = w.openGround(6, 6);
    expect(w.stroke(rect({ x: at.x + 2, y: at.y + 2 }, 2, 1), TerrainType.Mountain, 1).ok).toBe(true);
    expect(numbered(w.state, at, 6, 6)).toEqual([]);
  });

  spec('EDIT-108', 'numbers a ring one cell wide', () => {
    const w = world();
    const at = w.openGround(8, 8);
    const ring = rect(at, 6, 6).filter(({ x, y }) => x === at.x || y === at.y || x === at.x + 5 || y === at.y + 5);
    expect(w.stroke(ring, TerrainType.Mountain, 1).ok).toBe(true);
    expect(numbered(w.state, at, 8, 8)).toHaveLength(1);
  });

  spec('EDIT-108', 'numbers what shows where the top layer is hidden', () => {
    const w = world();
    const at = w.openGround(8, 8);
    expect(w.stroke(rect(at, 5, 5), TerrainType.Mountain, 1).ok).toBe(true);
    expect(w.stroke(rect(at, 5, 5), TerrainType.Mountain, 2).ok).toBe(true);
    const layerAt = (hidden: ReadonlySet<number>) => planNumbers(w.state, hidden).numbers.find((c) => c.x === at.x + 2 && c.y === at.y + 2)?.layer;
    expect([layerAt(NONE), layerAt(new Set([2]))]).toEqual([2, 1]);
  });

  spec('EDIT-108', 'leaves a hidden layer out', () => {
    const w = world();
    const at = w.openGround(8, 8);
    expect(w.stroke(rect(at, 5, 5), TerrainType.Mountain, 1).ok).toBe(true);
    expect(planNumbers(w.state, new Set([1])).numbers.filter((c) => c.x >= at.x && c.x < at.x + 8 && c.y >= at.y && c.y < at.y + 8)).toEqual([]);
  });

  spec('EDIT-108', 'writes no number on the lowest layer', () => {
    const w = world();
    const at = w.openGround(4, 4);
    expect(numbered(w.state, at, 4, 4)).toEqual([]);
  });

  spec('EDIT-108', 'leaves the open sea without numbers', () => {
    const w = world();
    expect(surfaceAt(planNumbers(w.state, NONE).field, 0, 0)).toBe(-1);
  });
});

describe('number marks', () => {
  const advance = Array.from({ length: 10 }, () => 0.6);

  it('lay every mark on the surface it belongs to, and far off leave the lengths out', () => {
    const w = world();
    const at = w.openGround(8, 8);
    expect(w.stroke(rect({ x: at.x + 1, y: at.y + 1 }, 5, 4), TerrainType.Mountain, 1).ok).toBe(true);
    const plan = planNumbers(w.state, NONE), surface = surfaceAt(plan.field, at.x + 2, at.y + 2);
    const inBox = (x: number, y: number): boolean => x > at.x && x < at.x + 7 && y > at.y && y < at.y + 7;
    const marksOn = (far: boolean): number => {
      const { corners, surfaces } = numberMarks(plan, [], { advance }, far);
      return surfaces.filter((s, i) => s === surface && inBox(corners[8 * i]!, corners[8 * i + 1]!)).length;
    };
    const near = numberMarks(plan, [], { advance });
    expect(near.corners).toHaveLength(near.count * 8);
    expect(near.uvs).toHaveLength(near.count * 8);
    // The layer's numeral is an outline and a fill; each of the two lengths has those, two lines and two ticks.
    expect([marksOn(true), marksOn(false)]).toEqual([2, 2 + 2 * 6]);
  });

  spec('EDIT-108', 'writes the length of a strip one cell wide beside its layer number, not under it', () => {
    const w = world();
    const at = w.openGround(5, 9);
    expect(w.stroke(rect({ x: at.x + 2, y: at.y + 2 }, 1, 5), TerrainType.Mountain, 1).ok).toBe(true);
    const { corners, count } = numberMarks(planNumbers(w.state, NONE), [], { advance: new Array<number>(10).fill(0.5) });
    // The digits stand in the strip as quads neither side of which is a line's width.
    const middles = new Set<number>();
    for (let i = 0; i < count; i++) {
      const [x0, y0, x1, , , y2] = corners.subarray(8 * i, 8 * i + 8) as unknown as number[];
      if (x0! < at.x + 1 || x1! > at.x + 4 || y0! < at.y || y2! > at.y + 9) continue;
      if (Math.min(x1! - x0!, y2! - y0!) > 0.25) middles.add(Math.round((y0! + y2!) * 2) / 4);
    }
    expect([...middles].sort((a, b) => a - b)).toEqual([at.y + 4.5, at.y + 5]);
  });
});
