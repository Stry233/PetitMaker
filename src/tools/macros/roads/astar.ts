/** The road network's A* over the walkable grid, with a profile's extra costs and its scratch buffers shared across searches. */
import { IndexHeap } from '../../../core/base/heap';
import type { MacroCoord } from '../../../core/model/types';
import { NEIGHBORS4 } from '../../../core/grid/directions';
import { TUNING } from './tuning';
import { stampsSpent } from './search-stamps';

/** A profile's extra costs, layered on top of the road/ground step. Absent ⇒ the classic
 *  arithmetic, byte for byte. */
export interface AstarCost {
  /** Extra cost for entering `i` from `prev`. Alignment discounts and the scenic bonus ride here. */
  enter?: (i: number, prev: number) => number;
  /** Cost for turning at `i`, replacing the flat `turnPenalty` where a profile wants its own. */
  turn?: (i: number, prev: number) => number;
}

/** One search's per-cell arrays, sized to `cap` cells. `gen` stamps the current search: `mark[i]`
 *  holds an entry valid for it iff it equals `gen`, and `seen[i]` a settled cell likewise. */
interface AstarBuffers {
  cap: number;
  gen: number;
  g: Float64Array;
  came: Int32Array;
  mark: Int32Array;
  seen: Int32Array;
}

/* A* scratch buffers, shared across calls (not reentrant — the generator is single-
 * threaded and astar never nests). A generation stamp marks which entries belong to
 * the current call, so a new search costs no clearing: ~250 searches per generated
 * map otherwise allocate fresh Maps/Sets over a ~24k-cell grid each. */
let astarBuffers: AstarBuffers = {
  cap: 0, gen: 0, g: new Float64Array(0), came: new Int32Array(0), mark: new Int32Array(0), seen: new Int32Array(0),
};

function ensureAstarBuffers(cells: number): AstarBuffers {
  if (cells > astarBuffers.cap || stampsSpent(astarBuffers.gen)) {
    const cap = Math.max(cells, astarBuffers.cap);
    astarBuffers = { cap, gen: 0, g: new Float64Array(cap), came: new Int32Array(cap), mark: new Int32Array(cap), seen: new Int32Array(cap) };
  }
  return astarBuffers;
}

/** Directed A* (Manhattan-to-hub heuristic, index tie-break → deterministic) from start to any goal cell
 *  over `passable`, preferring existing road. `turnPenalty` adds cost per direction change (the
 *  rectilinear style's long straight streets; 0 keeps the classic obstacle-driven winding — the
 *  penalty is approximate, read off the settled parent direction rather than a (cell,dir) state
 *  space, which is exact enough for road styling and stays deterministic). Returns the path
 *  (incl. start + goal) or null. Superseded heap entries (a node improved after being pushed, or
 *  already expanded) are skipped by lazy deletion: a node's best entry always pops first (g only
 *  ever decreases, and each decrease pushes a strictly better entry), so a later pop is stale. */
interface AstarSearch {
  passable: (x: number, y: number) => boolean;
  W: number;
  H: number;
  /** Cells already paved, which the search prefers. */
  road: Set<number>;
  /** The hub the heuristic measures toward. */
  center: MacroCoord;
  maxNodes: number;
  turnPenalty: number;
  cost?: AstarCost;
}

export function astar(start: MacroCoord, goals: Set<number>, search: AstarSearch): MacroCoord[] | null {
  const { passable, W, H, road, center, maxNodes, turnPenalty, cost } = search;
  const si = start.y * W + start.x;
  if (goals.has(si)) return [start];
  const buffers = ensureAstarBuffers(W * H);
  const { g: gBuf, came: cameBuf, mark: markBuf, seen: seenBuf } = buffers;
  const gen = ++buffers.gen;
  const h = (i: number): number => (Math.abs((i % W) - center.x) + Math.abs(((i / W) | 0) - center.y)) * TUNING.roadReuseCost;
  gBuf[si] = 0; cameBuf[si] = -1; markBuf[si] = gen;
  const open = new IndexHeap();
  open.push(h(si), si);
  let guard = 0;
  while (open.size) {
    const cur = open.pop();
    if (seenBuf[cur] === gen) continue; // stale heap entry — this node's best entry already popped
    if (guard++ >= maxNodes) return null;
    if (goals.has(cur)) return reconstruct(buffers, cur, W);
    seenBuf[cur] = gen;
    const gcur = markBuf[cur] === gen ? gBuf[cur]! : Infinity;
    const x = cur % W, y = (cur / W) | 0;
    const pi = markBuf[cur] === gen ? cameBuf[cur]! : -1; // settled parent → the direction the path enters `cur` with
    for (const [dx, dy] of NEIGHBORS4) {
      const nx = x + dx, ny = y + dy;
      if (!passable(nx, ny)) continue;
      const ni = ny * W + nx;
      if (seenBuf[ni] === gen) continue;
      // The gate opens for a profile's own turn cost even at turnPenalty 0, or the 'straight'
      // profile would silently equal 'short' on every organic-default map. With no `cost` the
      // arithmetic is exactly the classic one.
      const turn = (turnPenalty > 0 || cost?.turn) && pi >= 0 && ni - cur !== cur - pi
        ? (cost?.turn?.(ni, cur) ?? turnPenalty) : 0;
      const ng = gcur + (road.has(ni) ? TUNING.roadReuseCost : TUNING.roadCost) + turn + (cost?.enter?.(ni, cur) ?? 0);
      const known = markBuf[ni] === gen ? gBuf[ni]! : Infinity;
      if (ng < known) { cameBuf[ni] = cur; gBuf[ni] = ng; markBuf[ni] = gen; open.push(ng + h(ni), ni); }
    }
  }
  return null;
}

function reconstruct({ gen, mark, came }: AstarBuffers, end: number, W: number): MacroCoord[] {
  const out: MacroCoord[] = [];
  let c = end;
  while (c >= 0 && mark[c] === gen) { out.push({ x: c % W, y: (c / W) | 0 }); c = came[c]!; }
  return out.reverse();
}
