import type { GridState, MacroCoord } from '../../../core/model/types';
import { MAZE_MAX_ELEVATION, RECIPE_RANGES, type MazeRecipe, type ResolvedMazeGates } from '../recipe';
import { raiseBottomUp, type MapWriter, type RaiseTarget } from '../terrain-plan';
import { getCell } from '../../../core/model/grid-model';
import { NEIGHBORS4 } from '../../../core/grid/directions';
import { isBuildableZone, isLandZone } from '../../../core/game/zones';
import { objectOccupancyMask } from '../../../state/objects/object-geometry';
import { makeScope } from '../terrain-plan/scope';
import { landmarkCells, templateLandmark } from '../../../core/model/planet/landmarks';
import { makeRng } from '../../../core/base/rng';
import { defaultEnds, resolveEnd, resolveEntrance, type MazeEnd, type MazeField } from './maze-endpoints';
import { cellKey, cellsBounds } from '../../../core/grid/rect';
import { paintBleedsOffBuildable } from '../../../rules/ground/zone-restriction';
import { raiseMeetsLock } from '../../../rules/locks/layer-lock';
import { surfaceElevation } from '../../../core/domain/terrain/terrain-surface';
import { personBlockedMask } from '../../reading/footing';
import { extraMazeEntrances } from './maze-entrances';
import { largestMazeRectangle } from './maze-rectangle';

/** The cell-wall lattice a gate is expressed in. `cw` cells of corridor, then one of wall. */
interface MazeDims { mazeW: number; mazeH: number; cellsW: number; cellsH: number; step: number; cw: number }

/** The rectangle the maze occupies: its top-left corner in map coordinates plus the lattice it fills. */
export interface MazeFootprint { origin: MacroCoord; dims: MazeDims }

/**
 * The ends a visitor's marks start at: in at the middle of the left wall, out at the centre. Both
 * stand on the room lattice, so a run opens its gates exactly where the untouched marks are.
 */
export function defaultMazeGates({ origin: o, dims: d }: MazeFootprint): ResolvedMazeGates {
  const align = (v: number, cells: number): number =>
    Math.min(cells - 1, Math.max(0, Math.round((v - 1) / d.step))) * d.step + 1;
  const midY = o.y + align(d.mazeH >> 1, d.cellsH);
  return { entrance: { x: o.x, y: midY }, exit: { x: o.x + align(d.mazeW >> 1, d.cellsW), y: midY } };
}

/**
 * The painted region anchors its own lattice. With no painted region, find the largest full lattice
 * that fits on usable ground. The central landmark is allowed inside this rectangle; wall placement
 * still checks all object footprints. The editor reads the same footprint as the generator.
 * Null when the space is too small to hold a maze at all.
 */
export function mazeFootprint(state: GridState, region: MacroCoord[] | null, corridorWidth: number): MazeFootprint | null {
  const { width, height } = state.template;
  // A lattice pitch is one corridor followed by one wall; one more wall closes the far edge.
  const cw = Math.max(RECIPE_RANGES.corridorWidth.min, Math.min(RECIPE_RANGES.corridorWidth.max, Math.round(corridorWidth)));
  const step = cw + 1;
  const anchor = templateLandmark(state);
  const occ = region?.length ? null : objectOccupancyMask(state, anchor?.locked ? anchor : undefined);
  const box = region && region.length > 0
    ? cellsBounds(region)
    : largestMazeRectangle(width, height, step, (x, y) => {
      const cell = getCell(state.cells, x, y);
      const coord = { x, y };
      return !!cell && isBuildableZone(cell.zone) && !occ?.[y * width + x]
        && !paintBleedsOffBuildable(state, coord) && !raiseMeetsLock(state, coord, 1);
    });
  if (!box) return null;
  const cellsW = Math.max(2, Math.floor((box.w - 1) / step));
  const cellsH = Math.max(2, Math.floor((box.h - 1) / step));
  const mazeW = cellsW * step + 1;
  const mazeH = cellsH * step + 1;
  return { origin: { x: box.x, y: box.y }, dims: { mazeW, mazeH, cellsW, cellsH, step, cw } };
}

