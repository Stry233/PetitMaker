/**
 * The tier each plate stands at: read from the potential field under the step and headroom caps,
 * floored round the plaza, with a skirt raised under steep steps and a crown raised on the summit.
 */
import { stepDistance } from '../../../../core/grid/cell-sets';
import { flatIndex, indexBounds } from '../../../../core/grid/rect';
import { NEIGHBORS8 } from '../../../../core/grid/directions';
import { clamp01, lerpClamped } from '../../../../core/base/math';
import { maxRampRun } from '../ramps';
import { TIER_PER_CELL } from '../planet';
import { BASE_SUPPORT, ELEVATION_MAX } from '../../../../core/game/profile';
import { type Plate, plateAdjacency } from './plates';
import { splitDonors, surfacesOf } from './plate-pieces';

/** The plates and the cell-to-plate index they are read through, on a `W` x `H` planet. */
export interface PlateGraph { plates: Plate[]; plateOf: Int16Array; W: number; H: number }

/** The plaza's plate, the tier it stands at, and how many tiers a plate beside it may differ by. */
interface HubPlate { id: number; tier: number; step: number }

/** How tall the composition was asked to stand, and whether it builds a massif. */
interface TierAsk { peakTier: number; richness: number; massif: boolean }

/** V-MTN-03's window: a mountain needs a full window of support at most `reach` tiers below it, so
 *  `reach` tiers is the most one surface may stand above the surface beside it, and `reach` tiers
 *  per cell of distance from unbuildable ground is the most a plate may claim at all. */
export const PLATE_STEP_MAX = BASE_SUPPORT.reach;

/** How the height is spread down the composition's own slope, at richness 0 and 1: an exponent on
 *  each plate's share of the top reading. Above 1 the rise is kept to the very top of the mass (the
 *  garden town is 99% ground level); at 1 the whole slope terraces, which is the terraced planet. */
const RELIEF_GAMMA = { low: 3, high: 1 } as const;

/**
 * Summit terraces nest inside the top plate. The plaza-facing side reserves enough run for its
 * ramp flight; the other sides keep the one-cell support ring required by the terrain rule.
 */
const CROWN_INSET_MARGIN = 1;
const CROWN_MIN_CELLS = 60;
const CROWN_STEPS_MAX = 4;
/** How thick the ring stands on the sides the flight does not climb: V-MTN-03's window's half-width. */
const CROWN_RING_MIN = (BASE_SUPPORT.window - 1) / 2;
/** How far in a crown climbing `tiers` tiers stands from the ground it rises out of, on the side the
 *  flight climbs. */
const crownInset = (tiers: number): number => maxRampRun() * tiers + CROWN_INSET_MARGIN;

/**
 * Gives every plate its tier: the archetype's reading, capped by its ground's support, then relaxed
 * until no neighbours stand more than `PLATE_STEP_MAX` apart (`hub.step` beside the plaza's plate).
 * The plaza's plate stands at `hub.tier`, and the relaxation never goes below the descent from it
 * (`hubFloors`). The relaxation is a shortest path with `PLATE_STEP_MAX` per edge, the only way the
 * cap holds everywhere at once. A plate reads the mean potential over its cells, normalized by the
 * highest plate mean so the asked peak is reachable.
 */
export function assignTiers(
  graph: PlateGraph, field: Float32Array, coast: Int16Array, ask: TierAsk, hub: HubPlate,
): void {
  const { plates, plateOf, W, H } = graph;
  const headrooms = readTiers(plates, field, coast, ask, hub);
  const edges = plateAdjacency(plates, plateOf, W, H);
  const floors = hubFloors(plates.length, edges, hub.id, hub.tier, hub.step);
  for (const plate of plates) plate.tier = Math.max(plate.tier, floors[plate.id]!);
  if (ask.massif) raiseSkirt(plates, edges, headrooms, hub.id);
  for (let pass = 0; pass < plates.length; pass++) {
    let changed = false;
    for (const [a, b] of edges) {
      const ta = plates[a]!.tier, tb = plates[b]!.tier;
      const step = a === hub.id || b === hub.id ? hub.step : PLATE_STEP_MAX;
      if (ta > tb + step) { plates[a]!.tier = Math.max(tb + step, floors[a]!); changed = true; }
      else if (tb > ta + step) { plates[b]!.tier = Math.max(ta + step, floors[b]!); changed = true; }
    }
    if (!changed) break;
  }
}

/** Each plate's own reading of the potential, before the steps between plates are capped: its
 *  `relief` and a first `tier`, with the hub's plate at the hub's tier. Returns the tier each plate's
 *  ground can carry, by plate id. */
