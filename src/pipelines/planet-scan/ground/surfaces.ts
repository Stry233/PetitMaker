import { stepDistance } from '../../../core/grid/cell-sets';
import { GRASS, SAND, SEA } from './color';
import { SCAN_PROFILE } from '../model/profile';
import { labDistance, labelRegions, outFrom, outsideOf, regionsOf, type SurfaceRaster } from './surface-regions';
import { mooredDecks, objectClasses, objectRuns } from './surface-objects';

// The ground's surfaces read by where they lie, never by their colours' values, so a planet drawn
// in other colours reads the same. The sea surrounds the scan, grass fills the planet's interior and
// the sand rim always lies between them, and the boundaries between the three surfaces are the clear
// ones: the sea's shades blend into one another and the grass carries decals, while the coast and the
// grass edge are steps. So a raster of the ground is cut into regions (connected runs of one palette
// cluster that no clear colour edge crosses, specks merged into the neighbour they share most edge
// with), and the regions take ordered labels (grass, sand, sea) by a minimum cut whose cost is low
// across steep colour steps: the outside is sea, the deep interior grass, and sea never borders grass.
// The palette's clusters are named by where their pixels lie (`nameSurfaces`, the pass 1 palette); the
// finished evidence reads each region's own class instead (`readRegions`), since one cluster may hold
// two surfaces' colours apart from each other, and its votes from the regions (`surfaceVotes`).

const S = SCAN_PROFILE.ground.surfaces;

/** The share entry, after the sea, sand and grass ones, of a cluster's weight on the sand within
 *  `S.edge` cells of the grass. */
const NEAR_GRASS = 3;

/** The surfaces a raster's clusters lie on: per cluster its weight in sea, sand and grass regions and
 *  in the sand at the grass edge. */
function placeClusters(k: number, raster: SurfaceRaster): number[][] {
  const share = Array.from({ length: k }, () => [0, 0, 0, 0]);
  const n = raster.w * raster.h;
  const surface = new Int8Array(n).fill(-1);
  if (n === 0) return share;
  const { outside, edge } = outsideOf(raster);
  const regions = regionsOf(raster, edge);
  if (regions.count === 0) return share;
  const labels = labelRegions(raster, outside, regions, k);
  const grass: number[] = [];
  for (let i = 0; i < n; i++) {
    const g = regions.of[i]!;
    if (g < 0) continue;
    surface[i] = labels[g]!;
    if (surface[i] === GRASS) grass.push(i);
  }
  const toGrass = stepDistance(grass, raster.w, raster.h);
  const near = S.edge * Math.sqrt(raster.perCell);
  const { vote } = raster;
  for (let i = 0; i < n; i++) {
    const l = surface[i]!;
    if (l < 0) continue;
    const at = l === SAND && toGrass[i]! <= near ? [l, NEAR_GRASS] : [l];
    for (const q of at) {
      if (!vote) { share[raster.label[i]!]![q]! += 1; continue; }
      for (let c = 0; c < k; c++) share[c]![q]! += vote(c, i);
    }
  }
  return share;
}

/**
 * Each cluster's class from where its pixels lie on `raster` (`centres` L*a*b*, three values a
 * centre). Water's colour (making up `S.seaPart` of the open sea, or `S.seaShare` of it at sea and
 * under `S.sandShare` on sand: shallows, and grass under a light that tints it alike) is sea, since
 * the inland water rule later reads its enclosed part as grass, while grass named sea out at sea
 * would stay wrong. Any other colour is sand unless under `S.offGrass` of it lies off the grass (a
 * blend of sand and grass may lie on the sand within `S.edge` cells of it): grass votes past the
 * sand rim would draw grass the game cannot have. A colour on the sea or the grass far nearer the
 * sand's main cluster (`S.paving`) is an object there (a deck, paving, roads): sand, so landmarks
 * stand out. A cluster no pixel weighs for takes the nearest surface's. Deterministic.
 */
