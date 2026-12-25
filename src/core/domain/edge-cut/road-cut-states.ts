/**
 * The shapes a road tile may hold, by the tiles of its own surface on its four sides, as in the game:
 * one statement that the corner tool, Auto Trim, the cut rule, the cut repair and every drawing read.
 *
 * - A tile standing alone is whole.
 * - A tile at the end of a run (joined on one side) is whole or has one far corner cut round.
 * - A corner tile (joined on two adjacent sides) is whole or has its outer corner cut, round or straight.
 * - A tile joined on opposite sides, on three or on four is whole.
 * - A tile of a surface that draws every tile whole (`RoadLookup.uncut`) is whole.
 */
import type { Corners, PlacedObject } from '../../model/types';
import type { RoadLookup } from './road-lookup';
import { CORNERS, SQUARE_CORNERS, copyCorners, cornersOnSide, isSquareCorners, orientCorners, sameCorners } from '../../model/corners';
import { OPPOSITE_SIDE, SIDES, SIDE_DELTA, type Side } from '../../grid/directions';
import type { Orientation } from '../../base/coords';

/** How a road state cuts its corner: a quarter circle or a straight diagonal. */
export type RoadCutKind = 'round' | 'direct';

/** The side a road tile's frame is joined on. A tile stores its cut as a marker in the frame of a
 *  tile joined on its west, and `detectRoadConn` says which side of the cell that frame's west is. */
export type RoadConnSide = Side;

/** A cut state: the tokens a tile stores for it, and the corner of the west-joined frame it cuts. */
interface RoadState { readonly corners: Corners; readonly kind: RoadCutKind; readonly far: 'upper' | 'lower' }

// Index is the state number; 0 is the whole tile. The tokens are markers, not quadrant geometry:
// state 3 stores a triangle at both upper corners and cuts the upper far corner along the diagonal.
const ROAD_STATES: readonly (RoadState | undefined)[] = [
  undefined,
  { corners: ['square', 'square', 'square', 'fan'], kind: 'round', far: 'lower' },
  { corners: ['square', 'fan', 'square', 'square'], kind: 'round', far: 'upper' },
  { corners: ['tri-SE', 'tri-SE', 'square', 'square'], kind: 'direct', far: 'upper' },
  { corners: ['square', 'square', 'tri-NE', 'tri-NE'], kind: 'direct', far: 'lower' },
];

/** The corner of the cell (index into `CORNERS`) that the frame's upper and lower far corners are
 *  for a tile joined on each side: the frame is mirrored on the east and turned on the north and south. */
const FAR_CORNER: Readonly<Record<RoadConnSide, { readonly upper: number; readonly lower: number }>> = {
  W: { upper: 1, lower: 3 },
  E: { upper: 0, lower: 2 },
  N: { upper: 2, lower: 3 },
  S: { upper: 1, lower: 0 },
};

/** The far corner on the right for a tile joined on each side alone, as seen from the join. */
const FAR_RIGHT: Readonly<Record<RoadConnSide, number>> = { W: 3, N: 2, E: 0, S: 1 };

/** The tokens a tile stores for `state`, a fresh array; the whole tile for 0. */
export function roadStateCorners(state: number): Corners {
  return copyCorners(ROAD_STATES[state]?.corners ?? SQUARE_CORNERS);
}

/** Which state a road's stored corners are: 0 for a whole tile, null for tokens that name no state. */
function matchCanonicalRoadState(corners: Corners | undefined): number | null {
  if (isSquareCorners(corners)) return 0;
  const at = ROAD_STATES.findIndex((s) => !!s && sameCorners(s.corners, corners!));
  return at < 0 ? null : at;
}

/** Is there a (non-patch) road of `road`'s own material at (nx,ny), other than `road` itself?
 *  Different materials never connect: in the game two surfaces meet with a hairline of ground
 *  between them, so a tile of another surface is no neighbour for a tile's frame, its join or the
 *  cuts it may hold. */
function isRoadNeighbor(roads: RoadLookup, road: PlacedObject, nx: number, ny: number): boolean {
  const o = roads(nx, ny);
  return !!o && o.id !== road.id && o.catalogId === road.catalogId;
}

/** The sides of `road` that hold a tile of its own surface. */
function joinedSides(roads: RoadLookup, road: PlacedObject): Side[] {
  const { x, y } = road.position;
  return SIDES.filter((side) => isRoadNeighbor(roads, road, x + SIDE_DELTA[side][0], y + SIDE_DELTA[side][1]));
}

/** The side the frame of a tile joined on `joined` is joined on: the first of them in the order
 *  west, east, north, south, and west for a tile standing alone, which holds no cut to read in a frame. */
const connOf = (joined: readonly Side[]): RoadConnSide => (['W', 'E', 'N', 'S'] as const).find((side) => joined.includes(side)) ?? 'W';

/** The side `road`'s frame is joined on (`connOf` of its joined sides). */
export function detectRoadConn(roads: RoadLookup, road: PlacedObject): RoadConnSide {
  return connOf(joinedSides(roads, road));
}

/** The corner of the cell `state` cuts for a tile whose frame is joined on `conn`, and how; null for
 *  the whole tile. The stored tokens cannot answer this; they are markers in the road's frame. */
export function roadCutOnMap(state: number, conn: RoadConnSide): { corner: number; kind: RoadCutKind } | null {
  const held = ROAD_STATES[state];
  return held ? { corner: FAR_CORNER[conn][held.far], kind: held.kind } : null;
}

