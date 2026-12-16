/**
 * Map quality analyzer for the agent's evaluate_map tool: grades the current
 * map on the dimensions the procedural generator treats as design quality
 * (mirrors the probes in designer/pipeline.test.ts). Pure reads, no commands and
 * no mutation. Every dimension is measured by the map readings in `tools/reading`, which the
 * generator shares; this file holds only what the assistant makes of a measurement: the 0-10
 * score and the actionable hints for the LLM.
 */
import type { GridState } from '../../../core/model/types';
import {
  cliffEdges, groundLayers, homeKinds, homesNearRoad, packedHomes, plantingClusters, plantingSpread,
  pressedAgainstLocked, readMap, walkingGround, waterLevels, type MapMasks,
} from '../../../tools/reading';
import { BUILDABLE_ZONES } from './game-terms';

interface QualityDimension { score: number; hints: string[] }
export interface QualityReport {
  connectivity: QualityDimension;
  terrainInterest: QualityDimension;
  water: QualityDimension;
  buildings: QualityDimension;
  decoration: QualityDimension;
  roads: QualityDimension;
  silhouette: QualityDimension;
}

const clamp10 = (n: number) => Math.max(0, Math.min(10, Math.round(n)));

interface SpeckleFinding { rect: string; n: number; why: string }

/**
 * The planting clusters that read as noise (scattered with no row, grid or solid fill, species-mixed,
 * an elongated flower band, or a lone flower dot), each named as a rect to clear or replant as one
 * bed. Region tokens show occupancy, not disorder, so the find_speckle sweep and the evaluator's
 * decoration grade both read this detector.
 */
export function speckleFindings(state: GridState): { findings: SpeckleFinding[]; plantCount: number } {
  const { clusters, plants } = plantingClusters(state);
  const findings: SpeckleFinding[] = [];
  for (const c of clusters) {
    const { x1, y1, x2, y2 } = c;
    if (c.count < 4) {
      // A lone, paired or tripled tree is a specimen moment; flowers that small are strays — a
      // flower reads as part of a bed or ribbon, and a detached pink pair floats as noise.
      if (c.groundcover > 0) {
        findings.push({
          rect: c.count === 1 ? `(${x1},${y1})` : `(${x1},${y1})-(${x2},${y2})`,
          n: c.count,
          why: c.count === 1
            ? 'a lone flower dot — a specimen is a tree; give it a bed or remove it'
            : `${c.count} stray dot(s) with no parent bed — fold them into a bed or ribbon, or remove them`,
        });
      }
      continue;
    }
    const w = x2 - x1 + 1, h = y2 - y1 + 1;
    const area = w * h;
    const solid = c.count / area >= 0.5;
    const oneLine = x1 === x2 || y1 === y2;
    // A lattice: some pitch 2-3 puts every member on its grid points.
    const ordered = solid || oneLine || c.lattice;
    // Two species is legal as a grain (one dominant, a sparse accent); interleaved near-parity
    // reads as confetti in both dialects, and three or more always does.
    const minority = c.count - c.commonest;
    const mixed = c.species > 2 || (c.species === 2 && c.count >= 8 && minority / c.count >= 0.35);
    // An elongated flower band wider than a ribbon is a fill even when it is perfectly solid:
    // edging is 1-2 cells wide on the built-in planets, and a 4-cell-thick bank strip reads as painted
    // ground. A broad panel (a flower field) is a legitimate block, so only bands 3x as long as
    // they are wide count.
    const allFlora = c.groundcover === c.count;
    const wideBed = solid && allFlora && isBroadBand(w, h);
    // A lattice the size of a district is wallpaper, not an orchard: the reference bounds an
    // orchard to one court (~6x8) beside the homes it belongs to.
    const wallpaper = c.lattice && !allFlora && area >= 300;
    if (ordered && !mixed && !wideBed && !wallpaper) continue;
    const why = [
      ...(!ordered ? ['scattered (no fill, row or lattice)'] : []),
      ...(mixed ? [c.species > 2 ? `${c.species} species mixed` : 'two species interleaved near-parity'] : []),
      ...(wideBed ? [`a ${w}x${h} solid flower band — edging is 1-2 cells wide, this reads as a fill`] : []),
      ...(wallpaper ? [`a ${w}x${h} orchard lattice blankets the district — the reference bounds an orchard to a court (~6x8); keep 2-3 bounded patches and clear the rest`] : []),
    ].join(', ');
    findings.push({ rect: `(${x1},${y1})-(${x2},${y2})`, n: c.count, why });
  }
  findings.sort((a, b) => b.n - a.n);
  return { findings, plantCount: plants };
}