export function nameSurfaces(centres: Float64Array, raster: SurfaceRaster): Uint8Array {
  const k = centres.length / 3;
  const share = placeClusters(k, raster);
  const classes = new Uint8Array(k).fill(SAND);
  const main = (cls: number) => {
    let best = 0;
    for (let c = 1; c < k; c++) if (share[c]![cls]! > share[best]![cls]!) best = c;
    return best;
  };
  const sea = main(SEA);
  const sand = main(SAND);
  const grass = main(GRASS);
  const dist = (a: number, b: number) =>
    Math.hypot(centres[a * 3]! - centres[b * 3]!, centres[a * 3 + 1]! - centres[b * 3 + 1]!, centres[a * 3 + 2]! - centres[b * 3 + 2]!);
  let open = 0;
  for (let c = 0; c < k; c++) open += share[c]![SEA]!;
  /** Whether a colour lies between the sand's main cluster and the grass's, within `S.blend` of
   *  their distance off the line joining them. */
  const blend = (c: number) => {
    const u = [0, 1, 2].map((j) => centres[grass * 3 + j]! - centres[sand * 3 + j]!);
    const d = [0, 1, 2].map((j) => centres[c * 3 + j]! - centres[sand * 3 + j]!);
    const span = u[0]! ** 2 + u[1]! ** 2 + u[2]! ** 2;
    const t = (d[0]! * u[0]! + d[1]! * u[1]! + d[2]! * u[2]!) / span;
    return span > 0 && t > 0 && t < 1 && Math.hypot(d[0]! - t * u[0]!, d[1]! - t * u[1]!, d[2]! - t * u[2]!) < S.blend * Math.sqrt(span);
  };
  for (let c = 0; c < k; c++) {
    const [s, a, g, edge] = share[c]! as [number, number, number, number];
    const all = s + a + g;
    if (!(all > 0)) {
      const d = [dist(c, sea), dist(c, sand), dist(c, grass)];
      classes[c] = d[0]! <= d[1]! && d[0]! <= d[2]! ? SEA : d[1]! <= d[2]! ? SAND : GRASS;
    } else if (s >= S.seaPart * open || (s >= S.seaShare * all && a < S.sandShare * all)) {
      classes[c] = c !== sea && dist(c, sand) < S.paving * dist(c, sea) ? SAND : SEA;
    } else {
      const off = s + a - (blend(c) ? edge : 0);
      classes[c] = off >= S.offGrass * all || (c !== grass && dist(c, sand) < S.paving * dist(c, grass)) ? SAND : GRASS;
    }
  }
  return classes;
}

/** The ground a raster's regions read: each pixel's surface and the class its region's colour
 *  stands for there; -1 where unseen. */
interface GroundRegions {
  readonly surface: Int8Array;
  readonly look: Int8Array;
}

/**
 * The surfaces the regions lie on (`labelRegions`) and the class each point's colour reads as there:
 * its surface's, but an object, read on finer runs (`S.objectSplit`), reads as what it is. On the
 * grass, a run it encloses or a small one in a colour nearer the sand's (paving, a build) is sand,
 * one nearer the sea's (a pond, which the inland water rule reads as grass) sea, and so is a speck
 * of another cluster the grass took in; on the sand, water the open sea does not reach is sea; on
 * the sea, a run in a deck's colour (`deckLike`) is sand, and decks the cut gave the beach go back
 * to the sea (`mooredDecks`). So a cluster holding two surfaces' colours apart from each other, a
 * lit lawn and the shallows, reads as each where it lies. Deterministic.
 */
export function readRegions(raster: SurfaceRaster): GroundRegions {
  const n = raster.w * raster.h;
  const surface = new Int8Array(n).fill(-1);
  const look = new Int8Array(n).fill(-1);
  let k = 0;
  for (let i = 0; i < n; i++) k = Math.max(k, raster.label[i]! + 1);
  if (k === 0) return { surface, look };
  const { outside, edge } = outsideOf(raster);
  const coarse = regionsOf(raster, edge);
  if (coarse.count === 0) return { surface, look };
  const coarseLabels = labelRegions(raster, outside, coarse, k);
  const fine = objectRuns(raster, edge, coarse, coarseLabels);
  const lying = fine.labels.slice();
  mooredDecks(fine);
  const cls = objectClasses(fine);
  const { of, main, colour } = fine;
  const pixel = (i: number, to: number) => (to < 0 ? Infinity : Math.hypot(
    raster.lab[i * 3]! - colour[to * 3]!, raster.lab[i * 3 + 1]! - colour[to * 3 + 1]!, raster.lab[i * 3 + 2]! - colour[to * 3 + 2]!));
  // A pixel lies where the coarse cut put it, unless a deck moored at the beach went back to the sea;
  // it reads as its object's class where its finer run is an object, else as where it lies. A speck
  // of another cluster the grass took in (a build's or a paving stripe's pixels) keeps the class its
  // own colour reads as on the grass.
  for (let i = 0; i < n; i++) {
    const g = of[i]!;
    if (g < 0) continue;
    const lies = coarseLabels[coarse.of[i]!]!;
    const label = fine.labels[g]!;
    surface[i] = lies !== SEA && label === SEA && lying[g] !== SEA ? SEA : lies;
    look[i] = cls[g] !== label ? cls[g]! : surface[i]!;
    if (label === GRASS && cls[g] === GRASS && raster.label[i] !== fine.regions.cluster[g]) {
      const grass = pixel(i, main[GRASS]!);
      if (pixel(i, main[SAND]!) < S.paving * grass) look[i] = SAND;
      else if (pixel(i, main[SEA]!) < S.water * grass) look[i] = SEA;
    }
  }
  return { surface, look };
}

