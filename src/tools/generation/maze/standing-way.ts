/*
 * The way between a standing maze's ends, read off the map as it stands: nothing here generates. The
 * editor reads it again after every change to the map (`editor/editing/maze-ends.ts`).
 */
import type { GridState, MacroCoord } from '../../../core/model/types';
import { getCell } from '../../../core/model/grid-model';
import { NEIGHBORS4 } from '../../../core/grid/directions';
import { terrainCellsUnder } from '../../../core/grid/footprint';
import { cellKey } from '../../../core/grid/rect';
import { isCrossing } from '../../../core/model/catalog/traits';
import { landmarkTerrainCells } from '../../../core/model/planet/landmarks';
import { surfaceElevation } from '../../../core/domain/terrain/terrain-surface';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { crossingRunsAlongX, objectRect } from '../../../state/objects/object-geometry';
import { personBlockedMask } from '../../reading/footing';
import type { MazeFootprint, StandingMaze } from './maze-generator';

/**
 * The route widened to the corridor it runs down, which is what the way is drawn as.
 *
 * A search over cells returns a line one cell wide; a corridor is `cw` of them, and a line down the
 * middle of a three-wide corridor reads as a road painted on a floor rather than as the floor. The
 * carve fills whole lattice bands — a room is cw by cw, a connector is cw across the wall it crosses
 * — so each cell of the route is widened over its own band on both axes, which is that corridor's
 * floor exactly and reaches into no branch beside it. A gate cut through the border ring is one cell
 * of wall taken out and stays one: the ring is no band.
 */
function corridorAlong(
  route: MacroCoord[], origin: MacroCoord, dims: MazeFootprint['dims'], open: (x: number, y: number) => boolean,
): MacroCoord[] {
  const { step, cw } = dims;
  if (cw <= 1) return route;
  const band = (m: number): number[] => {
    const at = (m - 1) % step;
    if (m < 1 || at >= cw) return [m];
    return Array.from({ length: cw }, (_, i) => m - at + i);
  };
  const seen = new Set<string>();
  const out: MacroCoord[] = [];
  for (const c of route) {
    for (const mx of band(c.x - origin.x)) {
      for (const my of band(c.y - origin.y)) {
        const x = origin.x + mx, y = origin.y + my;
        const key = cellKey(x, y);
        if (seen.has(key) || !open(x, y)) continue;
        seen.add(key);
        out.push({ x, y });
      }
    }
  }
  return out;
}

/** A crossing's deck as a person walks it: its cells, and the ground cells just past its two ends. */
interface Deck { cells: MacroCoord[]; ends: MacroCoord[] }

function decksOn(state: GridState): Deck[] {
  const out: Deck[] = [];
  for (const obj of state.objects.values()) {
    const item = getCatalogItem(obj.catalogId);
    if (!isCrossing(item)) continue;
    const cells = terrainCellsUnder(objectRect(obj, item));
    if (cells.length === 0) continue;
    const inside = new Set(cells.map((c) => cellKey(c.x, c.y)));
    const [dx, dy] = crossingRunsAlongX(obj) ? [1, 0] : [0, 1];
    const ends: MacroCoord[] = [];
    for (const c of cells) {
      for (const s of [1, -1]) {
        const e = { x: c.x + s * dx, y: c.y + s * dy };
        if (!inside.has(cellKey(e.x, e.y))) ends.push(e);
      }
    }
    out.push({ cells, ends });
  }
  return out;
}

/**
 * The way between a standing maze's ends where a person can walk on the map as it stands, over the
 * cells the run laid. A person walks from one cell to the next at the same height, the maze's floor
 * (its lowest open ground) counting as one height, and between that floor and a landmark's own
 * ground (the terrain cells it rests on) beside it, never onto or off a wall top there. A ramp joins
 * the two heights it links and a bridge the two banks it spans, so a wall top a ramp climbs onto is
 * walked like any ground, while the corridor under a bridge stays as it was. Whatever
 * `personBlockedMask` marks stops a person. Null where an end is missing or blocked, or nothing
 * walkable joins the two.
 */