function readTiers(
  plates: Plate[], field: Float32Array, coast: Int16Array, ask: TierAsk, hub: HubPlate,
): Map<number, number> {
  const headrooms = new Map<number, number>();
  let top = 0;
  for (const plate of plates) {
    let sum = 0;
    const depths: number[] = [];
    for (const i of plate.cells) {
      sum += field[i]!;
      depths.push(coast[i]!);
    }
    depths.sort((a, b) => a - b);
    // The tier half the plate can carry: a surface whose middle is deep enough stands at it and
    // slopes off at its rim, where the sculptor's own per-cell cap takes over.
    headrooms.set(plate.id, depths.length ? TIER_PER_CELL * depths[depths.length >> 1]! : 0);
    plate.relief = plate.cells.length ? sum / plate.cells.length : 0;
    if (plate.id !== hub.id) top = Math.max(top, plate.relief);
  }
  // Normalize plate means so the requested peak is reachable. The exponent controls how far height
  // spreads down the slope: low richness raises only the top, while high richness terraces it all.
  const gamma = lerpClamped(RELIEF_GAMMA.low, RELIEF_GAMMA.high, ask.richness);
  const scale = ask.massif && top > 0 ? 1 / top : 1;
  for (const plate of plates) {
    const reading = Math.pow(clamp01(plate.relief * scale), gamma);
    plate.tier = Math.min(Math.round(reading * ask.peakTier), headrooms.get(plate.id)!, ELEVATION_MAX);
    if (plate.id === hub.id) plate.tier = hub.tier;
  }
  return headrooms;
}

/**
 * The least tier each plate may stand at: the hub's own tier on the plaza's plate, `hubStep` below
 * it on the plates beside it and `PLATE_STEP_MAX` lower per plate further out, never below zero.
 * Neighbouring floors differ by at most the step their edge allows, so relaxing toward them keeps
 * every step legal.
 */
function hubFloors(
  count: number, edges: readonly [number, number][], hubPlateId: number, hubTier: number, hubStep: number,
): Int8Array {
  const floors = new Int8Array(count);
  if (hubTier <= 0 || hubPlateId < 0 || hubPlateId >= count) return floors;
  floors[hubPlateId] = hubTier;
  const queue = [hubPlateId];
  for (let head = 0; head < queue.length; head++) {
    const at = queue[head]!;
    const next = at === hubPlateId ? hubTier - hubStep : floors[at]! - PLATE_STEP_MAX;
    if (next <= 0) continue;
    for (const [a, b] of edges) {
      const to = a === at ? b : b === at ? a : -1;
      if (to < 0 || to === hubPlateId || floors[to]! >= next) continue;
      floors[to] = next;
      queue.push(to);
    }
  }
  return floors;
}

/**
 * The mass has a skirt: the plates between the plaza and the summit climb toward it. Read plate by
 * plate, a massif stands beside relief-floor ground and the relaxation drops it to a knoll; reading
 * the summit's claim backward over the plate graph gives each plate at least the height the summit
 * needs, capped by what its ground supports. The plaza keeps its tier, so this never raises the hub.
 */
function raiseSkirt(
  plates: Plate[], edges: readonly [number, number][], headrooms: ReadonlyMap<number, number>,
  hubPlateId: number,
): void {
  const summit = plates.reduce((best, p) => (p.tier > best.tier ? p : best), plates[0]!);
  if (!summit || summit.tier <= 0) return;
  const want = new Map<number, number>([[summit.id, summit.tier]]);
  const queue = [summit.id];
  for (let head = 0; head < queue.length; head++) {
    const at = queue[head]!;
    const next = want.get(at)! - PLATE_STEP_MAX;
    if (next <= 0) continue;
    for (const [a, b] of edges) {
      for (const [from, to] of [[a, b], [b, a]] as const) {
        if (from !== at || to === hubPlateId) continue;
        if ((want.get(to) ?? -1) >= next) continue;
        want.set(to, next);
        queue.push(to);
      }
    }
  }
  for (const plate of plates) {
    if (plate.id === hubPlateId) continue;
    const asked = want.get(plate.id);
    if (asked === undefined) continue;
    plate.tier = Math.min(Math.max(plate.tier, asked), headrooms.get(plate.id)!, ELEVATION_MAX);
  }
}

/**
 * The summit: nested terraces cut into the tallest ground until the asked peak is reached. Touching
 * plates step at most `PLATE_STEP_MAX`, so the partition alone runs out of height, and the mass is a
 * terraced massif. So the top-tier ground keeps a ring and gives its interior to a new
 * plate a step higher, repeated while height is owed and a terrace still fits. Each crown steps at
 * most `PLATE_STEP_MAX` over its ring, the 3x3 support V-MTN-03 reads, and is a plate like any other
 * to the streets, districts and walk.
 */
