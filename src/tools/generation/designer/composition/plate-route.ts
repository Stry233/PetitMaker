/**
 * The chain of plates a movement line visits: a seeded wander over the plate graph from the plaza's
 * plate, routed to the summit within the climb a flight can make.
 */
import type { Rng } from '../../../../core/base/rng';
import { lerpClamped } from '../../../../core/base/math';
import type { MacroCoord } from '../../../../core/model/types';
import { MASSIF_PEAK_FROM, type CompositionPlan } from './composition';
import { plateAdjacency, type Plate } from './plates';

/** How many stops a walk holds, at richness 0 and 1. Under three there is no sequence to read; past
 *  six the line crosses the planet more than once and stops reading as one walk. */
const STOP_COUNT = { low: 3, high: 6 } as const;
/** The tallest step the walk prefers to take between two stops, in tiers. A flight uses one catalog ramp length
 *  per tier, so a taller step is one the ground below it usually has no room for, and a
 *  leg the flights cannot carry is a leg the settling prunes. */
const CLIMB_STEP_MAX = 2;
/** Stops the walk may spend beyond its count to reach the mass. A walk that has not arrived by then
 *  is on a planet whose high ground is most of the map away from the plaza, and going on turns one
 *  walk into a tour. Four rather than two since the mass is cut into terraces: the summit of a
 *  terraced planet stands several steps up, and each step is a plate the walk has to cross. */
const STOP_SLACK = 4;

/**
 * The plates the walk visits, from the plaza's outward. The destination is the tallest plate that is
 * anchored (offers a cell a street can be laid on) and connected to the plaza's over the plate graph,
 * since a summit across a channel is one no walk ends at.
 *
 * The route grows one plate at a time rather than as a shortest path, which would be the same walk
 * on every map of a planet: progress is preferred, a seeded tilt breaks ties, and a walk short of its
 * stop count takes a lateral neighbour. The wander backtracks, since a greedy walk with a seen-set
 * strands in a pocket and leaves the summit unvisited.
 */
export function walkPlates(
  composition: CompositionPlan, rng: Rng, richness: number, size: { W: number; H: number },
  anchorOf: ReadonlyMap<number, MacroCoord>,
): number[] {
  const { W, H } = size;
  const { plates, hubPlateId } = composition;
  const want = Math.round(lerpClamped(STOP_COUNT.low, STOP_COUNT.high, richness));
  const neighbours = neighbourMap(composition, W, H);
  const start = hubPlateId >= 0 && hubPlateId < plates.length ? hubPlateId : 0;
  const fromStart = graphDistance(neighbours, plates.length, start);
  // A massif is worth crossing the planet for and a mound is not, and that is the only thing the two
  // cases differ in. It is the composition's own test (below `MASSIF_PEAK_FROM` there is no skirt and
  // no crown), so a map without one spends no more than its stop count getting anywhere: a forced
  // tour across a flat planet costs it street ends. Either way the walk ends on the highest ground it
  // can stand on, because a mound the walk could have finished on and wandered past is the same fiat
  // at a smaller scale.
  const massif = composition.peakTier >= MASSIF_PEAK_FROM;
  const cap = massif ? want + STOP_SLACK : want;
  // The destination is the highest ground the walk can reach and stand on, which is not always the
  // tallest plate: a summit across a channel is a summit no walk ends at, and one offering no cell a
  // street could be laid on is a summit with nowhere to stand. Without a massif it also has to be
  // Raised and in range, since the budget is the walk's own length there.
  let goal = -1;
  for (const p of plates) {
    if (p.id === start || !anchorOf.has(p.id) || fromStart[p.id] === Infinity) continue;
    if (!massif && (p.tier <= 0 || (fromStart[p.id] ?? Infinity) > cap)) continue;
    const best = goal >= 0 ? plates[goal]! : null;
    // The bigger plate breaks a tie on tier: two terraces at one height are one summit, and the walk
    // ends on the half of it there is room to stand on.
    if (!best || p.tier > best.tier
      || (p.tier === best.tier && p.cells.length > best.cells.length)) goal = p.id;
  }
  // Nothing to arrive at: a map with no raised plate in range, which is the flat garden town at the
  // quiet end of the axis. The walk is the greedy wander it always was there, leaning away from the
  // plaza toward the plate the archetype read highest — ties to the lowest id, since on a flat planet
  // many plates read alike.
  if (goal < 0) {
    if (massif) return [];
    const highest = plates.reduce((best, p) => (p.tier > plates[best]!.tier ? p.id : best), 0);
    return wander({ plates, neighbours, toGoal: graphDistance(neighbours, plates.length, highest) }, rng, want, start);
  }
  const toGoal = graphDistance(neighbours, plates.length, goal);
  // The walk ends at the mass, and the stop count is what it may spend getting there rather than a
  // reason to stop short. Breaking at the count put the look-out on whatever plate the walk happened
  // to reach — low ground called a look-out by fiat — which is the near-low-far-high rule inverted.
  const route = routeTo({ plates, neighbours, toGoal }, { rng, want, cap, start, goal });
  // A route that arrives exists, since the goal was chosen among the plates the plaza can reach; what
  // may not exist is one the stop budget affords, or one the search found inside its own budget. Then
  // the walk is the shortest way to the mass — longer than the map would have liked, and still a walk
  // that ends where the composition put its height.
  return route.length ? route : shortestRoute(neighbours, toGoal, start, goal);
}