export function standingMazeWay(state: GridState, maze: StandingMaze): MacroCoord[] | null {
  const { entrance, exit } = maze.gates;
  if (!entrance || !exit) return null;
  const { origin, dims } = maze.footprint;
  const { width: W, height: H } = state.template;
  const blocked = personBlockedMask(state);
  const laid = new Set(maze.cells.map((c) => cellKey(c.x, c.y)));
  const level = (x: number, y: number): number => surfaceElevation(getCell(state.cells, x, y)?.terrain);
  const own = landmarkTerrainCells(state);
  const landmark = new Set(own.map((c) => cellKey(c.x, c.y)));
  let floor = Infinity;
  for (const { x, y } of maze.cells) if (!landmark.has(cellKey(x, y)) && !blocked[y * W + x]) floor = Math.min(floor, level(x, y));
  // A landmark's ground is walked at its own height, and stepped onto from the floor beside it.
  const raised = new Set<string>();
  for (const c of own) if (laid.has(cellKey(c.x, c.y)) && !blocked[c.y * W + c.x]) raised.add(cellKey(c.x, c.y));
  const ground = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && laid.has(cellKey(x, y)) && !blocked[y * W + x];
  const height = (x: number, y: number): number => Math.max(level(x, y), floor);
  const onFloor = (x: number, y: number): boolean => ground(x, y) && (raised.has(cellKey(x, y)) || level(x, y) <= floor);
  if (!ground(entrance.x, entrance.y) || !ground(exit.x, exit.y)) return null;

  // Nodes: a ground cell is its index; a deck cell is W * H plus its place in `deckCells`.
  const N = W * H;
  const deckCells: MacroCoord[] = [];
  const links = new Map<number, number[]>();
  const link = (a: number, b: number): void => {
    for (const [p, q] of [[a, b], [b, a]] as const) { const l = links.get(p); if (l) l.push(q); else links.set(p, [q]); }
  };
  for (const deck of decksOn(state)) {
    const base = N + deckCells.length;
    const at = new Map(deck.cells.map((c, i) => [cellKey(c.x, c.y), base + i]));
    deckCells.push(...deck.cells);
    deck.cells.forEach((c, i) => {
      for (const [dx, dy] of NEIGHBORS4) { const n = at.get(cellKey(c.x + dx!, c.y + dy!)); if (n !== undefined && n > base + i) link(base + i, n); }
    });
    for (const e of deck.ends) {
      if (!ground(e.x, e.y)) continue;
      for (const [dx, dy] of NEIGHBORS4) { const n = at.get(cellKey(e.x - dx!, e.y - dy!)); if (n !== undefined) link(e.y * W + e.x, n); }
    }
  }
  const cellOf = (n: number): MacroCoord => (n < N ? { x: n % W, y: Math.floor(n / W) } : deckCells[n - N]!);
  const next = (n: number): number[] => {
    const out = [...(links.get(n) ?? [])];
    if (n >= N) return out;
    const x = n % W, y = Math.floor(n / W);
    for (const [dx, dy] of NEIGHBORS4) {
      const nx = x + dx!, ny = y + dy!;
      if (!ground(nx, ny)) continue;
      if (height(nx, ny) === height(x, y) || (onFloor(x, y) && onFloor(nx, ny))) out.push(ny * W + nx);
    }
    return out;
  };
  const from = entrance.y * W + entrance.x, to = exit.y * W + exit.x;
  const back = new Map<number, number>([[from, -1]]);
  for (let queue = [from], i = 0; i < queue.length && !back.has(to); i++) {
    for (const n of next(queue[i]!)) if (!back.has(n)) { back.set(n, queue[i]!); queue.push(n); }
  }
  if (!back.has(to)) return null;
  const route: MacroCoord[] = [];
  for (let n = to; n !== -1; n = back.get(n)!) route.push(cellOf(n));
  route.reverse();
  // The corridor's breadth along the route where it runs over the floor; a deck or a wall top is drawn
  // as walked.
  const wide = corridorAlong(route.filter(({ x, y }) => onFloor(x, y)), origin, dims, onFloor);
  const seen = new Set(wide.map((c) => cellKey(c.x, c.y)));
  return [...wide, ...route.filter((c) => !seen.has(cellKey(c.x, c.y)))];
}