/** Votes per pixel: sea and grass shares, and the share of an object standing on the sea. */
interface SurfaceVotes {
  readonly sea: Float32Array;
  readonly grass: Float32Array;
  /** Where a region in another surface's colour stands on the sea (a deck): the sea votes read it as
   *  the sea it stands on, and the landmark search reads it here. */
  readonly seaObject: Float32Array;
}

/**
 * Each pixel's votes from the regions (`readRegions`): its region's class, an object on the sea
 * voting the sea it stands on, and where the pixels `S.blendReach` cells out on either side vote two
 * classes (along the axis or diagonal whose two such pixels differ most in colour), the share of the
 * way its colour lies from one's colour to the other's: the blur and the foam the camera draws across
 * an edge, read the same in any palette. Pixels `fill` marks that the raster did not see take the
 * nearest seen pixel's class; the rest read as all sea and no grass.
 */
export function surfaceVotes(raster: SurfaceRaster, regions: GroundRegions, fill: Uint8Array): SurfaceVotes {
  const { w, lab } = raster;
  const n = w * raster.h;
  const { surface, look } = regions;
  const cls = Int8Array.from(look, (c, i) => (surface[i] === SEA ? SEA : c));
  const sea = new Float32Array(n).fill(1);
  const grass = new Float32Array(n);
  const seaObject = new Float32Array(n);
  const reach = Math.max(1, Math.round(S.blendReach * Math.sqrt(raster.perCell)));
  const at = (c: number) => [c === SEA ? 1 : 0, c === GRASS ? 1 : 0] as const;
  for (let i = 0; i < n; i++) {
    const c = cls[i]!;
    if (c < 0) continue;
    if (surface[i] === SEA && look[i] !== SEA) seaObject[i] = 1;
    let best = 0;
    let bp = -1;
    let bq = -1;
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]] as const) {
      const p = outFrom(raster, i, -dx, -dy, reach);
      const q = outFrom(raster, i, dx, dy, reach);
      if (cls[p] === cls[q]) continue;
      const step = labDistance(lab, p, q);
      if (step > best) { best = step; bp = p; bq = q; }
    }
    if (bp < 0) {
      [sea[i], grass[i]] = at(c);
      continue;
    }
    let along = 0;
    for (let q = 0; q < 3; q++) along += (lab[i * 3 + q]! - lab[bp * 3 + q]!) * (lab[bq * 3 + q]! - lab[bp * 3 + q]!);
    const t = Math.min(1, Math.max(0, along / (best * best)));
    const [sp, gp] = at(cls[bp]!);
    const [sq, gq] = at(cls[bq]!);
    sea[i] = (1 - t) * sp + t * sq;
    grass[i] = (1 - t) * gp + t * gq;
  }
  // The pixels the raster left out take the class of the nearest one it read, ring by ring.
  const from = Int32Array.from({ length: n }, (_, i) => (cls[i]! >= 0 ? i : -1));
  let frontier: number[] = [];
  for (let i = 0; i < n; i++) if (from[i]! >= 0) frontier.push(i);
  while (frontier.length > 0) {
    const next: number[] = [];
    for (const i of frontier) {
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x + 1 < w ? i + 1 : -1, i >= w ? i - w : -1, i + w < n ? i + w : -1]) {
        if (j < 0 || from[j]! >= 0 || !fill[j]) continue;
        from[j] = from[i]!;
        [sea[j], grass[j]] = at(cls[from[i]!]!);
        next.push(j);
      }
    }
    frontier = next;
  }
  return { sea, grass, seaObject };
}
