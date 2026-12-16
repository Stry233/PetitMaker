/**
 * Plans the planet's coarse terrace mass before streets and places are assigned. Every buildable
 * cell belongs to one 4-connected, single-tier plate. The seeded archetype chooses an axis relative
 * to the plaza plate, which stands at the anchor's own ground; adjacent tiers and coast-facing
 * heights are capped to satisfy the terrain support rules. Pure and deterministic for
 * `(seed, template, richness)` so it can run in a worker.
 */
import { rectsBounds, type Rect } from '../../../../core/grid/rect';
import { DIRECTIONS } from '../../../../core/grid/directions';
import { makeRng, type Rng, mix, weightedIndex } from '../../../../core/base/rng';
import { clamp, clamp01, lerpClamped } from '../../../../core/base/math';
import type { DesignInput } from '../types';
import { anchorTier, coastDistance, landBox, landCentroid, landMask, hubCentre, hubRect } from '../planet';
import { directionOf, type Direction, type SeedInfo } from '../types';
import { BASE_SUPPORT, ELEVATION_MAX } from '../../../../core/game/profile';
import { type Plate, cutPlates, nearestPlateTo, plateTarget } from './plates';
import { potentialField, type CompositionArchetype } from './potential-field';
import { PLATE_STEP_MAX, assignTiers, raiseCrown, type PlateGraph } from './plate-tiers';
import { HUB_STEP_MAX, claimApron } from './hub-apron';

// --- what a composition is -----------------------------------------------------------------------

/** The coarse structure of one map: the archetype, its axis, and the plates that tile the planet. */
export interface CompositionPlan {
  seedInfo: SeedInfo;
  archetype: CompositionArchetype;
  /** The direction the ground rises toward, measured from the plaza. */
  axis: Direction;
  /** The corner archetype's second side; absent otherwise. */
  crossAxis?: Direction;
  /** The tallest tier this composition asks for. */
  peakTier: number;
  plates: Plate[];
  /** The plate the plaza stands on, at the anchor's own tier (`anchorTier`): the one every other
   *  tier is measured against. */
  hubPlateId: number;
  /** Tier-weighted centroid of the plan's mass, in macro cells. The plaza hub where nothing rises. */
  massCentroid: { x: number; y: number };
  /** Plate id per cell, -1 off the buildable planet. */
  plateOf: Int16Array;
}

/** The composition's high ground: the tier its highest plates stand at and the box they stand in.
 *  A planet with no relief has tier 0 and an empty rect. */
export function compositionPeak(plan: CompositionPlan): { tier: number; rect: Rect } {
  const tier = plan.plates.reduce((m, p) => Math.max(m, p.tier), 0);
  const rect = tier > 0 ? rectsBounds(plan.plates.filter((p) => p.tier === tier).map((p) => p.rect)) : null;
  return { tier, rect: rect ?? { x: 0, y: 0, w: 0, h: 0 } };
}

// --- tunables ------------------------------------------------------------------------------------

/**
 * How much weight each archetype carries at richness 0 and at richness 1.
 *
 * The two ends of this table are a flat garden town with almost no mountain and a terraced planet
 * whose mass piles against one side. So a quiet map is mostly low-relief and a rich one is mostly
 * dramatic, and every archetype keeps a nonzero weight at both ends — a weight of
 * zero is a composition no seed can ever draw.
 */
const ARCHETYPE_WEIGHTS: ReadonlyArray<{ archetype: CompositionArchetype; low: number; high: number }> = [
  { archetype: 'north-wall', low: 0.5, high: 1.0 },
  { archetype: 'east-wall', low: 0.5, high: 1.0 },
  { archetype: 'south-wall', low: 0.5, high: 1.0 },
  { archetype: 'west-wall', low: 0.5, high: 1.0 },
  { archetype: 'corner-highland', low: 0.6, high: 1.4 },
  { archetype: 'rim', low: 0.4, high: 0.9 },
  { archetype: 'distributed-massifs', low: 0.3, high: 1.2 },
  { archetype: 'low-relief', low: 3.2, high: 0.2 },
];

/** The wall archetype for each side, so a side and an id are one fact. */
const WALL_ARCHETYPE: Readonly<Record<Direction, CompositionArchetype>> = {
  north: 'north-wall', east: 'east-wall', south: 'south-wall', west: 'west-wall',
};

/** Extra plates the mass may be cut into beyond the map's own target, at full richness: the rungs of
 *  the staircase. A quiet map has no mass to terrace and spends none of them. */