/** A cut a tile may hold where it stands: its state, the corner of the cell it cuts and how. */
interface RoadCut { readonly state: number; readonly corner: number; readonly kind: RoadCutKind }

/**
 * The cuts `road` may hold where it stands, in the order a press of the corner tool steps through
 * them; it holds one of them or stands whole. An end tile: its far corner on the right as seen from
 * the join cut round, then the one on the left. A corner tile: its outer corner cut round, then
 * straight. Any other tile, and every tile of a surface that draws its tiles whole
 * (`RoadLookup.uncut`): none.
 */
export function roadCuts(roads: RoadLookup, road: PlacedObject): RoadCut[] {
  if (roads.uncut?.(road)) return [];
  const joined = joinedSides(roads, road);
  const end = joined.length === 1;
  if (!end && !(joined.length === 2 && joined[0] !== OPPOSITE_SIDE[joined[1]!])) return [];
  const conn = detectRoadConn(roads, road);
  const free = (corner: number): boolean => !CORNERS[corner]!.sides.some((side) => joined.includes(side));
  const cuts: RoadCut[] = [];
  ROAD_STATES.forEach((held, state) => {
    if (!held || (end && held.kind !== 'round')) return;
    const corner = FAR_CORNER[conn][held.far];
    if (free(corner)) cuts.push({ state, corner, kind: held.kind });
  });
  return end && cuts[0]?.corner !== FAR_RIGHT[conn] ? cuts.reverse() : cuts;
}

/** Whether `road` may hold stored corners `corners` where it stands: whole, or one of `roadCuts`. */
export function roadShapeAllowed(roads: RoadLookup, road: PlacedObject, corners: Corners | undefined): boolean {
  const state = matchCanonicalRoadState(corners);
  return state === 0 || (state !== null && roadCuts(roads, road).some((cut) => cut.state === state));
}

/**
 * The corners `road` keeps where it stands, and its own corners when they are a shape it may hold.
 * A cut its neighbours no longer allow gives way to the cut of its kind they do allow, so a round
 * end that becomes a corner tile is round at its outer corner; with none, and for tokens that name
 * no state, the tile is whole.
 */
export function roadCornersHeld(roads: RoadLookup, road: PlacedObject): Corners {
  const corners = road.corners ?? copyCorners(SQUARE_CORNERS);
  const state = matchCanonicalRoadState(road.corners);
  if (state === 0) return corners;
  const cuts = roadCuts(roads, road);
  if (state !== null && cuts.some((cut) => cut.state === state)) return corners;
  const kind = state === null ? null : ROAD_STATES[state]!.kind;
  const sameKind = cuts.filter((cut) => cut.kind === kind);
  return roadStateCorners(sameKind.length === 1 ? sameKind[0]!.state : 0);
}

/** The shape a road cell holds on the map: its state (0 for a whole tile, which is also how a tile
 *  reads whose stored corners are no shape it may hold where it stands) and the side its frame is
 *  joined on. Every reading and drawing of the cell starts here. */
export interface RoadCellShape { readonly state: number; readonly conn: RoadConnSide }

export function roadCellShape(roads: RoadLookup, road: PlacedObject): RoadCellShape {
  const state = matchCanonicalRoadState(road.corners);
  const held = state && roadCuts(roads, road).some((cut) => cut.state === state) ? state : 0;
  return { state: held, conn: detectRoadConn(roads, road) };
}

/** The corner of a cell that orientation `o` carries corner `i` to. */
function orientedCorner(i: number, o: Orientation): number {
  const mark = copyCorners(SQUARE_CORNERS);
  mark[i] = 'fan';
  return orientCorners(mark, o).indexOf('fan');
}

/** The side of a cell that orientation `o` carries `side` to. */
function orientedSide(side: Side, o: Orientation): Side {
  const [a, b] = cornersOnSide(side).map((i) => CORNERS[orientedCorner(i, o)]!);
  return SIDES.find((s) => a!.sides.includes(s) && b!.sides.includes(s))!;
}

/**
 * The corners `road` stores once it has turned by `o` together with the tiles `carried` answers
 * for: the cut it shows on the map (`onMap` reads its join as it stands) carried to the corner the
 * turn takes it to, in the frame its turned join gives it. Undefined for a tile that shows no cut,
 * and where the turned join gives that corner no cut. The stored tokens are markers in the tile's
 * frame, so turning them in place names no cut.
 */
export function turnedRoadCorners(onMap: RoadLookup, carried: RoadLookup, road: PlacedObject, o: Orientation): Corners | undefined {
  const shape = roadCellShape(onMap, road);
  const cut = roadCutOnMap(shape.state, shape.conn);
  if (!cut) return undefined;
  const conn = connOf(joinedSides(carried, road).map((side) => orientedSide(side, o)));
  const corner = orientedCorner(cut.corner, o);
  const state = ROAD_STATES.findIndex((held) => !!held && held.kind === cut.kind && FAR_CORNER[conn][held.far] === corner);
  return state < 0 ? undefined : roadStateCorners(state);
}

/** Equal exactly for shapes that cover the same part of the cell: a whole cell is the same on every side. */
export function roadCellShapeKey({ state, conn }: RoadCellShape): string {
  return state ? `${state}${conn}` : '0';
}
