/*
 * The drawn outline of a trimmed road tile, as plain points.
 *
 * A road's stored corners are symbolic canonical-state tokens (see road-cut-states), not
 * quadrant-faithful geometry: the same tokens that make a `tri-SE` at TL mean a `\` diagonal
 * across the whole cell. So the only way to know what a cut road covers is to build the polygon
 * the renderers fill, which is what this does — once, for all of them: the 2D road painter, the
 * 3D road-trim mesher, and the ghost previews in both views.
 *
 * Two spaces. `roadCanonicalPoly` answers in the canonical (left-connected) frame, where a cell is
 * [0,2]² and every state is written the one way; `roadTxPt` maps that frame onto the grid for a
 * road's actual connection side. Splitting them is what lets the arcs be sampled once, in the
 * frame the states are authored in: every connection side is a similarity of it, so a uniformly
 * sampled canonical arc transforms to a uniformly sampled one wherever the road points.
 */
import type { Corners, CornerTrim } from '../../../core/model/types';
import {
  type RoadCellShape, type RoadConnSide,
} from '../../../core/domain/edge-cut/road-cut-states';
import type { Rect } from '../../../core/grid/rect';

export type RoadPt = [number, number];

/** Where `roadTxPt` puts the canonical frame: cell corner (x,y) and half-extents (hw,hh), for a
 *  road connected on `side`. */
interface RoadFrame { side: RoadConnSide; x: number; y: number; hw: number; hh: number }

/** The frame of a road connected on `side` occupying `box`. */
function roadFrame(side: RoadConnSide, box: Rect): RoadFrame {
  return { side, x: box.x, y: box.y, hw: box.w / 2, hh: box.h / 2 };
}

/** The feather at a road surface's outer boundary, as a fraction of a cell: the surface fades
 *  from nothing at its outline to full over this width, inside its own region — against grass,
 *  terrain, the map edge or another material alike. It is a property of the surface's outline,
 *  not of what lies beyond it: where two materials meet, each fades at its own edge and the
 *  ground glowing through the two fades is the seam — nothing draws a line. */
export const ROAD_FEATHER = 0.25;

/** One primitive of a road outline in exact form: a straight segment, or a circular arc from `a`
 *  to `b` about centre `c` whose radius grows (`dr = 1`) or shrinks (`dr = -1`) as the outline
 *  insets toward the surface's interior. The region feather offsets these analytically — a line
 *  to a parallel line, an arc to a concentric arc — so nothing downstream is ever derived from a
 *  sampled chord, which is what keeps straight edges exactly straight and junctions exactly
 *  trimmed at every inset. */
export type RoadEl =
  | { kind: 'line'; a: RoadPt; b: RoadPt }
  | { kind: 'arc'; c: RoadPt; a: RoadPt; b: RoadPt; dr: 1 | -1 };

/** The exact elements of a canonical kept shape (`dr = -1`: a kept arc shrinks as it insets);
 *  the full square for anything without a trimmed shape. */
function keptElements(state: number | null): RoadEl[] {
  const L = (ax: number, ay: number, bx: number, by: number): RoadEl => ({ kind: 'line', a: [ax, ay], b: [bx, by] });
  const A = (c: RoadPt, a: RoadPt, b: RoadPt): RoadEl => ({ kind: 'arc', c, a, b, dr: -1 });
  switch (state) {
    case 1: return [L(0, 0, 2, 0), A([0, 0], [2, 0], [0, 2]), L(0, 2, 0, 0)];
    case 2: return [L(0, 2, 2, 2), A([0, 2], [2, 2], [0, 0]), L(0, 0, 0, 2)];
    case 3: return [L(0, 0, 0, 2), L(0, 2, 2, 2), L(2, 2, 0, 0)];
    case 4: return [L(0, 0, 2, 0), L(2, 0, 0, 2), L(0, 2, 0, 0)];
    case 5: return [L(0, 0, 1, 1), L(1, 1, 0, 2), L(0, 2, 0, 0)];
    default: return [L(0, 0, 2, 0), L(2, 0, 2, 2), L(2, 2, 0, 2), L(0, 2, 0, 0)];
  }
}

function txEl(el: RoadEl, frame: RoadFrame): RoadEl {
  const tx = ([u, v]: RoadPt): RoadPt => roadTxPt(u, v, frame);
  return el.kind === 'line'
    ? { kind: 'line', a: tx(el.a), b: tx(el.b) }
    : { kind: 'arc', c: tx(el.c), a: tx(el.a), b: tx(el.b), dr: el.dr };
}

/** The drawn outline of a road tile holding `shape` (`roadCellShape`) as exact elements, the `t = 0` shape. */
export function roadBodyElements(shape: RoadCellShape, box: Rect): RoadEl[] {
  const frame = roadFrame(shape.conn, box);
  return keptElements(shape.state).map((el) => txEl(el, frame));
}

/** Fan subdivisions. The curve is a quarter circle; both renderers draw it with 16 steps. */
export const ROAD_ARC_STEPS = 16;

/**
 * The filled polygon of a canonical road state, in (u,v) ∈ [0,2]² — 'square' marks a kept corner.
 * null for a full square or a corner set matching no canonical state; both draw as the whole cell.
 */
function roadCanonicalPoly(corners: Corners | undefined): RoadPt[] | null {
  if (!corners) return null;
  const sq = (s: CornerTrim): boolean => s === 'square';
  const [tl, tr, bl, br] = corners;
  const arc = (cx: number, cy: number, a0: number, a1: number): RoadPt[] => {
    const p: RoadPt[] = [];
    for (let i = 0; i <= ROAD_ARC_STEPS; i++) {
      const a = a0 + (a1 - a0) * (i / ROAD_ARC_STEPS);
      p.push([cx + 2 * Math.cos(a), cy + 2 * Math.sin(a)]);
    }
    return p;
  };
  if (sq(tl) && sq(tr) && sq(bl) && !sq(br)) return [[0, 0], ...arc(0, 0, 0, Math.PI / 2)];   // BR fan
  if (sq(tl) && !sq(tr) && sq(bl) && sq(br)) return [[0, 2], ...arc(0, 2, 0, -Math.PI / 2)];  // TR fan
  if (!sq(tl) && !sq(tr) && sq(bl) && sq(br)) return [[0, 0], [0, 2], [2, 2]];                 // diagonal \
  if (sq(tl) && sq(tr) && !sq(bl) && !sq(br)) return [[0, 0], [2, 0], [0, 2]];                 // diagonal /
  if (sq(tl) && !sq(tr) && sq(bl) && !sq(br)) return [[0, 0], [1, 1], [0, 2]];                 // wedge
  return null;
}

/** A canonical point (u,v) placed on the grid through `frame`. */
function roadTxPt(u: number, v: number, frame: RoadFrame): RoadPt {
  const { x, y, hw, hh } = frame;
  switch (frame.side) {
    case 'W': return [x + u * hw, y + v * hh];
    case 'E': return [x + (2 - u) * hw, y + v * hh];
    case 'N': return [x + v * hw, y + u * hh];
    case 'S': return [x + (2 - v) * hw, y + (2 - u) * hh];
  }
}

/** The drawn polygon of a trimmed road tile occupying (x,y)–(x+w,y+h). null = draw the whole cell. */
export function roadShapePoints(corners: Corners | undefined, side: RoadConnSide, box: Rect): RoadPt[] | null {
  const poly = roadCanonicalPoly(corners);
  if (!poly) return null;
  const frame = roadFrame(side, box);
  return poly.map(([u, v]) => roadTxPt(u, v, frame));
}
