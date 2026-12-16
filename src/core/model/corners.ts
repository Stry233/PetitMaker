/**
 * The corner index convention and corner adjacency. A cell's `Corners` tuple is ordered
 * [0, 1, 2, 3] = top-left, top-right, bottom-left, bottom-right, so index = row * 2 + column.
 * `CORNERS` is the one table of what meets each corner; the silhouette kernel, the cut validator,
 * the lock rule, patch quadrants and the renderers' cut backing read it.
 *
 * Two label systems name the same four positions: screen quadrants (`CornerPos`, the renderers'
 * vocabulary) and compass points (`CornerCompass`, the `CornerTrim` 'tri-XX' suffixes and the agent
 * trim_corner API). NW=TL, NE=TR, SW=BL, SE=BR.
 */
import type { CornerTrim, Corners } from './types';
import { SIDE_DELTA, type Side } from '../grid/directions';
import { normQuarters, type Orientation } from '../base/coords';

export type CornerPos = 'TL' | 'TR' | 'BL' | 'BR';
type CornerCompass = 'NW' | 'NE' | 'SW' | 'SE';
type Offset = readonly [number, number];

interface CornerAdjacency {
  readonly pos: CornerPos;
  readonly compass: CornerCompass;
  /** The two cell sides the corner lies on, the north or south side first. */
  readonly sides: readonly [Side, Side];
  /** The two edge-sharing neighbours, the west or east one first. */
  readonly edges: readonly [Offset, Offset];
  /** The neighbour that touches the cell only at this corner. */
  readonly diagonal: Offset;
}

function corner(pos: CornerPos, compass: CornerCompass, v: 'N' | 'S', h: 'W' | 'E'): CornerAdjacency {
  const [vx, vy] = SIDE_DELTA[v], [hx, hy] = SIDE_DELTA[h];
  return { pos, compass, sides: [v, h], edges: [SIDE_DELTA[h], SIDE_DELTA[v]], diagonal: [hx + vx, hy + vy] };
}

/** Corner index → its labels, the sides it lies on and the three cells that meet there. */
export const CORNERS: readonly CornerAdjacency[] = [
  corner('TL', 'NW', 'N', 'W'),
  corner('TR', 'NE', 'N', 'E'),
  corner('BL', 'SW', 'S', 'W'),
  corner('BR', 'SE', 'S', 'E'),
];

/** index → screen-quadrant label. */
export const CORNER_POS: readonly CornerPos[] = CORNERS.map((c) => c.pos);
/** index → compass label (the `CornerTrim` 'tri-XX' suffix and the agent's corner vocabulary). */
export const CORNER_COMPASS: readonly CornerCompass[] = CORNERS.map((c) => c.compass);

/** The two corner indices on `side`, in index order (left to right along N and S, top to bottom along W and E). */
export function cornersOnSide(side: Side): readonly [number, number] {
  const on = CORNERS.flatMap((c, i) => (c.sides.includes(side) ? [i] : []));
  return [on[0]!, on[1]!];
}

/** The triangle trim that keeps corner `i`'s own quadrant toward its corner point ('tri-NW' at TL). */
export function cornerTri(i: number): CornerTrim {
  return `tri-${CORNERS[i]!.compass}`;
}

/** A cell with no corner cut. Spread it where a mutable `Corners` is stored. */
export const SQUARE_CORNERS: Readonly<Corners> = ['square', 'square', 'square', 'square'];
/** Every corner cut away: as a command's `afterCorners`, it removes the terrain or road. */
export const EMPTY_CORNERS: Readonly<Corners> = ['empty', 'empty', 'empty', 'empty'];

/** True when no corner is cut; an absent tuple is square. */
export function isSquareCorners(c: readonly CornerTrim[] | null | undefined): boolean {
  return !c || c.every(t => t === 'square');
}

/** True when every corner is cut away. */
export function isEmptyCorners(c: readonly CornerTrim[]): boolean {
  return c.every(t => t === 'empty');
}

/** A fresh, mutable copy of a corner tuple. */
export function copyCorners(corners: Readonly<Corners>): Corners {
  return [corners[0], corners[1], corners[2], corners[3]];
}

/** A new corner tuple with `fn` applied to each corner in index order. */
export function mapCorners(corners: Readonly<Corners>, fn: (trim: CornerTrim, index: number) => CornerTrim): Corners {
  return [fn(corners[0], 0), fn(corners[1], 1), fn(corners[2], 2), fn(corners[3], 3)];
}

/** True when both tuples hold the same trim at every index. */
export function sameCorners(a: Readonly<Corners>, b: Readonly<Corners>): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

/** The corner a quarter turn carries each corner to: clockwise (`1`, screen y down) TL to TR to BR
 *  to BL, counter-clockwise (`-1`) the reverse. */
const TURNED: Readonly<Record<1 | -1, readonly number[]>> = { 1: [1, 3, 0, 2], [-1]: [2, 0, 3, 1] };

/** The index of the corner a quarter turn (`turn` as in `TURNED`) carries corner `i` to. */
export function turnedCorner(i: number, turn: 1 | -1): number {
  return TURNED[turn][i]!;
}

/** `corners` after the cell turns a quarter (`turn` as in `TURNED`): each trim moves to the corner
 *  the turn carries its own to, and a triangle keeps the quadrant it named, turned with it. */
export function turnCorners(corners: Readonly<Corners>, turn: 1 | -1): Corners {
  const to = TURNED[turn];
  const trim = (t: CornerTrim): CornerTrim => {
    const i = CORNER_COMPASS.findIndex((c) => t === `tri-${c}`);
    return i < 0 ? t : cornerTri(to[i]!);
  };
  const out = copyCorners(SQUARE_CORNERS);
  corners.forEach((t, i) => { out[to[i]!] = trim(t); });
  return out;
}

/** The corner a left-to-right mirror carries each corner to: TL and TR trade, as BL and BR do. */
const MIRRORED = [1, 0, 3, 2] as const;

/** `corners` after the cell is mirrored left to right: each trim moves to the mirrored corner, and a
 *  triangle keeps the quadrant it named, mirrored with it. */
export function mirrorCorners(corners: Readonly<Corners>): Corners {
  const trim = (t: CornerTrim): CornerTrim => {
    const i = CORNER_COMPASS.findIndex((c) => t === `tri-${c}`);
    return i < 0 ? t : cornerTri(MIRRORED[i]!);
  };
  const out = copyCorners(SQUARE_CORNERS);
  corners.forEach((t, i) => { out[MIRRORED[i]!] = trim(t); });
  return out;
}

/** `corners` after the cell takes orientation `o`: mirrored first, then turned. */
export function orientCorners(corners: Readonly<Corners>, o: Orientation): Corners {
  let out = o.mirror ? mirrorCorners(corners) : copyCorners(corners);
  for (let q = normQuarters(o.quarters); q > 0; q--) out = turnCorners(out, 1);
  return out;
}