/** A planting rectangle at least three cells thick, twelve long and three times as long as it is
 *  wide: a band that reads as a painted fill rather than edging or a broad bed. */
export function isBroadBand(w: number, h: number): boolean {
  return Math.min(w, h) >= 3 && Math.max(w, h) >= 12 && Math.max(w, h) >= 3 * Math.min(w, h);
}

function connectivity(state: GridState, g: MapMasks): QualityDimension {
  const { land, mainland, cutOffNear } = walkingGround(state, g);
  const cov = land ? mainland / land : 1;
  const hints: string[] = [];
  if (cov < 1) {
    const s = cutOffNear!;
    hints.push(`${land - mainland} walkable cells are cut off from the main landmass (largest isolated piece near (${s.x},${s.y})) -- add a ramp or bridge to join them.`);
  }
  return { score: clamp10(cov * 10), hints };
}

function terrainInterest(g: MapMasks): QualityDimension {
  const { tiers, largestFlat, land } = groundLayers(g);
  const flatRatio = land ? largestFlat / land : 1;
  const hints: string[] = [];
  if (flatRatio > 0.5) hints.push(`Too flat: largest same-elevation expanse is ${Math.round(flatRatio * 100)}% of the land -- break it up with terraces, cliffs, or water.`);
  if (tiers < 2) hints.push(`Only ${tiers} mountain tier(s) in use -- professional maps layer 2-4 elevations.`);
  // Score: variety of tiers counts double; reduces flatness penalty weight to balance.
  return { score: clamp10((1 - flatRatio) * 5 + Math.min(tiers, 3) * 2), hints };
}

function water(state: GridState, g: MapMasks): QualityDimension {
  const { width, height } = state.template;
  const { cells, raised, falls } = waterLevels(state, g);
  const hints: string[] = [];
  let score = 0;
  if (cells === 0) hints.push('No water anywhere -- a river or lake adds life (carve_river, paint_terrain water).');
  else {
    score = 4 + clamp10((cells / (width * height)) * 60) / 4;
    if (raised > 0) {
      score += 3;
      if (falls === 0) {
        hints.push('Elevated water exists but never falls -- chain it down a cliff face into lower water for a waterfall (see the pro-terraforming skill).');
      }
    } else {
      hints.push('All water sits at ground level -- an elevated pool feeding a waterfall reads far more dramatic (see pro-terraforming skill).');
    }
  }
  return { score: clamp10(score), hints };
}

/**
 * Silhouette: edge treatment, the finishing pass an expert never skips.
 * Two deterministic proxies for "reads organic vs raw lego":
 *  - what fraction of trimmable convex cliff corners actually carry a trim
 *    (locked corners -- water banks, waterfall frames -- are excluded);
 *  - the longest dead-straight cliff wall (same elevation, same exposed face).
 */
function silhouette(state: GridState): QualityDimension {
  const { corners, trimmed, longestWall } = cliffEdges(state);
  if (corners === 0 && longestWall < 12) {
    // no cliffs to judge -- neutral, terrainInterest owns the "too flat" complaint
    return { score: 5, hints: [] };
  }
  const trimFrac = corners > 0 ? trimmed / corners : 1;
  const wallPenalty = Math.max(0, Math.min(1, (longestWall - 10) / 20));
  const hints: string[] = [];
  return { score: clamp10(trimFrac * 7 + (1 - wallPenalty) * 3), hints };
}

function buildings(state: GridState): QualityDimension {
  const { kinds, missing } = homeKinds(state);
  const hints: string[] = [];
  if (missing.length) hints.push(`Missing ${missing.length} catalog buildings: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', ...' : ''}.`);
  return { score: clamp10(((kinds - missing.length) / Math.max(kinds, 1)) * 10), hints };
}

