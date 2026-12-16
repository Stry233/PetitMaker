// The recording's ground palette: k-means over the sampled colours, each centre given its class.
import { makeRng } from '../../../core/base/rng';
import type { PaletteSampler } from './color';
import { SCAN_PROFILE } from '../model/profile';
import { nameSurfaces } from './surfaces';
import { mosaicRaster } from './surface-regions';

const G = SCAN_PROFILE.ground;

/** The recording's ground palette: cluster centres in L*a*b* and each centre's class. */
interface Palette {
  readonly centres: Float64Array;
  readonly classes: Uint8Array;
}

function kmeans(samples: Float32Array, k: number, seed: number, iterations: number): { centres: Float64Array; inertia: number } {
  const n = samples.length / 3;
  const rng = makeRng(seed);
  const centres = new Float64Array(k * 3);
  const dist = new Float64Array(n).fill(Infinity);
  const d2 = (i: number, c: number) => {
    const dl = samples[i * 3]! - centres[c * 3]!;
    const da = samples[i * 3 + 1]! - centres[c * 3 + 1]!;
    const db = samples[i * 3 + 2]! - centres[c * 3 + 2]!;
    return dl * dl + da * da + db * db;
  };
  // k-means++ seeding.
  let pick = rng.int(n);
  for (let c = 0; c < k; c++) {
    centres.set(samples.subarray(pick * 3, pick * 3 + 3), c * 3);
    let total = 0;
    for (let i = 0; i < n; i++) total += dist[i] = Math.min(dist[i]!, d2(i, c));
    if (c + 1 === k) break;
    let t = rng.float() * total;
    pick = n - 1;
    for (let i = 0; i < n; i++) {
      t -= dist[i]!;
      if (t < 0) {
        pick = i;
        break;
      }
    }
  }
  const assign = new Int32Array(n).fill(-1);
  const sums = new Float64Array(k * 3);
  const counts = new Float64Array(k);
  let inertia = 0;
  for (let it = 0; it < iterations; it++) {
    let changed = false;
    inertia = 0;
    sums.fill(0);
    counts.fill(0);
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bd = Infinity;
      for (let c = 0; c < k; c++) {
        const v = d2(i, c);
        if (v < bd) {
          bd = v;
          best = c;
        }
      }
      inertia += bd;
      if (assign[i] !== best) {
        assign[i] = best;
        changed = true;
      }
      counts[best]! += 1;
      sums[best * 3]! += samples[i * 3]!;
      sums[best * 3 + 1]! += samples[i * 3 + 1]!;
      sums[best * 3 + 2]! += samples[i * 3 + 2]!;
    }
    if (!changed) break;
    for (let c = 0; c < k; c++) {
      if (counts[c]! > 0) for (let j = 0; j < 3; j++) centres[c * 3 + j] = sums[c * 3 + j]! / counts[c]!;
    }
  }
  return { centres, inertia };
}

/** Fits the palette to a palette sampler's mosaic (`color.ts:PaletteSampler`): k-means over its
 *  samples, then each cluster named by the mosaic's structure (`surfaces.ts:nameSurfaces`);
 *  deterministic. */
export function fitPalette(sampler: PaletteSampler): Palette {
  const P = G.palette;
  const samples = sampler.samples();
  if (samples.length < P.clusters * 3) throw new Error('too few colour samples for the palette');
  let best: { centres: Float64Array; inertia: number } | null = null;
  for (let r = 0; r < P.restarts; r++) {
    const run = kmeans(samples, P.clusters, P.seed + r, P.iterations);
    if (!best || run.inertia < best.inertia) best = run;
  }
  const centres = best!.centres;
  return { centres, classes: nameSurfaces(centres, mosaicRaster(centres, sampler)) };
}