/** The cells a maze over `region` lays: in its rectangle, on buildable ground and in the region. */
function laidOn(state: GridState, fp: MazeFootprint, region: MacroCoord[] | null): (x: number, y: number) => boolean {
  const { origin, dims } = fp;
  const scope = makeScope(region, state.template.width, state.template.height);
  return (x, y) => {
    if (x < origin.x || y < origin.y || x >= origin.x + dims.mazeW || y >= origin.y + dims.mazeH) return false;
    const cell = getCell(state.cells, x, y);
    return !!cell && isBuildableZone(cell.zone) && scope.cell(x, y);
  };
}

/**
 * Which lattice rooms and connectors a carve may open: those whose every cell the maze lays, in
 * lattice coordinates. A carve over sand or past the region would open a corridor nobody can walk,
 * splitting the maze into pieces that depend on the seed; held to laid ground, the pieces are the
 * ground's own and the lattice field can tell them before a run.
 */
function carveable(fp: MazeFootprint, laid: (x: number, y: number) => boolean) {
  const { origin: o, dims: { cw } } = fp;
  const all = (mx: number, my: number, w: number, h: number): boolean => {
    for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) if (!laid(o.x + mx + dx, o.y + my + dy)) return false;
    return true;
  };
  return {
    room: (mx: number, my: number): boolean => all(mx, my, cw, cw),
    /** The wall strip between room (mx, my) and its neighbour right or below. */
    link: (mx: number, my: number, across: boolean): boolean => (across ? all(mx + cw, my, 1, cw) : all(mx, my + cw, cw, 1)),
  };
}

/** The editor and the carve share the walking mask, including the building inside the landmark.
 *  The outer approach to a door must also be at the maze floor's height. */
function mazeAccess(state: GridState) {
  const blocked = personBlockedMask(state);
  const { width } = state.template;
  const unblocked = (x: number, y: number): boolean => !blocked[y * width + x];
  const standable = ({ x, y }: MacroCoord): boolean => {
    const cell = getCell(state.cells, x, y);
    return !!cell && isLandZone(cell.zone) && unblocked(x, y);
  };
  const canEnter: NonNullable<MazeField['canEnter']> = (gate, outside, inside) =>
    standable(gate) && standable(outside) && standable(inside)
    && surfaceElevation(getCell(state.cells, outside.x, outside.y)?.terrain) === 0;
  return { unblocked, canEnter };
}

/**
 * The maze's lattice as a field, before (or without) any carve: a cell is walkable when it sits on
 * a room position of the corridor lattice and the maze lays it. Every carve opens every room, so this
 * is the seed-independent skeleton of any maze the footprint can hold — what a mark dropped before a
 * run exists is snapped against, and a cell it gives is one the run keeps (`resolveEnd`).
 */
export function latticeField(state: GridState, fp: MazeFootprint, region: MacroCoord[] | null): MazeField {
  const { origin, dims } = fp;
  const room = (m: number): boolean => ((m - 1) % dims.step) < dims.cw;
  const laid = laidOn(state, fp, region);
  const { unblocked, canEnter } = mazeAccess(state);
  const open = carveable(fp, (x, y) => laid(x, y) && unblocked(x, y));
  const roomStart = (m: number): number => m - ((m - 1) % dims.step);
  return {
    origin,
    dims: { mazeW: dims.mazeW, mazeH: dims.mazeH },
    laid,
    canEnter,
    walkable: (x, y) => {
      const mx = x - origin.x, my = y - origin.y;
      if (mx < 1 || my < 1 || mx >= dims.mazeW - 1 || my >= dims.mazeH - 1) return false;
      return room(mx) && room(my) && open.room(roomStart(mx), roomStart(my));
    },
  };
}

/**
 * The recursive backtracker's carve over the lattice `dims`, held to the rooms and links `open` allows:
 * true where a room or connector was opened, false where a wall stands. It grows from the first open
 * room in row order, the lattice corner where that is open, and then from the first room it has not
 * reached in each other piece of open ground, so every piece is one spanning tree.
 */
