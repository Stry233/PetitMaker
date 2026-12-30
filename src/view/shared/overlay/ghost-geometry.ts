/**
 * Pure ghost and flash outlines over trimmed cells: the silhouette auto-trim will leave, road tiles
 * in their cut state, and which flashed cells need their real shape; and a placement ghost's body as
 * the object both views draw. Row spans come from `core/grid/cell-spans.ts`.
 */
import type { Corners, MacroCoord, PlacedObject, Rotation } from '../../../core/model/types';
import type { PlacementGhost } from '../../../tools/pointer/runtime';
import type { RoadConnSide } from '../../../core/domain/edge-cut/road-cut-states';
import { roadShapePoints } from '../road/shape';
import { cellGrid, type GridCellRef, type GridId } from '../../../core/grid/grids';
import { boundaryEdges, boundaryEdgesFromSpans, spanMembership, type EdgeSegment, type RowSpan } from '../../../core/grid/cell-spans';
import { shapeOfSpans } from '../../../tools/trim';
import { TERRAIN_GRID } from '../../../core/game/profile';
import type { Side } from '../../../core/grid/directions';
import { SIDES, SIDE_DELTA, OPPOSITE_SIDE } from '../../../core/grid/directions';
import { cellKey } from '../../../core/grid/rect';

/**
 * The outline of a ghost whose shape auto-trim will change: the silhouette of the trimmed cells,
 * worked out per half-tile quadrant, where the trim lives. `square` keeps its whole quadrant; a
 * `tri-*` keeps its two named sides and cuts across; a `fan` keeps them and curves between. A Γ
 * patch has a single quadrant anchored at the corner it fills, so its curve hugs that corner.
 * A quadrant side is drawn when the quadrant across does not also fill it. Corners are
 * [TL, TR, BL, BR].
 */
interface TrimmedGhostCell { x: number; y: number; corners: readonly string[]; patch: boolean }

/** The id of a placement ghost's body, which no object on the map has. */
export const GHOST_ID = '__ghost__';

/** A placement ghost's body as the object it would place, under `id`. */
export function ghostObject({ catalogId, x, y, rotation, elevation, spanLength }: PlacementGhost, id: string = GHOST_ID): PlacedObject {
  return { id, catalogId, position: { x, y }, rotation: rotation as Rotation, elevation, ...(spanLength ? { spanLength } : null) };
}

/** A plain-tint ghost's wash and loss wash alpha in each view; a preview card brings its own. The
 *  views keep their own tuned values. */
export const GHOST_WASH_ALPHA = { map2d: 0.32, map3d: 0.4 } as const;

/** The strength a note ghost draws at in both views: the note as it would land, lighter. */
export const NOTE_GHOST_ALPHA = 0.55;

/** The two sides a `tri-*` keeps, straight from its name. */
const TRI_SIDES: Readonly<Record<string, readonly [Side, Side]>> = {
  'tri-NW': ['N', 'W'], 'tri-NE': ['N', 'E'], 'tri-SW': ['S', 'W'], 'tri-SE': ['S', 'E'],
};
/** A cut corner keeps the two sides `AWAY` from it; a patch keeps the two `AT` it. */
const AWAY: readonly (readonly [Side, Side])[] = [['S', 'E'], ['S', 'W'], ['N', 'E'], ['N', 'W']];
const AT: readonly (readonly [Side, Side])[] = [['N', 'W'], ['N', 'E'], ['S', 'W'], ['S', 'E']];

type QuadrantPoint = readonly [number, number];

/** The two endpoints of each quadrant side, in half-cell units within the quadrant. */
const SIDE_ENDS: Readonly<Record<Side, readonly [QuadrantPoint, QuadrantPoint]>> = {
  N: [[0, 0], [1, 0]], E: [[1, 0], [1, 1]], S: [[0, 1], [1, 1]], W: [[0, 0], [0, 1]],
};

/** Where two sides of one quadrant meet, in the same units (they always share exactly one end). */
function meetingPoint(a: Side, b: Side): QuadrantPoint {
  for (const p of SIDE_ENDS[a]) for (const q of SIDE_ENDS[b]) if (p[0] === q[0] && p[1] === q[1]) return p;
  return [0, 0];
}

/** The far end of `side` from the point the two sides share. */
function farEnd(side: Side, shared: QuadrantPoint): QuadrantPoint {
  const [p, q] = SIDE_ENDS[side];
  return p[0] === shared[0] && p[1] === shared[1] ? q : p;
}

/** Every side list a quadrant can hold; a quadrant is kept as its list's place here plus one. */
const LISTS: readonly (readonly Side[])[] = [SIDES, ...Object.values(TRI_SIDES), ...AT, ...AWAY];
const LIST_PLACE = new Map(LISTS.map((list, n) => [list, n + 1] as const));
const SIDE_BIT: Readonly<Record<Side, number>> = { N: 1, E: 2, S: 4, W: 8 };
const LIST_BITS = LISTS.map((list) => list.reduce((bits, side) => bits | SIDE_BIT[side], 0));
const WHOLE = LIST_BITS[0]!;

