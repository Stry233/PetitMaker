/*
 * Where a maze end dropped on the map stands. The maze's edge is where its laid cells meet ground it
 * did not lay, not the ring of its bounding rectangle: an island's coast curves inside that rectangle.
 */
import { describe, expect, it } from 'vitest';
import { resolveEnd, type MazeField } from '../../../../tools/generation/maze/maze-endpoints';
import type { MacroCoord } from '../../../../core/model/types';

const near4 = (c: MacroCoord): MacroCoord[] => [
  { x: c.x + 1, y: c.y }, { x: c.x - 1, y: c.y }, { x: c.x, y: c.y + 1 }, { x: c.x, y: c.y - 1 },
];

/**
 * 15 by 11 with a bay cut into its bottom (rows 9 and 10, columns 2 to 9, not laid), like a coast
 * curving inside the maze's rectangle. Corridors run along the odd rows, joined by columns 1 and 13.
 */
function bayField(): MazeField {
  const inRect = (x: number, y: number): boolean => x >= 0 && x < 15 && y >= 0 && y < 11;
  const laid = (x: number, y: number): boolean => inRect(x, y) && !(y >= 9 && x >= 2 && x <= 9);
  return {
    origin: { x: 0, y: 0 },
    dims: { mazeW: 15, mazeH: 11 },
    laid,
    walkable: (x, y) => laid(x, y) && x >= 1 && x <= 13 && y >= 1 && y <= 9 && (y % 2 === 1 || x === 1 || x === 13),
  };
}

/** 13 by 10 with corridors two wide (rows 1-2, 4-5, 7-8), joined by columns 1 and 2. */
function wideField(): MazeField {
  const laid = (x: number, y: number): boolean => x >= 0 && x < 13 && y >= 0 && y < 10;
  return {
    origin: { x: 0, y: 0 },
    dims: { mazeW: 13, mazeH: 10 },
    laid,
    walkable: (x, y) => x >= 1 && x <= 11 && y >= 1 && y <= 8 && (y % 3 !== 0 || x <= 2),
  };
}

describe('a maze end dropped on the map', () => {
  it("takes a hole on the maze's real edge where it curves inside its rectangle", () => {
    const field = bayField();
    const end = resolveEnd(field, { x: 5, y: 9 });
    expect(end).not.toBeNull();
    expect(near4(end!.cell).some((c) => !field.laid(c.x, c.y)), 'it stands on the edge').toBe(true);
  });

  it('snaps a drop far out at sea onto the nearest door', () => {
    expect(resolveEnd(bayField(), { x: 40, y: 5 })).toEqual({ cell: { x: 14, y: 5 }, kind: 'hole' });
  });

  it('snaps a drop on an inner wall to the nearest corridor', () => {
    const field = bayField();
    const end = resolveEnd(field, { x: 4, y: 4 })!;
    expect(end.kind).toBe('target');
    expect(field.walkable(end.cell.x, end.cell.y)).toBe(true);
    expect(Math.abs(end.cell.x - 4) + Math.abs(end.cell.y - 4)).toBe(1);
  });

  it('keeps a cell that already is a door or a corridor', () => {
    const field = bayField();
    for (let y = -2; y < 13; y++) {
      for (let x = -2; x < 17; x++) {
        const end = resolveEnd(field, { x, y });
        if (!end) continue;
        expect(resolveEnd(field, end.cell), `${x},${y}`).toEqual(end);
      }
    }
  });

  it('cuts one cell at any corridor width', () => {
    const field = wideField();
    const end = resolveEnd(field, { x: 20, y: 4 })!;
    expect(end).toEqual({ cell: { x: 12, y: 4 }, kind: 'hole' });
  });

  it('answers null where the maze has no door', () => {
    const field: MazeField = { ...bayField(), walkable: () => false };
    expect(resolveEnd(field, { x: 5, y: 5 })).toBeNull();
    expect(resolveEnd(field, { x: 40, y: 5 })).toBeNull();
  });
});
