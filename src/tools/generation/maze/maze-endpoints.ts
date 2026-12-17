/*
 * The maze's two ends. An entrance snaps to a door on the rectangular outer ring. An exit dropped
 * on a corridor stays there. A drop on
 * ground the maze did not lay, or on its outer wall, takes the nearest door on the maze's real edge,
 * which is where its laid cells meet ground it did not lay (a coast curves inside the maze's
 * rectangle, so the rectangle's ring is not that edge). A door is a corridor already open onto that
 * ground, or a wall cell with a corridor behind it, which a run cuts. Any other drop snaps to the
 * nearest corridor.
 *
 * The generator asks these questions of the lattice it carved and the editor of the room lattice
 * every carve opens (`maze-generator.ts:latticeField`), both through a `MazeField`, so one
 * implementation answers both.
 */
import type { MacroCoord } from '../../../core/model/types';
import { NEIGHBORS4 } from '../../../core/grid/directions';
import { mazeEntranceSides } from './maze-entrances';

/** What an end turned out to be. */
type EndKind = 'hole' | 'target';

export interface MazeEnd {
  cell: MacroCoord;
  kind: EndKind;
}

/** The rectangle a maze fills, the cells it lays and what a walker can stand on among them. */
export interface MazeField {
  origin: MacroCoord;
  dims: { mazeW: number; mazeH: number };
  /** The cell belongs to the maze: in its rectangle, on ground it builds on. Map coordinates. */
  laid(x: number, y: number): boolean;
  /** A corridor cell; every walkable cell is laid. Map coordinates, so a caller with a lattice
   *  converts and a caller with a map does not. */
  walkable(x: number, y: number): boolean;
  /** On a real map, checks that a door and its approaches can be walked. */
  canEnter?(gate: MacroCoord, outside: MacroCoord, inside: MacroCoord): boolean;
}

/** Inside the maze's rectangle at all. */
function inField(field: MazeField, x: number, y: number): boolean {
  const { origin: o, dims: d } = field;
  return x >= o.x && x < o.x + d.mazeW && y >= o.y && y < o.y + d.mazeH;
}

/** A laid cell beside ground the maze did not lay, or a cell off the maze altogether. */
function onEdge(field: MazeField, x: number, y: number): boolean {
  if (!field.laid(x, y)) return true;
  return NEIGHBORS4.some(([dx, dy]) => !field.laid(x + dx!, y + dy!));
}

/** The corridor a wall cell would open onto if cut: the one opposite ground the maze did not lay,
 *  never a corridor along the wall, which would measure the walk from beside the door. */
function behindWall(field: MazeField, gate: MacroCoord): MacroCoord | null {
  for (const [dx, dy] of NEIGHBORS4) {
    if (field.laid(gate.x + dx!, gate.y + dy!)) continue;
    const inside = { x: gate.x - dx!, y: gate.y - dy! };
    if (field.walkable(inside.x, inside.y)) return inside;
  }
  return null;
}

/** Every door on the maze's edge, in raster order: a corridor touching ground the maze did not lay,
 *  or a wall cell with such ground on one side and a corridor opposite. */
function edgeSites(field: MazeField): { gate: MacroCoord; inside: MacroCoord }[] {
  const { origin: o, dims: d } = field;
  const out: { gate: MacroCoord; inside: MacroCoord }[] = [];
  for (let y = o.y; y < o.y + d.mazeH; y++) {
    for (let x = o.x; x < o.x + d.mazeW; x++) {
      if (!field.laid(x, y) || !onEdge(field, x, y)) continue;
      const gate = { x, y };
      const inside = field.walkable(x, y) ? gate : behindWall(field, gate);
      if (inside) out.push({ gate, inside });
    }
  }
  return out;
}

/**
 * Distances in cells from `from` over the field's own walkable cells, `from` counted as 1, as a flat
 * array over the field's rectangle: -1 for a cell no walk reaches. The default pair runs one sweep
 * per way in, a few hundred over ten thousand cells on a whole planet, so the array is indexed by
 * row and never keyed by string.
 */
function sweep(field: MazeField, from: MacroCoord): Int32Array {
  const { origin: o, dims: d } = field;
  const at = (x: number, y: number): number => (y - o.y) * d.mazeW + (x - o.x);
  const dist = new Int32Array(d.mazeW * d.mazeH).fill(-1);
  dist[at(from.x, from.y)] = 1;
  const queue: MacroCoord[] = [from];
  for (let head = 0; head < queue.length; head++) {
    const here = queue[head]!;
    const step = dist[at(here.x, here.y)]! + 1;
    for (const [dx, dy] of NEIGHBORS4) {
      const x = here.x + dx!;
      const y = here.y + dy!;
      if (!inField(field, x, y) || dist[at(x, y)] !== -1 || !field.walkable(x, y)) continue;
      dist[at(x, y)] = step;
      queue.push({ x, y });
    }
  }
  return dist;
}

/** A cell's place in a sweep's array. */
function slot(field: MazeField, c: MacroCoord): number {
  return (c.y - field.origin.y) * field.dims.mazeW + (c.x - field.origin.x);
}

/** The walkable cell nearest a coordinate, by distance out from it over the whole field, the first
 *  in raster order on a tie. Null where the maze holds no corridor at all. */
