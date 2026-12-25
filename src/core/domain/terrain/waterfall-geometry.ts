/**
 * Waterfall detection utility — shared by water-containment and waterfall-uniformity.
 *
 * A waterfall face exists at a water cell when:
 * 1. A cardinal neighbor has lower elevation (height drop = flow direction)
 * 2. The perpendicular axis is capped by mountains on both ends
 * 3. A fall spanning one water cell with a back wall has a same-height mountain behind each cap
 *
 * Key functions:
 * - `hasWaterfallFrame(state, x, y, elev, flow)`: checks the perpendicular caps and
 *   the rear corners of a one-water-cell span.
 * - `cellElevation(state, x, y)`: returns -1 for out-of-bounds, 0 for null terrain
 *   (ground), or the terrain's elevation.
 * - `detectWaterfalls(state)`: full grid scan returning WaterfallInfo[] with faces.
 *   Only includes cells that have at least one capped waterfall face.
 */
import { TerrainType, type GridState, type MacroCoord } from '../../model/types';
import { getCell } from '../../model/grid-model';
import { DIRECTIONS, NEIGHBORS8, DIR_OFFSETS, PERP_DIRS, type Direction } from '../../grid/directions';
import { cellKey } from '../../grid/rect';
import { solidTopOf, surfaceElevation } from './terrain-surface';

interface WaterfallFace {
  x: number;
  y: number;
  flowDirection: Direction;
}

interface WaterfallInfo {
  cells: MacroCoord[];
  faces: WaterfallFace[];
}

export function cellElevation(state: GridState, x: number, y: number): number {
  const cell = getCell(state.cells, x, y);
  if (!cell) return -1;
  // The structural height: a Γ fillet renders at a higher tier but holds no mass —
  // reading its cosmetic tier here would let a mass-less corner hide a height drop
  // or stand in for real terrain in the cap tests.
  return surfaceElevation(cell.terrain);
}

export function isWaterAtElev(state: GridState, x: number, y: number, elev: number): boolean {
  const cell = getCell(state.cells, x, y);
  if (!cell?.terrain) return false;
  return cell.terrain.type === TerrainType.Water && surfaceElevation(cell.terrain) === elev;
}

/** Follow water at the current tier to a mountain cap topping out at that tier. */
function traceToMountain(
  state: GridState, x: number, y: number, elev: number, dir: { dx: number; dy: number },
): boolean {
  const { dx, dy } = dir;
  let cx = x + dx;
  let cy = y + dy;
  while (true) {
    const cell = getCell(state.cells, cx, cy);
    if (!cell?.terrain) return false;
    // A cap must be real mountain mass topping out exactly at the water's tier. A
    // mass-less fillet at that tier is not a cap (the water would pour through it
    // in-game); a fillet whose real base reaches the tier is — the base caps.
    if (solidTopOf(cell.terrain, TerrainType.Mountain) === elev) return true;
    if (cell.terrain.type !== TerrainType.Water || surfaceElevation(cell.terrain) !== elev) return false;
    cx += dx;
    cy += dy;
  }
}

/** The caps and, for a one-water-cell span, the two rear corners that complete a back wall. */
export function hasWaterfallFrame(state: GridState, x: number, y: number, elev: number, flow: Direction): boolean {
  const sides = PERP_DIRS[flow].map((dir) => DIR_OFFSETS[dir]);
  if (!sides.every((side) => traceToMountain(state, x, y, elev, side))) return false;
  if (elev <= 0 || sides.some(({ dx, dy }) => isWaterAtElev(state, x + dx, y + dy, elev))) return true;

  const { dx, dy } = DIR_OFFSETS[flow];
  const backX = x - dx, backY = y - dy;
  const mountainTop = (cx: number, cy: number) => solidTopOf(getCell(state.cells, cx, cy)?.terrain, TerrainType.Mountain);
  // With no back wall, the single row can pour in both directions.
  if (mountainTop(backX, backY) < elev) return true;
  return sides.every((side) => mountainTop(backX + side.dx, backY + side.dy) === elev);
}

/** The capped waterfall faces of one water cell (empty when (x,y) isn't elevated
 *  capped water). Single-cell core of detectWaterfalls; also drives the
 *  waterfall-frame corner lock in core/trim-lock. */
export function waterfallFacesAt(state: GridState, x: number, y: number): WaterfallFace[] {
  const cell = getCell(state.cells, x, y);
  if (!cell?.terrain || cell.terrain.type !== TerrainType.Water) return [];
  const elev = surfaceElevation(cell.terrain);
  const faces: WaterfallFace[] = [];
  for (const dir of DIRECTIONS) {
    const { dx, dy } = DIR_OFFSETS[dir];
    if (cellElevation(state, x + dx, y + dy) >= elev) continue;
    if (hasWaterfallFrame(state, x, y, elev, dir)) {
      faces.push({ x, y, flowDirection: dir });
    }
  }
  return faces;
}

/**
 * Tests whether a cell can affect a waterfall face in the current state. Callers handling a bulk
 * water erase must also consult their cached face set because the dependency water may be gone.
 */
export function touchesWaterfallDependency(state: GridState, x: number, y: number): boolean {
  const isWater = (cx: number, cy: number): boolean =>
    getCell(state.cells, cx, cy)?.terrain?.type === TerrainType.Water;
  if (isWater(x, y)) return true;
  // Rear corners touch the water diagonally.
  for (const [dx, dy] of NEIGHBORS8) if (isWater(x + dx, y + dy)) return true;
  return false;
}

export function detectWaterfalls(state: GridState): WaterfallInfo[] {
  const { width, height } = state.template;
  const results: WaterfallInfo[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const faces = waterfallFacesAt(state, x, y);
      if (faces.length > 0) results.push({ cells: [{ x, y }], faces });
    }
  }
  return results;
}

/** Group every waterfall face by the cell it sits on: `cellKey(x,y)` → the flow directions that
 *  cell emits. Both renderers draw one arrow per direction per cell from this one grouping — the
 *  single source; they differ only in the arrow geometry they then build from it. */
export function waterfallFaceMap(state: GridState): Map<string, Direction[]> {
  const cellFaces = new Map<string, Direction[]>();
  for (const info of detectWaterfalls(state)) {
    for (const face of info.faces) {
      const key = cellKey(face.x, face.y);
      const list = cellFaces.get(key) ?? [];
      list.push(face.flowDirection);
      cellFaces.set(key, list);
    }
  }
  return cellFaces;
}