/** The cells and trims are whole-number cells of one map, so a grid over their bounds stays small. */
export function trimmedOutline(
  cells: readonly { x: number; y: number }[],
  trims: readonly TrimmedGhostCell[],
  /** Membership test for the whole shape. A span-form ghost only materialises its rim, so the
   *  quadrants facing its interior have to be recognised as filled some other way. */
  inShape: (x: number, y: number) => boolean = () => false,
): EdgeSegment[] {
  const H = 0.5;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const list of [cells, trims]) {
    for (const c of list) {
      if (c.x < x0) x0 = c.x;
      if (c.x > x1) x1 = c.x;
      if (c.y < y0) y0 = c.y;
      if (c.y > y1) y1 = c.y;
    }
  }
  if (x1 < x0) return [];
  const w = x1 - x0 + 1, h = y1 - y0 + 1, gw = 2 * w, gh = 2 * h;
  // Per cell of the bounds: the trim that shapes it (the last listed for it), and whether it is listed or trimmed.
  const trimAt = new Int32Array(w * h).fill(-1);
  trims.forEach((t, n) => { trimAt[(t.y - y0) * w + (t.x - x0)] = n; });
  const known = new Uint8Array(w * h);
  // Quadrant grid: (2x + col, 2y + row), the half-cell lattice both the cells and the cuts sit on. Per
  // quadrant, 0 where none is, else its side list (`LIST_PLACE`); `order` holds each quadrant that is
  // there in the order its cell was first listed.
  const lists = new Uint8Array(gw * gh);
  const order: number[] = [];
  const quadrantsOf = (c: { x: number; y: number }): void => {
    const cx = c.x - x0, cy = c.y - y0;
    if (known[cy * w + cx]) return;
    known[cy * w + cx] = 1;
    const n = trimAt[cy * w + cx]!;
    const t = n < 0 ? null : trims[n]!;
    for (let i = 0; i < 4; i++) {
      let list = 1;
      if (t) {
        const state = t.corners[i];
        if (!state || state === 'empty') continue;
        // A tri, else a 'fan'.
        if (state !== 'square') list = LIST_PLACE.get(TRI_SIDES[state] ?? (t.patch ? AT[i]! : AWAY[i]!))!;
      }
      const q = (2 * cy + (i < 2 ? 0 : 1)) * gw + 2 * cx + (i % 2);
      lists[q] = list;
      order.push(q);
    }
  };
  for (const c of cells) quadrantsOf(c);
  for (const t of trims) quadrantsOf(t);
  const out: EdgeSegment[] = [];
  for (const q of order) {
    const gx = q % gw, gy = (q - gx) / gw;
    const qx = gx + 2 * x0, qy = gy + 2 * y0;
    const sides = LISTS[lists[q]! - 1]!;
    const ox = qx * H, oy = qy * H;                  // the quadrant's top-left, in cell units
    const pt = (p: QuadrantPoint) => ({ x: ox + p[0] * H, y: oy + p[1] * H });
    for (const side of sides) {
      const [dx, dy] = SIDE_DELTA[side];
      const nx = gx + dx, ny = gy + dy;
      // The sides the quadrant across fills: its own where it is there, every side where its cell is
      // neither listed nor trimmed and lies in the shape.
      let across = 0;
      if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) {
        if (inShape(Math.floor((qx + dx) / 2), Math.floor((qy + dy) / 2))) across = WHOLE;
      } else if (lists[ny * gw + nx]) {
        across = LIST_BITS[lists[ny * gw + nx]! - 1]!;
      } else if (!known[(ny >> 1) * w + (nx >> 1)] && inShape((nx >> 1) + x0, (ny >> 1) + y0)) {
        across = WHOLE;
      }
      if (across & SIDE_BIT[OPPOSITE_SIDE[side]]) continue;   // interior: both quadrants fill it
      const [e0, e1] = SIDE_ENDS[side];
      out.push({ ax: ox + e0[0] * H, ay: oy + e0[1] * H, bx: ox + e1[0] * H, by: oy + e1[1] * H });
    }
    if (sides.length !== 2) continue;                // a whole quadrant: no cut to draw
    const shared = meetingPoint(sides[0]!, sides[1]!);
    const a = pt(farEnd(sides[0]!, shared)), b = pt(farEnd(sides[1]!, shared));
    const n = trimAt[(gy >> 1) * w + (gx >> 1)]!;
    const t = n < 0 ? undefined : trims[n];
    const state = t?.corners[(qy % 2) * 2 + (qx % 2)];
    if (state !== 'fan') { out.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y }); continue; }
    // The curve is the quarter circle about the point the two kept sides meet, or for a patch the point
    // opposite it (`quadrant-poly.ts:fanPoly`).
    const m = pt(shared);
    const c = t!.patch ? { x: a.x + b.x - m.x, y: a.y + b.y - m.y } : m;
    let sweep = Math.atan2(b.y - c.y, b.x - c.x) - Math.atan2(a.y - c.y, a.x - c.x);
    if (sweep > Math.PI) sweep -= 2 * Math.PI;
    if (sweep < -Math.PI) sweep += 2 * Math.PI;
    const a0 = Math.atan2(a.y - c.y, a.x - c.x);
    const steps = 6;
    let prev = a;
    for (let s = 1; s <= steps; s++) {
      const ang = a0 + (sweep * s) / steps;
      const p = { x: c.x + Math.cos(ang) * H, y: c.y + Math.sin(ang) * H };
      out.push({ ax: prev.x, ay: prev.y, bx: p.x, by: p.y });
      prev = p;
    }
  }
  return out;
}

