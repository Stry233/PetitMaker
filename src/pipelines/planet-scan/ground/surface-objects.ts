// The runs of the ground raster that are objects standing on a surface, not the surface itself: read
// per region, with the decks moored on the sea told from the sea's own shades.
import { LANDMARKS } from '../../../core/game/profile';
import { GRASS, SAND, SEA } from './color';
import { SCAN_PROFILE } from '../model/profile';
import { regionsOf, type Regions, type SurfaceRaster } from './surface-regions';

const S = SCAN_PROFILE.ground.surfaces;

/** The largest footprint, in cells, of a landmark standing on the coast: an object on the sea is
 *  never larger. */
const DECK_CELLS = Math.max(0, ...LANDMARKS.filter((l) => l.ground === 'coast').map((l) => l.width * l.height));

/** The finer runs objects are read on, each with the surface most of its pixels lie on, its size and
 *  mean colour, each surface's largest run, the grass's area, and how much of each run's edge
 *  borders another surface. */
interface ObjectRuns {
  readonly regions: Regions;
  readonly of: Int32Array;
  readonly count: number;
  readonly labels: Int8Array;
  readonly size: Float64Array;
  readonly colour: Float64Array;
  readonly main: readonly number[];
  readonly grassArea: number;
  readonly rim: Float64Array;
  readonly off: Float64Array;
  /** The pixels a coast landmark's footprint covers: no object on the sea is larger. */
  readonly deck: number;
  /** The colour distance from the sand's largest run to the water nearest it among the sea's runs
   *  too large to be objects. */
  readonly water: number;
}

export function objectRuns(raster: SurfaceRaster, edge: Uint8Array, coarse: Regions, coarseLabels: Int8Array): ObjectRuns {
  const n = raster.w * raster.h;
  const regions = regionsOf(raster, edge, S.objectSplit);
  const { count, of } = regions;
  const share = new Float64Array(count * 3);
  for (let i = 0; i < n; i++) if (of[i]! >= 0) share[of[i]! * 3 + coarseLabels[coarse.of[i]!]!]! += 1;
  const labels = Int8Array.from({ length: count }, (_, g) => {
    const [a, b, c] = [share[g * 3]!, share[g * 3 + 1]!, share[g * 3 + 2]!];
    return a >= b && a >= c ? SEA : b >= c ? SAND : GRASS;
  });
  const size = new Float64Array(count);
  const colour = new Float64Array(count * 3);
  for (let i = 0; i < n; i++) {
    const g = of[i]!;
    if (g < 0) continue;
    size[g]! += 1;
    for (let q = 0; q < 3; q++) colour[g * 3 + q]! += raster.lab[i * 3 + q]!;
  }
  for (let g = 0; g < count; g++) for (let q = 0; q < 3; q++) colour[g * 3 + q]! /= size[g]!;
  const main = [-1, -1, -1];
  let grassArea = 0;
  for (let g = 0; g < count; g++) {
    const l = labels[g]!;
    if (l === GRASS) grassArea += size[g]!;
    if (main[l]! < 0 || size[g]! > size[main[l]!]!) main[l] = g;
  }
  const rim = new Float64Array(count);
  const off = new Float64Array(count);
  for (const e of regions.pairs.values()) {
    rim[e.a]! += e.n;
    rim[e.b]! += e.n;
    if (labels[e.a] !== labels[e.b]) { off[e.a]! += e.n; off[e.b]! += e.n; }
  }
  const runs = { regions, of, count, labels, size, colour, main, grassArea, rim, off, deck: DECK_CELLS * raster.perCell, water: Infinity };
  let water = Infinity;
  for (let g = 0; g < count; g++) if (labels[g] === SEA && size[g]! > runs.deck) water = Math.min(water, colourDistance(runs, g, main[SAND]!));
  return { ...runs, water };
}

function colourDistance(runs: Pick<ObjectRuns, 'colour'>, g: number, to: number): number {
  const { colour } = runs;
  return to < 0 ? Infinity
    : Math.hypot(colour[g * 3]! - colour[to * 3]!, colour[g * 3 + 1]! - colour[to * 3 + 1]!, colour[g * 3 + 2]! - colour[to * 3 + 2]!);
}

/** Whether a run is in a deck's colour: no larger than a coast landmark, off the grass, standing out
 *  from the beach's colour and nearer the sand than the water is. */
function deckLike(runs: ObjectRuns, g: number): boolean {
  const { main, labels, size } = runs;
  if (g === main[SAND] || g === main[SEA] || labels[g] === GRASS || !(size[g]! <= runs.deck)) return false;
  const d = colourDistance(runs, g, main[SAND]!);
  return d > S.deckApart * runs.water && d < S.deckColour * runs.water;
}

/** Gives a deck the cut gave, in part or whole, to the beach it is moored at back to the sea:
 *  neighbouring runs in a deck's colour, together no larger than a coast landmark, with over
 *  `S.moored` of their edge on the sea. */
export function mooredDecks(runs: ObjectRuns): void {
  const { regions, count, labels, size } = runs;
  const near: number[][] = Array.from({ length: count }, () => []);
  for (const e of regions.pairs.values()) { near[e.a]!.push(e.b); near[e.b]!.push(e.a); }
  const group = new Int32Array(count).fill(-1);
  for (let g0 = 0; g0 < count; g0++) {
    if (group[g0]! >= 0 || !deckLike(runs, g0)) continue;
    const members = [g0];
    group[g0] = g0;
    for (let m = 0; m < members.length; m++) {
      for (const q of near[members[m]!]!) if (group[q]! < 0 && deckLike(runs, q)) { group[q] = g0; members.push(q); }
    }
    let total = 0;
    for (const g of members) total += size[g]!;
    if (!(total <= runs.deck) || !members.some((g) => labels[g] === SAND)) continue;
    let onSea = 0, round = 0;
    for (const g of members) {
      for (const q of near[g]!) {
        if (group[q] === g0) continue;
        const e = regions.pairs.get(Math.min(g, q) * count + Math.max(g, q))!;
        round += e.n;
        if (labels[q] === SEA) onSea += e.n;
      }
    }
    if (onSea > S.moored * round) for (const g of members) labels[g] = SEA;
  }
}

/** Each run's class (`readRegions`): its surface's, or an object's. */
export function objectClasses(runs: ObjectRuns): Int8Array {
  const { regions, count, labels, size, main, rim, off, grassArea } = runs;
  const borders = new Uint8Array(count);
  for (const e of regions.pairs.values()) {
    borders[e.a]! |= 1 << labels[e.b]!;
    borders[e.b]! |= 1 << labels[e.a]!;
  }
  const dist = (g: number, to: number) => colourDistance(runs, g, to);
  const cls = Int8Array.from(labels);
  for (let g = 0; g < count; g++) {
    const l = labels[g]!;
    if (g === main[l]) continue;
    if (l === SAND) {
      // Water the cut gave to the sand where the open sea does not reach: a pond the beach opens onto.
      if (!(borders[g]! & (1 << SEA)) && dist(g, main[SEA]!) < S.water * dist(g, main[SAND]!)) cls[g] = SEA;
    } else if (l === SEA) {
      if (deckLike(runs, g)) cls[g] = SAND;
    } else if (off[g]! <= S.enclosed * rim[g]! || size[g]! < S.object * grassArea) {
      if (dist(g, main[SAND]!) < S.paving * dist(g, main[GRASS]!)) cls[g] = SAND;
      else if (dist(g, main[SEA]!) < S.water * dist(g, main[GRASS]!)) cls[g] = SEA;
    }
  }
  return cls;
}