const MASSIF_PLATES = 8;
/**
 * The asked peak from which a composition builds a terraced massif — a skirt climbing to the summit
 * and the summit's own crowns — rather than letting the plates carry whatever height they read.
 *
 * Under four tiers there is nothing to build one out of: V-MTN-03 has no support to ask for below 4,
 * a plate can stand three tiers above its neighbour unaided, and the quiet end of the richness axis
 * is a flat garden town whose raised corner is scenery. A skirt and crowns on a map asked for two or
 * three tiers leave terraces the streets cannot reach, blocks with no frontage and street ends
 * stopping at a step with nothing beyond it.
 */
export const MASSIF_PEAK_FROM = BASE_SUPPORT.fromLayer;

/** The tallest tier a composition reaches, at richness 0 and 1. */
const PEAK_TIER = { low: 2, high: ELEVATION_MAX } as const;
/** Low-relief remains a broad rise: one tier at minimum richness and four at maximum richness. */
const LOW_RELIEF_PEAK = { low: 1, high: 4 } as const;

/**
 * The potential every buildable cell carries whatever the archetype says, at richness 0 and 1: on
 * a terraced planet the side away from the mass is the bottom terrace, not sea level, which
 * puts the walk above the ground floor. Below richness 1 it rounds away (the flat garden-town
 * reading). Each tier it adds is a step, and a coating needs its 2x2 window at one tier, so this is
 * the highest value at which every seed of both templates still lays a street grid.
 */
const RELIEF_FLOOR = { low: 0, high: 0.22 } as const;
/**
 * How far inland the floor takes to reach its full value, in cells.
 *
 * The shore keeps the ground it starts at, so a planet is not a plateau with a cliff all the way
 * round its coast — and the ramp is what spreads the pavement over several levels rather than
 * standing all of it on one bottom terrace: at eight cells the walk climbed to one high floor and
 * read 1.18 bits of elevation entropy, at twenty-four it grades over three or four levels and reads
 * 1.58. The longer foot is also what keeps each band wide enough to be paved.
 */
const FLOOR_FOOT = 24;
/** How far the mass centroid must stand from the plaza before it names a direction, in cells. Under
 *  it the composition is radial or flat and the archetype's own axis stands. */
export const MASS_OFFSET_MIN = 4;

// --- entry point ---------------------------------------------------------------------------------

/** The coarse structure of one map: which archetype, which axis, and the plates that tile it. */
export function planComposition(
  { seed, template, richness, maxElevation: maxTier = ELEVATION_MAX, land = landMask(template) }:
    DesignInput & { land?: Uint8Array },
): CompositionPlan {
  const r = clamp01(richness);
  // The archetype is the first draw off the stream, and mulberry32 answers neighbouring seeds with
  // neighbouring first floats — a batch of seeds counting up would take the same archetype most of
  // the time. Avalanching the seed first is what makes the choice vary across a batch.
  const rng = makeRng(mix(seed, 0x51a7c0de));
  const W = template.width, H = template.height;
  const box = landBox(land, W, H);
  const hub = hubCentre(template);

  const choice = chooseArchetype(rng, r);
  const coast = coastDistance(land, W, H);
  // The map's own ceiling is applied here and nowhere later: clamping the tiers after the streets
  // were planned on them would leave a flight with no step to climb.
  const ceiling = clamp(Math.round(maxTier), 1, ELEVATION_MAX);
  const peakTier = choice.archetype === 'low-relief'
    ? clamp(Math.round(lerpClamped(LOW_RELIEF_PEAK.low, LOW_RELIEF_PEAK.high, r)), 1, ceiling)
    : clamp(Math.round(lerpClamped(PEAK_TIER.low, PEAK_TIER.high, r)), 1, ceiling);
  const field = potentialField({ archetype: choice.archetype, axis: choice.axis, crossAxis: choice.crossAxis, land, W, H, hub, coast, rng });
  // The side away from the mass is the bottom terrace, not sea level: a terraced planet's far quarters
  // read mean elevation 1.5 and only a sixth of it stands at ground level.
  // Per cell and off the coast distance, so the shore keeps the ground it starts at and
  // a planet is not a plateau with a cliff all the way round it.
  const floor = lerpClamped(RELIEF_FLOOR.low, RELIEF_FLOOR.high, r);
  for (let i = 0; i < field.length; i++) {
    if (!land[i]) continue;
    const here = floor * clamp01(coast[i]! / FLOOR_FOOT);
    if (field[i]! < here) field[i] = here;
  }

  // The cut reads the potential, which is why the field is drawn first: the town is cut into blocks
  // and the mass into terraces, and the two want different sizes.
  // The massif is built only where one was asked for: the finer cut on the mass, the skirt that
  // climbs to the summit and the summit's own crowns are all one decision, and below `MASSIF_PEAK_FROM`
  // the answer is no. What is left is the plates' own reading of the archetype, which is the flat
  // garden town this axis starts from.
  const massif = peakTier >= MASSIF_PEAK_FROM;
  const plates = cutPlates(land, W, H, {
    box, target: plateTarget(rng, r), salt: mix(seed, 0x7f4a7c15), field,
    massifPlates: massif ? Math.round(lerpClamped(0, MASSIF_PLATES, r)) : 0,
  });
  const plateOf = new Int16Array(W * H).fill(-1);
  for (const p of plates) for (const i of p.cells) plateOf[i] = p.id;

  const hubArea = hubRect(template);
  let hubPlateId = claimApron(plates, plateOf, { W, H }, hubArea, nearestPlateTo(plates, plateOf, W, H, hub));
  const graph: PlateGraph = { plates, plateOf, W, H };
  assignTiers(graph, field, coast, { peakTier, richness: r, massif }, {
    id: hubPlateId,
    tier: Math.min(anchorTier(template), ceiling),
    step: hubArea.w > 0 && hubArea.h > 0 ? HUB_STEP_MAX : PLATE_STEP_MAX,
  });
  // The cut can only climb three tiers per plate it is deep, so the summit's own terraces are what
  // carries the last of the asked height. They are plates like any other, so every later stage — the
  // streets and their flights, the districts, the walk's own destination — reads them for free.
  if (massif) hubPlateId = raiseCrown(graph, coast, peakTier, hubPlateId, hub);

  const massCentroid = massCentroidOf(plates, W, hub, hubPlateId);
  const axis = resolveAxis(choice, massCentroid, landCentroid(land, W));

  return {
    seedInfo: { seed, richness: r, templateId: template.id },
    archetype: choice.archetype, axis, crossAxis: choice.crossAxis,
    peakTier, plates, hubPlateId, massCentroid, plateOf,
  };
}