function carveLattice(
  dims: MazeDims, rand: () => number, open: ReturnType<typeof carveable>,
): boolean[][] {
  const { mazeW, mazeH, step, cw, cellsW, cellsH } = dims;
  const grid: boolean[][] = [];
  for (let y = 0; y < mazeH; y++) grid.push(Array(mazeW).fill(false) as boolean[]);
  const fill = (x0: number, y0: number, x1: number, y1: number): void => {
    for (let fy = y0; fy <= y1 && fy < mazeH; fy++) for (let fx = x0; fx <= x1 && fx < mazeW; fx++) grid[fy]![fx] = true;
  };
  const dirs: [number, number][] = [[0, -step], [0, step], [-step, 0], [step, 0]];
  const inside = (x: number, y: number): boolean => x >= 1 && x < mazeW - 1 && y >= 1 && y < mazeH - 1;

  const grow = (sx: number, sy: number): void => {
    fill(sx, sy, sx + cw - 1, sy + cw - 1);
    const stack: [number, number][] = [[sx, sy]];
    while (stack.length > 0) {
      const [cx, cy] = stack[stack.length - 1]!;
      const neighbors: [number, number][] = [];
      for (const [dx, dy] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!inside(nx, ny) || grid[ny]![nx] || !open.room(nx, ny)) continue;
        if (!open.link(Math.min(cx, nx), Math.min(cy, ny), dx !== 0)) continue;
        neighbors.push([nx, ny]);
      }
      if (neighbors.length === 0) { stack.pop(); continue; }
      const [nx, ny] = neighbors[Math.floor(rand() * neighbors.length)]!;
      // The two rooms and the wall strip between them, as one band.
      fill(Math.min(cx, nx), Math.min(cy, ny), Math.max(cx, nx) + cw - 1, Math.max(cy, ny) + cw - 1);
      stack.push([nx, ny]);
    }
  };

  for (let j = 0; j < cellsH; j++) {
    for (let i = 0; i < cellsW; i++) {
      const x = 1 + i * step, y = 1 + j * step;
      if (!grid[y]![x] && open.room(x, y)) grow(x, y);
    }
  }
  return grid;
}

/** A maze a run left on the map: its rectangle, every cell it laid (walls and corridors alike, on
 *  buildable ground in its region) and the ends it opened. */
export interface StandingMaze {
  footprint: MazeFootprint;
  cells: readonly MacroCoord[];
  gates: ResolvedMazeGates;
  /** The automatic doors in display order, after the primary entrance when there is one. */
  extraEntrances?: readonly MacroCoord[];
}

/**
 * Generate a maze with a recursive backtracker (randomized DFS) on a cell-wall grid: odd coordinates
 * are cells, even ones walls (mountains at the given elevation). The DFS visits only cells strictly
 * inside the border ring. Openings for the ends and extra entrances are cut after the carve. The
 * carve grows one spanning tree per piece of ground it may open (`carveLattice`),
 * so one route joins any two corridors of a piece and none joins two pieces.
 *
 * The entrance snaps to a door on the outer ring and the exit can also stand on a corridor inside.
 * With nothing requested the
 * default is in from the edge and out at the plaza, or the longest walk when no plaza is near. The
 * way between them is read off the map the run leaves (`standing`), never kept by the run.
 */