export function raiseCrown(
  graph: PlateGraph, coast: Int16Array, peakTier: number, hubPlateId: number, hubAt: { x: number; y: number },
): number {
  const { plates, plateOf, W, H } = graph;
  let hub = hubPlateId;
  for (let step = 0; step < CROWN_STEPS_MAX; step++) {
    const top = plates.reduce((m, p) => Math.max(m, p.tier), 0);
    if (top <= 0 || top >= peakTier) return hub;
    // A crown may stand on everything within V-MTN-03's window of its own tier, whichever plate it
    // belongs to; reading only the top plate leaves no room for a terrace on a narrow mass.
    //
    // How many tiers a crown lifts and how far down its ground may reach trade against each other: a
    // deeper reach is a wider terrace and a longer flight (`maxRampRun()` cells of run per tier).
    // One tier at a time where the ground allows, so crowns stand a few cells in and come out broad,
    // a plateau to walk on; taller lifts are for a mass with no room for a third terrace.
    //
    // Coast headroom is read per cell, so one corner near the shore does not demote the whole
    // terrace; a cell without headroom for the tier is simply not crown ground.
    let cells: number[] = [], tier = 0;
    for (let lift = 1; lift <= Math.min(PLATE_STEP_MAX, peakTier - top) && !cells.length; lift++) {
      const want = top + lift;
      for (let floor = want - PLATE_STEP_MAX; floor <= top; floor++) {
        const support = new Set<number>();
        for (const plate of plates) {
          if (plate.tier < floor) continue;
          for (const i of plate.cells) {
            if (TIER_PER_CELL * coast[i]! < want) continue;
            support.add(i);
          }
        }
        const full = crownInset(want - floor);
        const inner = insetOf(support, { W, H }, Math.min(CROWN_RING_MIN, full), full, hubAt);
        if (inner.length < CROWN_MIN_CELLS) continue;
        if (want < tier || (want === tier && inner.length <= cells.length)) continue;
        cells = inner; tier = want;
      }
    }
    // A step that finds no crown ends the pass: nothing about the plates changed, so the next step
    // would ask the same question of the same ground and be told the same thing. A massif can stop a
    // tier short here: with one tier still owed the lift may only be 1, and every floor it could stand
    // on can erode to zero cells at the inset that lift needs. The mass is thin rather than short, so
    // what closes it is a wider mass and not a taller search.
    if (!cells.length) break;
    const taken = new Set(cells);
    const id = plates.length;
    for (const plate of plates) {
      const kept = plate.cells.filter((i) => !taken.has(i));
      if (kept.length === plate.cells.length) continue;
      plate.cells = kept;
      plate.rect = indexBounds(kept, W);
    }
    for (const i of cells) plateOf[i] = id;
    plates.push({ id, rect: indexBounds(cells, W), cells, tier, relief: 1 });
    // A plate the crown cut in two is two surfaces, and a plate is one: the pieces stand as plates
    // of their own at the same tier, which is legal by construction and true to what the ground is.
    hub = splitDonors(plates, plateOf, W, H, hub);
  }
  return hub;
}

/**
 * The interior of a region of cells: the largest connected piece left after eroding `ring` cells in
 * from everything outside it and `flight` cells in from the boundary facing `toward`. Ascending, or
 * empty. Chebyshev distance, V-MTN-03's support window, keeps the ground under a crown one connected
 * surface and leaves room for a ramp's run on the climbing side. Where `toward` sits on the centroid
 * or its half is empty, every side pays the flight inset.
 */
function insetOf(
  region: ReadonlySet<number>, size: { W: number; H: number }, ring: number,
  flight = ring, toward?: { x: number; y: number },
): number[] {
  const { W, H } = size;
  const seeds: number[] = [];
  for (const i of region) {
    const x = i % W, y = (i / W) | 0;
    for (const [dx, dy] of NEIGHBORS8) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H || !region.has(flatIndex(nx, ny, W))) {
        seeds.push(i);
        break;
      }
    }
  }
  if (seeds.length === 0) return [];
  const distance = stepDistance(seeds, W, H, true);
  const climb = flight > ring && toward ? facingSeeds(seeds, W, region, toward) : null;
  const climbDistance = climb && climb.length ? stepDistance(climb, W, H, true) : null;
  const inside = new Set<number>();
  for (const i of region) {
    if (distance[i]! < (climbDistance ? ring : Math.max(ring, flight))) continue;
    if (climbDistance && climbDistance[i]! < flight) continue;
    inside.add(i);
  }
  // An erosion can break one surface into several; a crown is one terrace, so the largest piece is
  // the crown and the rest stays on the ring it was cut from.
  let best: number[] = [];
  for (const piece of surfacesOf([...inside], W, H)) if (piece.length > best.length) best = piece;
  return best;
}

/** The boundary cells on the `toward` side of the region's centroid: the half of the outline a walk
 *  coming from `toward` would meet, and so the half that has to carry the flight's run. */
function facingSeeds(
  seeds: readonly number[], W: number, region: ReadonlySet<number>,
  toward: { x: number; y: number },
): number[] {
  let cx = 0, cy = 0;
  for (const i of region) { cx += i % W; cy += (i / W) | 0; }
  cx /= region.size; cy /= region.size;
  const ux = toward.x - cx, uy = toward.y - cy;
  const len = Math.hypot(ux, uy);
  if (len < 1) return [];
  return seeds.filter((i) => ((i % W) - cx) * ux + (((i / W) | 0) - cy) * uy > 0);
}
