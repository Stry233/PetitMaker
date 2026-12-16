import { NEIGHBORS4 } from '../../../core/grid/directions';
import type { MacroCoord } from '../../../core/model/types';
import { IndexHeap } from '../../../core/base/heap';
import type { Portal } from './portals';
import { stampsSpent } from './search-stamps';

export interface RouteJump {
  from: MacroCoord;
  to: MacroCoord;
  near: MacroCoord[];
  far: MacroCoord[];
  portal: Portal;
}
interface RouteStep { at: MacroCoord; jump?: RouteJump }

/** When travel cost ties, prefer a shorter structure over a longer deck. */
const SPAN_PREMIUM = 0.15;

/** Crossing links compete with ordinary walking in the same search. Direction belongs to the
 *  search state: reaching a cell from another side can avoid a bend at the next bridge or ramp. */
interface CrossingSearch {
  width: number;
  height: number;
  passable: (x: number, y: number) => boolean;
  stepCost: (from: MacroCoord, to: MacroCoord, direction: readonly [number, number] | null) => number;
  jumps: readonly RouteJump[];
  /** The cheapest step the heuristic may assume. */
  minStep: number;
}

/** One search's per-state arrays, shared across calls (the search never nests): `mark[i]` equal to
 *  `gen` says `costs[i]` and `parents[i]` belong to the current search, `seen[i]` equal to it that
 *  the state is settled, so a new search clears nothing. */
interface SearchBuffers { cap: number; gen: number; costs: Float64Array; parents: Int32Array; mark: Int32Array; seen: Int32Array }

let buffers: SearchBuffers = { cap: 0, gen: 0, costs: new Float64Array(0), parents: new Int32Array(0), mark: new Int32Array(0), seen: new Int32Array(0) };

function searchBuffers(count: number): SearchBuffers {
  if (count > buffers.cap || stampsSpent(buffers.gen)) {
    const cap = Math.max(count, buffers.cap);
    buffers = { cap, gen: 0, costs: new Float64Array(cap), parents: new Int32Array(cap), mark: new Int32Array(cap), seen: new Int32Array(cap) };
  }
  buffers.gen++;
  return buffers;
}

/** The cheapest route of steps and crossings from `start` to `goal`, or null. Each of the
 *  width x height x 5 (cell, heading) states settles at most once, which bounds the search. */
export function searchCrossings(start: MacroCoord, goal: MacroCoord, search: CrossingSearch): RouteStep[] | null {
  const { width, height, passable, stepCost, jumps, minStep } = search;
  const { gen, costs: costOf, parents: parentOf, mark, seen } = searchBuffers(width * height * 5);
  const cost = (id: number): number => (mark[id] === gen ? costOf[id]! : Infinity);
  const via = new Map<number, RouteJump>(), outgoing = new Map<number, RouteJump[]>();
  const index = (c: MacroCoord): number => c.y * width + c.x;
  const coord = (id: number): MacroCoord => ({ x: id % width, y: Math.floor(id / width) });
  for (const jump of jumps) {
    const at = index(jump.from), list = outgoing.get(at) ?? [];
    list.push(jump); outgoing.set(at, list);
  }
  const heuristic = (c: MacroCoord): number => (Math.abs(c.x - goal.x) + Math.abs(c.y - goal.y)) * minStep;
  const first = index(start) * 5 + 4, last = index(goal), heap = new IndexHeap();
  mark[first] = gen; costOf[first] = 0; parentOf[first] = -1; heap.push(heuristic(start), first);
  while (heap.size) {
    const current = heap.pop();
    if (seen[current] === gen) continue;
    seen[current] = gen;
    const cell = Math.floor(current / 5), at = coord(cell), heading = current % 5;
    if (cell === last) {
      const steps: RouteStep[] = [];
      for (let id = current; id >= 0; id = parentOf[id]!) steps.push({ at: coord(Math.floor(id / 5)), jump: via.get(id) });
      return steps.reverse();
    }
    const enter = heading === 4 ? null : NEIGHBORS4[heading]!;
    const offer = (to: MacroCoord, dir: number, price: number, jump?: RouteJump): void => {
      const id = index(to) * 5 + dir, reached = costOf[current]! + price;
      if (reached >= cost(id)) return;
      mark[id] = gen; costOf[id] = reached; parentOf[id] = current;
      if (jump) via.set(id, jump); else via.delete(id);
      heap.push(reached + heuristic(to), id);
    };
    for (let dir = 0; dir < NEIGHBORS4.length; dir++) {
      const [dx, dy] = NEIGHBORS4[dir]!, to = { x: at.x + dx, y: at.y + dy };
      if (passable(to.x, to.y)) offer(to, dir, stepCost(at, to, enter));
    }
    for (const jump of outgoing.get(cell) ?? []) {
      const dx = Math.sign(jump.to.x - at.x), dy = Math.sign(jump.to.y - at.y);
      const direction = NEIGHBORS4.findIndex(d => d[0] === dx && d[1] === dy);
      if (direction < 0) continue;
      const next = { x: at.x + dx, y: at.y + dy };
      const span = Math.abs(jump.to.x - at.x) + Math.abs(jump.to.y - at.y);
      offer(jump.to, direction, span - 1 + stepCost(at, next, enter) + jump.portal.cost + span * SPAN_PREMIUM, jump);
    }
  }
  return null;
}