/** One road tile of a ghost whose shape auto-trim will cut, in the frame it is drawn in: canonical
 *  corners plus the side it connects on (see `view/shared/road/shape`). */
interface RoadTrimmedGhostCell { x: number; y: number; corners: Corners; road: RoadConnSide }

const ON_EDGE = 1e-9;

/**
 * The outline of a road ghost some of whose tiles auto-trim will cut. A cut road's silhouette is
 * the polygon `drawRoadShape` fills, so this walks polygons. A cut road always keeps its connected
 * edges whole (`validateCut` refuses otherwise), so a polygon edge on a full cell side with a paved
 * neighbour across it is interior and everything else is outline; a trimmed neighbour counts as
 * inside.
 */
function roadTrimmedOutline(
  cells: readonly { x: number; y: number }[],
  trims: readonly RoadTrimmedGhostCell[],
  inShape: (x: number, y: number) => boolean = () => false,
): EdgeSegment[] {
  const trimAt = new Map(trims.map((t) => [cellKey(t.x, t.y), t] as const));
  const listed = new Set(cells.map((c) => cellKey(c.x, c.y)));
  const filled = (x: number, y: number): boolean =>
    trimAt.has(cellKey(x, y)) || listed.has(cellKey(x, y)) || inShape(x, y);
  const out: EdgeSegment[] = [];
  /** The four cell sides as [neighbour step, segment]. */
  const sides = (x: number, y: number): [number, number, EdgeSegment][] => [
    [0, -1, { ax: x, ay: y, bx: x + 1, by: y }],
    [0, 1, { ax: x, ay: y + 1, bx: x + 1, by: y + 1 }],
    [-1, 0, { ax: x, ay: y, bx: x, by: y + 1 }],
    [1, 0, { ax: x + 1, ay: y, bx: x + 1, by: y + 1 }],
  ];

  const squareCell = (x: number, y: number): void => {
    for (const [dx, dy, seg] of sides(x, y)) if (!filled(x + dx, y + dy)) out.push(seg);
  };
  for (const c of cells) if (!trimAt.has(cellKey(c.x, c.y))) squareCell(c.x, c.y);

  for (const t of trims) {
    const pts = roadShapePoints(t.corners, t.road, { x: t.x, y: t.y, w: 1, h: 1 });
    if (!pts) { squareCell(t.x, t.y); continue; }
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i]!, [bx, by] = pts[(i + 1) % pts.length]!;
      // A kept edge is a whole cell side, so this test is exact for every state that has one.
      const at = (v: number, edge: number) => Math.abs(v - edge) < ON_EDGE;
      let dx = 0, dy = 0;
      if (at(ax, bx)) { if (at(ax, t.x)) dx = -1; else if (at(ax, t.x + 1)) dx = 1; }
      if (at(ay, by)) { if (at(ay, t.y)) dy = -1; else if (at(ay, t.y + 1)) dy = 1; }
      if ((dx !== 0 || dy !== 0) && filled(t.x + dx, t.y + dy)) continue;
      out.push({ ax, ay, bx, by });
    }
  }
  return out;
}


/**
 * A Γ patch drawn as the shape it adds, and nothing else.
 *
 * A patch is a fillet at its own tier sitting on the block below: the terrain layer draws it in two
 * passes, the square quadrants in the lower tier's colour and only the cut one at the cell's own.
 * So a preview that draws all four quadrants hangs a square box off every step of the shape, which
 * the map does not have.
 */
function filletOnly(corners: readonly string[], patch: boolean): readonly string[] {
  return patch ? corners.map((c) => (c === 'square' ? 'empty' : c)) : corners;
}

/** A trimmed cell as a ghost receives it: its corners, whether it is a Γ patch, and a road tile's
 *  connection sides. */
