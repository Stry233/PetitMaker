/**
 * A block's free cells cut into place lots of the sides a place takes, each shrunk to the ground it
 * has.
 */
import { DIRECTIONS } from '../../../../core/grid/directions';
import { flatIndex } from '../../../../core/grid/rect';
import type { Rng } from '../../../../core/base/rng';
import type { Rect } from '../../../../core/grid/rect';
import type { District } from '../streets/model';
import type { Direction } from '../types';
import { edgeCells } from './lots';

/**
 * The composed place's own scale, in cells, set from the run it leaves rather than from the lot.
 * The sculptor raises a place's interior one tier (`terrain/places-ground.ts:terracePlaces`, inset
 * by one), so the planted run is two cells smaller on each axis and cut further by kits, lots and
 * water. Drawn at a smaller lot size the runs come out too small to hold a bed; this band lands them
 * near a terraced planet's run size, and a larger top end would make runs larger than its places.
 */
const PLACE_SIDE = { min: 11, max: 15 } as const;
/** The composed place a set-piece stop on the movement line is drawn at. A planet's places run from
 *  20 cells to almost a thousand, and the big end of that spread is what a walk stops at;
 *  a map cut at one scale everywhere reads as a lattice however well each cell of it is composed.
 *  It is carried a fixed margin above `PLACE_SIDE`, so the scale contrast between a stop and the
 *  ordinary ground around it survives either scale moving. */
export const SET_PIECE_SIDE = { min: 17, max: 22 } as const;

/** The smallest rectangle still worth composing on. Under this a place is a verge. */
const PLACE_MIN = { side: 4, cells: 24 } as const;
/** Cells left between two places inside one district, so a block reads as a row of composed places
 *  rather than one carpet. Nothing is drawn in the gap: the kits' own borders edge each place. */
const PLACE_GAP = 1;

/**
 * Cuts a district into composed places: a lattice of `PLACE_SIDE` boxes, each one shrunk to the
 * largest rectangle actually inside the block.
 *
 * A place is a rectangle because a composition needs an axis to be mirrored about and a border to
 * be edged along, and because a planet's places are rectangles cut by streets and terrace steps. What the lattice cannot square off — a coastline eating a corner, the ground an anchor lot
 * took — is left between the places, which is where the district's own ground shows through.
 */
export function cutPlaces(
  cells: ReadonlySet<number>, district: District,
  { taken, rng, W, setPiece = false }: { taken: Set<number>; rng: Rng; W: number; setPiece?: boolean },
): Rect[] {
  // A set piece is drawn at district scale. The walk alternates its stops between a big composed
  // place and a quieter block of ordinary ones, which is a scale contrast a uniform lattice of places
  // cannot carry.
  const side = setPiece
    ? SET_PIECE_SIDE.min + rng.int(SET_PIECE_SIDE.max - SET_PIECE_SIDE.min + 1)
    : PLACE_SIDE.min + rng.int(PLACE_SIDE.max - PLACE_SIDE.min + 1);
  const pitch = side + PLACE_GAP;
  const out: Rect[] = [];
  const { rect } = district;
  for (let y = rect.y; y < rect.y + rect.h; y += pitch) {
    for (let x = rect.x; x < rect.x + rect.w; x += pitch) {
      const box = {
        x, y,
        w: Math.min(side, rect.x + rect.w - x),
        h: Math.min(side, rect.y + rect.h - y),
      };
      const place = shrinkToFit(box, cells, taken, W);
      if (!place) continue;
      out.push(place);
      for (const i of rectCells(place, W)) taken.add(i);
    }
  }
  // Ordered by how a walker meets them, so the ids a plan hands out are stable.
  out.sort((a, b) => (a.y - b.y) || (a.x - b.x));
  return out;
}

/** The largest rectangle inside `box` whose every cell belongs to the block and is unclaimed, found
 *  by trimming whichever side carries the most missing cells until none is left. */
export function shrinkToFit(
  box: Rect, cells: ReadonlySet<number>, taken: ReadonlySet<number>, W: number,
): Rect | null {
  const rect = { ...box };
  const missingOn = (side: Direction): number => {
    let n = 0;
    for (const c of edgeCells(rect, side)) {
      const i = flatIndex(c.x, c.y, W);
      if (!cells.has(i) || taken.has(i)) n++;
    }
    return n;
  };
  for (let guard = 0; guard < box.w + box.h; guard++) {
    if (rect.w < PLACE_MIN.side || rect.h < PLACE_MIN.side) return null;
    const sides = DIRECTIONS.map((side) => ({ side, miss: missingOn(side) }));
    const worst = sides.reduce((a, b) => (b.miss > a.miss ? b : a));
    if (worst.miss === 0) break;
    if (worst.side === 'north') { rect.y++; rect.h--; }
    else if (worst.side === 'south') { rect.h--; }
    else if (worst.side === 'west') { rect.x++; rect.w--; }
    else { rect.w--; }
  }
  if (rect.w < PLACE_MIN.side || rect.h < PLACE_MIN.side) return null;
  return rect.w * rect.h >= PLACE_MIN.cells ? rect : null;
}

export function* rectCells(rect: Rect, W: number): Generator<number> {
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) yield flatIndex(x, y, W);
  }
}