function decoration(state: GridState): QualityDimension {
  const { width, height } = state.template;
  const { quarters, total } = plantingSpread(state);
  const hints: string[] = [];
  const target = (width * height) / 80; // ~1 decoration per 80 cells per quadrant
  const names = ['NW', 'NE', 'SW', 'SE'];
  quarters.forEach((n, i) => {
    if (n < target / 4) hints.push(`${names[i]} quadrant is barely decorated (${n} flora/trees) -- plant it in beds, rows or an orchard lattice.`);
  });
  // Noise costs the grade: what the sweep names as speckle is disorder, not decoration.
  const { findings } = speckleFindings(state);
  for (const f of findings.slice(0, 3)) hints.push(`Noisy planting at ${f.rect} (${f.why}) -- clear it or replant as one bed.`);
  // Homes packed wall to wall read as one stamped block: the reference spaces each home with its
  // own composed yard.
  const packed = packedHomes(state);
  if (packed >= 4) {
    hints.push(`${packed} homes stand packed within a cell of each other -- the reference gives every home its own spaced, composed yard; spread them and dress each one.`);
  }
  const noisePenalty = Math.min(4, findings.length) + (packed >= 4 ? 1 : 0);
  // A locked set piece (the plaza) keeps a grass apron on every face; roads may touch it at
  // discrete points, but planting or buildings pressed against its wall smother the icon.
  for (const { x, y, flush } of pressedAgainstLocked(state)) {
    if (flush > 4) {
      hints.push(`${flush} object(s) sit flush against the locked structure at (${x},${y}) -- keep a 1-2 cell ${BUILDABLE_ZONES} apron on ALL its faces; pull planting and buildings back.`);
    }
  }
  return { score: clamp10((Math.min(...quarters) / Math.max(target / 4, 1)) * 6 + Math.min(total / Math.max(target, 1), 1) * 4 - noisePenalty), hints };
}

/** How far from a home's walls, in cells, a road still serves it. */
const ROAD_REACH = 6;

function roads(state: GridState): QualityDimension {
  const { homes, served } = homesNearRoad(state, ROAD_REACH);
  if (homes === 0) return { score: 0, hints: ['No buildings yet, so no road network to judge.'] };
  const frac = served / homes;
  const hints: string[] = [];
  if (frac < 1) hints.push(`${homes - served} of ${homes} buildings have no road within ${ROAD_REACH} cells -- build_road to connect them.`);
  return { score: clamp10(frac * 10), hints };
}

/** The evaluate_map report: every dimension's grade and hints for the current map. */
export function qualityReport(state: GridState): QualityReport {
  const g = readMap(state);
  return {
    connectivity: connectivity(state, g),
    terrainInterest: terrainInterest(g),
    water: water(state, g),
    buildings: buildings(state),
    decoration: decoration(state),
    roads: roads(state),
    silhouette: silhouette(state),
  };
}

const DIMENSIONS = [
  'connectivity', 'terrainInterest', 'water', 'buildings', 'decoration', 'roads', 'silhouette',
] as const satisfies readonly (keyof QualityReport)[];

/** Mean of the dimension scores, one decimal. */
export function overallScore(r: QualityReport): number {
  return Math.round((DIMENSIONS.reduce((s, k) => s + r[k].score, 0) / DIMENSIONS.length) * 10) / 10;
}

/**
 * Full scorecard for evaluate_map. With `prev` (the last report of the same
 * session), each changed dimension shows its trend — the error/feedback signal
 * a controller steers by, not just the absolute level.
 */
export function renderScorecard(r: QualityReport, prev?: QualityReport): string {
  const lines = DIMENSIONS.map((k) => {
    const d = r[k];
    const p = prev?.[k]?.score;
    const trend = p !== undefined && p !== d.score ? ` (was ${p}, ${d.score > p ? 'improved' : 'REGRESSED'})` : '';
    const hint = d.hints.length ? `\n  - ${d.hints.join('\n  - ')}` : '';
    return `${k}: ${d.score}/10${trend}${hint}`;
  });
  const overall = overallScore(r);
  const prevOverall = prev ? overallScore(prev) : undefined;
  const overallLine = `OVERALL: ${overall}/10${prevOverall !== undefined && prevOverall !== overall ? ` (was ${prevOverall})` : ''}`;
  return `MAP QUALITY SCORECARD\n${overallLine}\n${lines.join('\n')}\nWhole-map aesthetic heuristics, not task requirements. Investigate only findings relevant to the requested work; preserve intentional design choices.`;
}