/** The plate graph a walk moves over, with each plate's hop distance to where it is going. */
interface PlateGraph { plates: readonly Plate[]; neighbours: ReadonlyMap<number, number[]>; toGoal: readonly number[] }

/** The walk on a planet with nothing raised inside its own budget: the greedy wander, bounded by its
 *  stop count, which is what every walk was before there was a summit to arrive at. */
function wander(graph: PlateGraph, rng: Rng, want: number, start: number): number[] {
  const { plates, neighbours } = graph;
  const chain: number[] = [];
  const seen = new Set<number>([start]);
  let current = start;
  for (let guard = 0; guard < plates.length && chain.length < want; guard++) {
    const options = (neighbours.get(current) ?? []).filter((id) => !seen.has(id));
    if (options.length === 0) break;
    // One draw, since there is nothing to backtrack into: the wander takes the step it takes.
    const { first } = preferred(graph, current, options, { want, spent: chain.length });
    const pick = first[rng.int(first.length)]!;
    chain.push(pick);
    seen.add(pick);
    current = pick;
  }
  return chain;
}

/** How much work a route search may spend before the shortest path is taken instead. A plate graph
 *  holds at most `PLATE_TOTAL_MAX` nodes and the depth bound prunes hard, so this is reached only on
 *  a graph shaped to defeat the bound rather than on any planet measured here. */
const ROUTE_BUDGET = 4000;

/**
 * The route the walk takes to the mass: the preferred step first, and the next one where that step
 * leads nowhere.
 *
 * Depth-first with the preference order as its branch order, so the walk a map gets is the greedy pick's
 * wherever the greedy pick arrives, and differs only where the greedy pick strands. Pruned by the hop
 * budget — a step from which the goal stands further away than the budget's remainder is not a step this
 * walk can take — which is what keeps the search small.
 */
function routeTo(
  graph: PlateGraph, { rng, want, cap, start, goal }: { rng: Rng; want: number; cap: number; start: number; goal: number },
): number[] {
  const { neighbours } = graph;
  const chain: number[] = [];
  const seen = new Set<number>([start]);
  let spent = 0;
  const step = (at: number): boolean => {
    if (at === goal) return true;
    if (chain.length >= cap || ++spent > ROUTE_BUDGET) return false;
    const options = (neighbours.get(at) ?? []).filter((id) => !seen.has(id));
    const { first, rest } = preferred(graph, at, options, { want, spent: chain.length });
    for (const next of concat(draw(first, rng), rest)) {
      chain.push(next);
      seen.add(next);
      if (step(next)) return true;
      chain.pop();
      seen.delete(next);
    }
    return false;
  };
  return step(start) ? chain : [];
}

/** The fewest hops to the mass, taken when the budget affords no other route. Ties go to the lower
 *  plate id, so the fallback is one walk rather than whichever the graph happened to enumerate. */