interface GhostTrim { corners: readonly string[]; patch: boolean; road?: unknown }

/**
 * What a ghost on `grid` draws, the one plan both views follow: the cells on its own grid (which
 * carry the trim and the card), the cells naming another grid (drawn beside it as plain
 * footprints), and each trimmed cell in the shape the stroke adds.
 *
 * Only a terrain cell is reduced through `filletOnly`. A road tile's corners are canonical-state
 * tokens, not quadrants, and turning its `square` markers into `empty` would leave a state the road
 * painter does not recognise, so a road trim keeps its corners as they are.
 */
export function ghostPlan<C extends MacroCoord | GridCellRef, T extends GhostTrim>(
  cells: readonly C[], grid: GridId, trims: readonly T[] = [],
): { own: C[]; across: C[]; trim: T[] } {
  const own: C[] = [];
  const across: C[] = [];
  for (const c of cells) (cellGrid(c, grid) === grid ? own : across).push(c);
  const trim = trims.map((t): T => (t.road ? t : { ...t, corners: filletOnly(t.corners, t.patch) as T['corners'] }));
  return { own, across, trim };
}

/**
 * A ghost footprint's outer boundary, in its grid's cells: the trimmed silhouette when there is one,
 * since a cut corner and the Γ patch filling a notch are part of the shape the click leaves, through
 * the road polygons for a road (a ghost lays one surface, so its trim is all road or all terrain).
 * A span ghost materialises only its rim, so the outline gets a membership test for its inside.
 */
export function ghostOutline(
  shape: { spans: readonly RowSpan[] } | { cells: readonly { x: number; y: number }[] },
  trim: readonly (TrimmedGhostCell & { road?: RoadConnSide })[],
): EdgeSegment[] {
  const spans = 'spans' in shape ? shape.spans : null;
  if (trim.length === 0) return spans ? boundaryEdgesFromSpans(spans) : boundaryEdges('cells' in shape ? shape.cells : []);
  const rim = spans ? shapeOfSpans(spans).rim : 'cells' in shape ? shape.cells : [];
  const inShape = spans ? spanMembership(spans) : undefined;
  const roadTrim = trim.filter((t): t is typeof t & RoadTrimmedGhostCell => !!t.road);
  return roadTrim.length > 0 ? roadTrimmedOutline(rim, roadTrim, inShape) : trimmedOutline(rim, trim, inShape);
}

/** What a flashed cell should be drawn as. */
interface FlashShape { x: number; y: number; corners: CornerList; patchOnly: boolean; grid: GridId }
type CornerList = readonly string[];

/**
 * Split the cells of a flash into the ones whose real shape has to be drawn and the ones a plain
 * rect covers.
 *
 * The flash lands right after the trim pass, so the map already holds the shape it is announcing —
 * flat squares would advertise a result the stroke did not leave. Only a terrain cell asks: an
 * object footprint lies on the placement grid and has no corners of its own.
 */
export function splitFlashShapes(
  cells: readonly GridCellRef[],
  shapeAt: (x: number, y: number) => { corners?: CornerList; patchOnly?: boolean } | null,
): { shaped: FlashShape[]; plain: GridCellRef[] } {
  const shaped: FlashShape[] = [];
  const plain: GridCellRef[] = [];
  for (const c of cells) {
    const shape = c.grid === TERRAIN_GRID ? shapeAt(c.x, c.y) : null;
    const cut = shape?.corners?.some((k) => k !== 'square') || shape?.patchOnly;
    if (shape?.corners && cut) {
      shaped.push({
        x: c.x, y: c.y, grid: c.grid, patchOnly: !!shape.patchOnly,
        corners: filletOnly(shape.corners, !!shape.patchOnly),
      });
    } else {
      plain.push(c);
    }
  }
  return { shaped, plain };
}

/** Which sides of an outline edge lie in the cells `inside` holds, read a quarter cell off its
 *  midpoint along its unit normal (`nx`, `ny`, the edge's direction turned a quarter): a cut corner's
 *  diagonal lies within one cell, so both sides read it. */
export function edgeInsideSide(e: EdgeSegment, inside: (x: number, y: number) => boolean): { nx: number; ny: number; ahead: boolean; behind: boolean } {
  const len = Math.hypot(e.bx - e.ax, e.by - e.ay) || 1;
  const nx = -(e.by - e.ay) / len, ny = (e.bx - e.ax) / len;
  const mx = (e.ax + e.bx) / 2, my = (e.ay + e.by) / 2;
  return {
    nx, ny,
    ahead: inside(Math.floor(mx + nx * 0.25), Math.floor(my + ny * 0.25)),
    behind: inside(Math.floor(mx - nx * 0.25), Math.floor(my - ny * 0.25)),
  };
}