export function generateMaze(
  { state, execute: executeCommand }: MapWriter,
  { seed, maxElevation, corridorWidth, region, entranceCount, mazeGates: gates }: MazeRecipe,
): { placed: number; skipped: number; gates: ResolvedMazeGates; standing: StandingMaze | null } {
  const rand = makeRng(seed).float;
  const occ = objectOccupancyMask(state);
  const scope = makeScope(region, state.template.width, state.template.height);

  const footprint = mazeFootprint(state, region, corridorWidth);
  if (!footprint) return { placed: 0, skipped: 0, gates: { entrance: null, exit: null }, standing: null };
  const { origin, dims } = footprint;
  const { x: minX, y: minY } = origin;
  const { mazeW, mazeH } = dims;

  // The carve never reads the ends, so moving one at the same seed changes only its opening and the way.
  const laid = laidOn(state, footprint, region);
  const { unblocked, canEnter } = mazeAccess(state);
  const grid = carveLattice(dims, rand, carveable(footprint, (x, y) => laid(x, y) && unblocked(x, y)));

  /*
   * The two ends, decided after the DFS has consumed all it needs, so an end cannot shift the
   * corridors themselves. The field is the carved lattice read in map coordinates, which is the
   * same view the interface takes of the finished map — one implementation, two readers.
   */
  const field: MazeField = {
    origin,
    dims: { mazeW, mazeH },
    laid,
    canEnter,
    // A painted region's bounding box can include sea, sand or unselected cells between rooms.
    walkable: (x, y) => {
      const mx = x - minX;
      const my = y - minY;
      return mx >= 0 && my >= 0 && mx < mazeW && my < mazeH && !!grid[my]![mx] && laid(x, y);
    },
  };
  /*
   * The square, as the map actually carries it: the laid landmarks' own footprints.
   *
   * Not a zone: every template records grass under the plaza and the square itself is an object
   * standing on it. A run clears the unlocked objects before it starts.
   *
   * The destination is a corridor touching it rather than a cell of it: an object blocks the ground
   * it covers, so the maze routes around the square and arrives at its edge.
   */
  const square = new Set(landmarkCells(state).map((c) => cellKey(c.x, c.y)));
  const bySquare = (c: MacroCoord): boolean => !square.has(cellKey(c.x, c.y))
    && NEIGHBORS4.some(([dx, dy]) => square.has(cellKey(c.x + dx, c.y + dy)));

  // An asked end stands where the interface put it: a cell `resolveEnd` gave resolves to itself, and
  // any other request (an older recipe, a caller off the lattice) is resolved here the same way. The
  // generator's own pair is chosen on the carve, whose joins the lattice the interface reads lacks,
  // so it is first put where the interface would show it, and a mark shown over it stands on it.
  const entranceOn = (on: MazeField, c: MacroCoord | null | undefined): MazeEnd | null => (c ? resolveEntrance(on, c) : null);
  const exitOn = (on: MazeField, c: MacroCoord | null | undefined): MazeEnd | null => (c ? resolveEnd(on, c) : null);
  const asked = !!(gates?.entrance || gates?.exit);
  const own = asked ? null : defaultEnds(field, bySquare);
  const lattice = own ? latticeField(state, footprint, region) : null;
  const wanted = own && lattice
    ? { entrance: entranceOn(lattice, own.entrance?.cell)?.cell ?? null, exit: exitOn(lattice, own.exit?.cell)?.cell ?? null }
    : { entrance: gates?.entrance ?? null, exit: gates?.exit ?? null };
  const ends = { entrance: entranceOn(field, wanted.entrance), exit: exitOn(field, wanted.exit) };

  const chosen: ResolvedMazeGates = {
    entrance: ends.entrance?.cell ?? null,
    exit: ends.exit?.cell ?? null,
  };

  // Pick and cut the entrances after carving so the count never changes the corridors or seed.
  const countRange = RECIPE_RANGES.entranceCount;
  const count = Math.min(countRange.max, Math.round(entranceCount ?? countRange.min));
  const cut = (cell: MacroCoord): void => { grid[cell.y - minY]![cell.x - minX] = true; };
  const extraEntrances = count > countRange.min ? extraMazeEntrances(field, count, chosen.entrance, chosen.exit) : [];
  for (const gate of extraEntrances) cut(gate);
  // A hole removes a wall cell; a marked destination is already a corridor.
  if (ends.entrance?.kind === 'hole') cut(ends.entrance.cell);
  if (ends.exit?.kind === 'hole') cut(ends.exit.cell);

  // A wall cell is buildable only if it's grass, unoccupied, inside the region, and a block painted on it
  // does not bleed off grass (V-ZONE-01's own test), so each layer lands as one batch.
  const buildable = (x: number, y: number): boolean => {
    const cell = getCell(state.cells, x, y);
    if (!cell || !isBuildableZone(cell.zone) || occ[y * state.template.width + x]) return false;
    if (!scope.cell(x, y)) return false;
    return !paintBleedsOffBuildable(state, { x, y });
  };

  // A layer only paints cells that took the layer below, so no wall ever floats above bare ground.
  const walls: RaiseTarget[] = [];
  const top = Math.min(maxElevation, MAZE_MAX_ELEVATION);
  for (let my = 0; my < mazeH; my++) for (let mx = 0; mx < mazeW; mx++) {
    if (grid[my]![mx]) continue; // passage, skip
    const x = minX + mx, y = minY + my;
    if (buildable(x, y)) walls.push({ coord: { x, y }, top });
  }
  const { placed, skipped } = raiseBottomUp(walls, executeCommand);

  const cells: MacroCoord[] = [];
  for (let y = minY; y < minY + mazeH; y++) for (let x = minX; x < minX + mazeW; x++) if (laid(x, y)) cells.push({ x, y });

  return { placed, skipped, gates: chosen, standing: { footprint, cells, gates: chosen, extraEntrances } };
}