function shortestRoute(
  neighbours: ReadonlyMap<number, number[]>, toGoal: readonly number[], start: number, goal: number,
): number[] {
  const chain: number[] = [];
  let at = start;
  while (at !== goal && chain.length < toGoal.length) {
    const here = toGoal[at] ?? Infinity;
    let next = -1;
    for (const id of neighbours.get(at) ?? []) {
      if ((toGoal[id] ?? Infinity) < here && (next < 0 || id < next)) next = id;
    }
    if (next < 0) break;
    chain.push(next);
    at = next;
  }
  return chain;
}

/**
 * The order a step's options are tried in. Progress toward the mass, unless the walk still owes
 * stops and has hops to spare, when a lateral step buys one. Within that, a step the walk can climb
 * comes first (a gentle step, then a rising one, since each tier's flight is one catalog ramp length
 * and a steep step can exhaust the terrace below), and a step that stays level or rises beats one
 * that drops, so the route climbs rather than meeting the whole mass at the end.
 *
 * `first` is the seeded group the walk chooses inside; `rest` is what the route search falls back
 * through when nothing beyond `first` arrives. A wander with nothing to backtrack into draws once
 * from `first`.
 */
function preferred(
  graph: Pick<PlateGraph, 'plates' | 'toGoal'>, at: number, options: readonly number[], budget: { want: number; spent: number },
): { first: number[]; rest: number[] } {
  const { plates, toGoal } = graph;
  const { want, spent } = budget;
  if (options.length <= 1) return { first: [...options], rest: [] };
  const here = toGoal[at] ?? Infinity;
  const owed = want - spent;
  const nearer = options.filter((id) => (toGoal[id] ?? Infinity) < here);
  const lateral = options.filter((id) => (toGoal[id] ?? Infinity) >= here);
  const pool = owed > (here === Infinity ? 0 : here) && lateral.length ? lateral
    : nearer.length ? nearer : options;
  const level = plates[at]?.tier ?? 0;
  const climbable = pool.filter((id) => Math.abs((plates[id]?.tier ?? 0) - level) <= CLIMB_STEP_MAX);
  const rising = (climbable.length ? climbable : pool).filter((id) => (plates[id]?.tier ?? 0) >= level);
  const first = [...(rising.length ? rising : climbable.length ? climbable : pool)];
  return { first, rest: options.filter((id) => !first.includes(id)).sort((a, b) => a - b) };
}

/**
 * The options of one preference group in the order the walk draws them, drawn lazily.
 *
 * One draw off the stream per option actually taken, so a step the search never has to reconsider costs
 * exactly the one draw the walk itself would have spent on it. That is what keeps a map whose first
 * choice arrives on the route the greedy pick gives: the backtracking changes the walk only where the
 * greedy pick would strand.
 */
function* draw(ids: readonly number[], rng: Rng): Generator<number> {
  const pool = [...ids];
  while (pool.length) yield pool.splice(rng.int(pool.length), 1)[0]!;
}

/** The drawn group, then the fallbacks, without spending a draw on a fallback nobody reaches. */
function* concat(drawn: Generator<number>, rest: readonly number[]): Generator<number> {
  yield* drawn;
  yield* rest;
}

function neighbourMap(composition: CompositionPlan, W: number, H: number): Map<number, number[]> {
  const out = new Map<number, number[]>();
  const push = (a: number, b: number): void => {
    const list = out.get(a);
    if (list) list.push(b);
    else out.set(a, [b]);
  };
  for (const [a, b] of plateAdjacency(composition.plates, composition.plateOf, W, H)) {
    push(a, b);
    push(b, a);
  }
  for (const list of out.values()) list.sort((x, y) => x - y);
  return out;
}

/** Hops from every plate to `goal` over the plate graph. */
function graphDistance(neighbours: ReadonlyMap<number, number[]>, count: number, goal: number): number[] {
  const out = new Array<number>(count).fill(Infinity);
  if (goal < 0 || goal >= count) return out;
  out[goal] = 0;
  const queue = [goal];
  for (let head = 0; head < queue.length; head++) {
    const at = queue[head]!;
    for (const next of neighbours.get(at) ?? []) {
      if (out[next] !== Infinity) continue;
      out[next] = out[at]! + 1;
      queue.push(next);
    }
  }
  return out;
}