// --- the archetype -------------------------------------------------------------------------------

interface ArchetypeChoice { archetype: CompositionArchetype; axis: Direction; crossAxis?: Direction }

/** Draws the archetype against the richness-scaled weights, then the side or corner it faces. A
 *  wall's side is its id; every other archetype takes a seeded axis, which `resolveAxis` may replace
 *  with the direction its own mass ended up in. */
function chooseArchetype(rng: Rng, richness: number): ArchetypeChoice {
  const r = clamp01(richness);
  const index = weightedIndex(rng, ARCHETYPE_WEIGHTS.map((w) => Math.max(0, lerpClamped(w.low, w.high, r))));
  const archetype = ARCHETYPE_WEIGHTS[index]!.archetype;
  const side = DIRECTIONS[rng.int(DIRECTIONS.length)]!;
  if (archetype === 'corner-highland') {
    const cross = side === 'north' || side === 'south'
      ? (rng.float() < 0.5 ? 'east' : 'west')
      : (rng.float() < 0.5 ? 'north' : 'south');
    return { archetype, axis: side, crossAxis: cross };
  }
  for (const dir of DIRECTIONS) if (WALL_ARCHETYPE[dir] === archetype) return { archetype, axis: dir };
  return { archetype, axis: side };
}

/** The direction the finished mass actually sits in, which is what a later stage measures against.
 *  A wall or a corner keeps the side it was drawn with; a radial or flat composition takes the
 *  direction of its own mass centroid, and its seeded side only where that centroid says nothing.
 *  Measured against the planet's centre of area, not the plaza: neither template's plaza stands at
 *  the middle of its land, so a plaza-relative reading would lean every map the same way. */
function resolveAxis(choice: ArchetypeChoice, mass: { x: number; y: number }, centre: { x: number; y: number }): Direction {
  if (choice.archetype !== 'rim' && choice.archetype !== 'distributed-massifs' && choice.archetype !== 'low-relief') {
    return choice.axis;
  }
  return directionOf(mass.x - centre.x, mass.y - centre.y, MASS_OFFSET_MIN) ?? choice.axis;
}

/** Tier-weighted centroid of the plates other than the plaza's own: where a reader would say the
 *  map's mass sits. */
function massCentroidOf(
  plates: readonly Plate[], W: number, hub: { x: number; y: number }, hubPlateId: number,
): { x: number; y: number } {
  let weight = 0, sx = 0, sy = 0;
  for (const plate of plates) {
    if (plate.tier <= 0 || plate.id === hubPlateId) continue;
    for (const i of plate.cells) {
      weight += plate.tier;
      sx += plate.tier * (i % W);
      sy += plate.tier * ((i / W) | 0);
    }
  }
  return weight > 0 ? { x: sx / weight, y: sy / weight } : { x: hub.x, y: hub.y };
}