function nearestWalkable(field: MazeField, to: MacroCoord): MacroCoord | null {
  let best: MacroCoord | null = null;
  let bestD = Infinity;
  const { origin: o, dims: d } = field;
  for (let y = o.y; y < o.y + d.mazeH; y++) {
    for (let x = o.x; x < o.x + d.mazeW; x++) {
      if (!field.walkable(x, y)) continue;
      const dist = Math.abs(x - to.x) + Math.abs(y - to.y);
      if (dist < bestD) { bestD = dist; best = { x, y }; }
    }
  }
  return best;
}

/** A door as an end: a hole where it is a wall cell to cut, a target where it is open already. */
function door(field: MazeField, gate: MacroCoord): MazeEnd {
  return { cell: gate, kind: field.walkable(gate.x, gate.y) ? 'target' : 'hole' };
}

/** A dropped entrance takes the nearest legal outer door, even when dropped inside the maze. */
export function resolveEntrance(field: MazeField, dropped: MacroCoord): MazeEnd | null {
  let best: MacroCoord | null = null;
  let bestD = Infinity;
  for (const { sites } of mazeEntranceSides(field)) {
    for (const { gate } of sites) {
      const dist = Math.abs(gate.x - dropped.x) + Math.abs(gate.y - dropped.y);
      if (dist < bestD) { bestD = dist; best = gate; }
    }
  }
  return best ? door(field, best) : null;
}

/**
 * Where an end dropped at a coordinate stands. A corridor keeps it; ground the maze did not lay and
 * the outer wall send it to the nearest door, a hole where that door is a wall cell; anywhere else it
 * snaps to the nearest corridor. A cell this returns returns itself. Null where the maze has nowhere.
 */
export function resolveEnd(field: MazeField, dropped: MacroCoord): MazeEnd | null {
  if (field.walkable(dropped.x, dropped.y)) return { cell: dropped, kind: 'target' };
  if (onEdge(field, dropped.x, dropped.y)) {
    let best: MacroCoord | null = null;
    let bestD = Infinity;
    for (const { gate } of edgeSites(field)) {
      const dist = Math.abs(gate.x - dropped.x) + Math.abs(gate.y - dropped.y);
      if (dist < bestD) { bestD = dist; best = gate; }
    }
    return best ? door(field, best) : null;
  }
  const inside = nearestWalkable(field, dropped);
  return inside ? { cell: inside, kind: 'target' } : null;
}

/**
 * Where the two ends start: in from the edge, out at the destination. The plaza is the default
 * destination; the caller says which walkable cells count as it (for the plaza, a corridor touching
 * its edge, since the square is unbuildable), and the entrance is the way in with the longest walk to
 * it. With no destination it is the longest edge-to-edge walk, by a sweep from every way in.
 */
export function defaultEnds(field: MazeField, isDestination?: (cell: MacroCoord) => boolean): {
  entrance: MazeEnd | null;
  exit: MazeEnd | null;
} {
  const sites = mazeEntranceSides(field).flatMap((side) => side.sites);
  if (sites.length === 0) return { entrance: null, exit: null };

  const targets = isDestination ? walkableCells(field).filter(isDestination) : [];

  /** The farthest of `to` from this way in, and how far: -1 where it reaches none of them. */
  const reachFrom = (site: { inside: MacroCoord }, to: readonly MacroCoord[], want: 'far' | 'near') => {
    const dist = sweep(field, site.inside);
    let best: MacroCoord | null = null;
    let bestD = want === 'far' ? -1 : Infinity;
    for (const c of to) {
      const d = dist[slot(field, c)]!;
      if (d < 0) continue;
      if (want === 'far' ? d > bestD : d < bestD) { bestD = d; best = c; }
    }
    return { cell: best, dist: best ? bestD : -1 };
  };

  if (targets.length > 0) {
    // The way in is the one whose walk to the nearest destination is longest, and the destination is
    // then whichever one that walk ends at: the farthest door onto the closest square.
    let entrance = sites[0]!;
    let bestD = -1;
    for (const site of sites) {
      const { dist } = reachFrom(site, targets, 'near');
      if (dist > bestD) { bestD = dist; entrance = site; }
    }
    if (bestD >= 0) {
      const { cell } = reachFrom(entrance, targets, 'near');
      if (cell) return { entrance: door(field, entrance.gate), exit: { cell, kind: 'target' } };
    }
  }

  const exits = edgeSites(field);
  const insides = exits.map((site) => site.inside);
  let pair = { entrance: sites[0]!, exit: exits[0] ?? sites[0]!, walk: -1 };
  for (const site of sites) {
    const { cell, dist } = reachFrom(site, insides, 'far');
    if (!cell || dist <= pair.walk) continue;
    const far = exits.find((s) => s.inside.x === cell.x && s.inside.y === cell.y)!;
    pair = { entrance: site, exit: far, walk: dist };
  }
  return {
    entrance: door(field, pair.entrance.gate),
    exit: door(field, pair.exit.gate),
  };
}

/** Every cell of the field a walker can stand on. */
function walkableCells(field: MazeField): MacroCoord[] {
  const { origin: o, dims: d } = field;
  const out: MacroCoord[] = [];
  for (let y = o.y; y < o.y + d.mazeH; y++) {
    for (let x = o.x; x < o.x + d.mazeW; x++) if (field.walkable(x, y)) out.push({ x, y });
  }
  return out;
}
