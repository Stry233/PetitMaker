// The water the open sea does not reach: bodies large enough to be a lake are read as grass, and
// each cell's share of a sample-point plane over its inner area.
import { areaWeights, type CellEvidence } from './evidence';
import { SCAN_PROFILE } from '../model/profile';
import { componentsTouching, dilate, erode, fillHoles } from './raster';

const G = SCAN_PROFILE.ground;

/** The water the open sea does not reach (`inlandWater`). */
interface InlandWater {
  /** The evidence with the water of every body at least `G.waterBody` cells across read as grass. */
  readonly evidence: CellEvidence;
  /** Per sample point, the sea vote `evidence` reads as grass. */
  readonly moved: Float32Array;
}

/** Each cell's share of a sample-point plane over its inner area (`SCAN_PROFILE.evidence.inner`). */
export function innerShare(ev: CellEvidence, plane: Float32Array): Float32Array {
  const { cols, rows } = ev.grid;
  const s = ev.sub;
  const width = ev.points.width;
  const inner = areaWeights(s, SCAN_PROFILE.evidence.inner);
  const out = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let v = 0, cnt = 0;
      for (let j = 0; j < s; j++) {
        for (let i = 0; i < s; i++) {
          const a = inner[i]! * inner[j]!;
          v += a * plane[(r * s + j) * width + c * s + i]!;
          cnt += a;
        }
      }
      out[r * cols + c] = v / cnt;
    }
  }
  return out;
}

/**
 * The water the open sea does not reach: seen sample points that vote sea, cut off from the
 * evidence's border by points that do not. The game draws a sand rim between grass and the sea all
 * round (`PLANET_PROFILE.shoreRadius`) and lays water only on grass, so such water is never the sea,
 * whatever its colour. A body with cells that are water over more than `waterVote` of their inner
 * area, at least `G.waterBody` cells across, is read as grass with the cells round them: a pond, or
 * grass whose lighting moves it into the sea's colours, which would otherwise take the coast inland.
 * A narrower one keeps its vote: it is as often a raised top's face drawn dark over the beach as
 * over its own grass, and the land rule reads it as before.
 */
export function inlandWater(ev: CellEvidence): InlandWater {
  const { width, height, sea, grass, weight } = ev.points;
  const n = width * height;
  const dry = new Uint8Array(n);
  for (let p = 0; p < n; p++) dry[p] = sea[p]! > G.vote ? 0 : 1;
  const closed = fillHoles(dry, width, height);
  const cut = new Float32Array(n);
  for (let p = 0; p < n; p++) if (closed[p] && !dry[p] && weight[p]! > 0) cut[p] = sea[p]!;
  const { cols, rows } = ev.grid;
  const s = ev.sub;
  const share = innerShare(ev, cut);
  const watery = new Uint8Array(cols * rows);
  for (let i = 0; i < watery.length; i++) watery[i] = share[i]! > G.waterVote ? 1 : 0;
  const core = erode(watery, cols, rows, (G.waterBody - 1) / 2);
  const bodies = dilate(componentsTouching(watery, core, cols, rows, false), cols, rows, 1);
  const moved = new Float32Array(n);
  const openSea = sea.slice();
  const onGrass = grass.slice();
  for (let p = 0; p < n; p++) {
    const x = p % width;
    if (!cut[p] || !bodies[Math.floor((p - x) / width / s) * cols + Math.floor(x / s)]) continue;
    moved[p] = sea[p]!;
    onGrass[p] = grass[p]! + sea[p]!;
    openSea[p] = 0;
  }
  return { evidence: { ...ev, points: { ...ev.points, sea: openSea, grass: onGrass } }, moved };
}
