// A raster of the ground cut into regions: connected runs of one palette cluster that no clear colour
// edge crosses, specks merged into the neighbour they share most edge with, and the regions given
// their ordered labels (grass, sand, sea) by a minimum cut.
import { median } from '../../../core/base/math';
import { MaxFlow } from './max-flow';
import { labelComponents, stepDistance } from '../../../core/grid/cell-sets';
import { GRASS, SAND, SEA, toLab, type PaletteSampler } from './color';
import { SCAN_PROFILE } from '../model/profile';

const S = SCAN_PROFILE.ground.surfaces;

/** A raster of the ground the clusters are named on. */
export interface SurfaceRaster {
  readonly w: number;
  readonly h: number;
  /** Per pixel the cluster nearest its colour, -1 where nothing was seen. */
  readonly label: Int16Array;
  /** Per pixel its L*a*b*, three values a pixel. */
  readonly lab: Float32Array;
  /** Cluster `c`'s weight at pixel `i`; without it a pixel weighs one for its own cluster. */
  readonly vote?: (c: number, i: number) => number;
  /** Pixels a lattice cell covers. */
  readonly perCell: number;
}

/** The palette mosaic's seen box as a surface raster, each bin labelled by the nearest of `centres`. */
export function mosaicRaster(centres: Float64Array, sampler: PaletteSampler): SurfaceRaster {
  const m = sampler.mosaic;
  const k = centres.length / 3;
  const bx = m.seen.x0 - m.x0;
  const by = m.seen.y0 - m.y0;
  const w = Math.max(0, m.seen.x1 - m.seen.x0);
  const h = Math.max(0, m.seen.y1 - m.seen.y0);
  const label = new Int16Array(w * h).fill(-1);
  const lab = new Float32Array(w * h * 3);
  const one = new Float64Array(3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = ((y + by) * m.cols + x + bx) * 4;
      const wt = m.sums[o + 3]!;
      if (!(wt > sampler.minWeight)) continue;
      const c = (v: number) => Math.min(255, Math.max(0, Math.round(v / wt)));
      toLab(c(m.sums[o]!), c(m.sums[o + 1]!), c(m.sums[o + 2]!), one);
      const i = y * w + x;
      lab.set(one, i * 3);
      label[i] = nearest(one, centres, k);
    }
  }
  const cell = SCAN_PROFILE.cell;
  return { w, h, label, lab, perCell: (cell.width * cell.height) / (m.step * m.step) };
}

function nearest(lab: ArrayLike<number>, centres: Float64Array, k: number): number {
  let best = 0;
  let bd = Infinity;
  for (let q = 0; q < k; q++) {
    const d = (lab[0]! - centres[q * 3]!) ** 2 + (lab[1]! - centres[q * 3 + 1]!) ** 2 + (lab[2]! - centres[q * 3 + 2]!) ** 2;
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}

/** Where the raster meets the outside: unseen pixels connected to its frame, and the seen pixels
 *  beside them or on the frame. */
export function outsideOf(r: SurfaceRaster): { outside: Uint8Array; edge: Uint8Array } {
  const { w, h, label } = r;
  const n = w * h;
  const unseen = new Uint8Array(n);
  for (let i = 0; i < n; i++) unseen[i] = label[i]! < 0 ? 1 : 0;
  const { labels } = labelComponents(unseen, w, h);
  const reach = new Set<number>();
  for (let x = 0; x < w; x++) for (const i of [x, (h - 1) * w + x]) if (labels[i]) reach.add(labels[i]!);
  for (let y = 0; y < h; y++) for (const i of [y * w, y * w + w - 1]) if (labels[i]) reach.add(labels[i]!);
  const outside = new Uint8Array(n);
  for (let i = 0; i < n; i++) outside[i] = labels[i] && reach.has(labels[i]!) ? 1 : 0;
  const edge = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (label[i]! < 0) continue;
    const x = i % w;
    const y = (i - x) / w;
    edge[i] = x === 0 || y === 0 || x === w - 1 || y === h - 1 || outside[i - 1] || outside[i + 1] || outside[i - w] || outside[i + w] ? 1 : 0;
  }
  return { outside, edge };
}

/** The raster's regions: `of` per pixel (-1 where unseen), each region's cluster and edge pixels,
 *  and per pair of neighbouring regions the edge pairs between them and their summed colour step. */
export interface Regions {
  readonly of: Int32Array;
  readonly count: number;
  readonly cluster: Int32Array;
  readonly edge: Float64Array;
  readonly pairs: Map<number, { readonly a: number; readonly b: number; n: number; step: number }>;
}

/** The seen pixel up to `reach` steps from `i` along (dx, dy) in the raster, the farthest one; `i`
 *  when none is. */
export function outFrom(r: SurfaceRaster, i: number, dx: number, dy: number, reach: number): number {
  const { w, h, label } = r;
  const x = i % w;
  const y = (i - x) / w;
  for (let s = reach; s > 0; s--) {
    const nx = x + s * dx;
    const ny = y + s * dy;
    if (nx >= 0 && ny >= 0 && nx < w && ny < h && label[ny * w + nx]! >= 0) return ny * w + nx;
  }
  return i;
}

export function labDistance(lab: Float32Array, i: number, j: number): number {
  return Math.hypot(lab[i * 3]! - lab[j * 3]!, lab[i * 3 + 1]! - lab[j * 3 + 1]!, lab[i * 3 + 2]! - lab[j * 3 + 2]!);
}

/** The pixel up to `reach` steps from `i` along (dx, dy) before the run of `i`'s cluster ends. */
function outWithin(r: SurfaceRaster, i: number, dx: number, dy: number, reach: number): number {
  const { w, h, label } = r;
  const x = i % w;
  const y = (i - x) / w;
  let last = i;
  for (let s = 1; s <= reach; s++) {
    const nx = x + s * dx;
    const ny = y + s * dy;
    if (!(nx >= 0 && ny >= 0 && nx < w && ny < h) || label[ny * w + nx] !== label[i]) break;
    last = ny * w + nx;
  }
  return last;
}

/** Whether neighbouring pixels lie in one run: one cluster, and no step over `split` times the
 *  median step between clusters across them, read up to `S.reach` cells out on either side within
 *  the cluster, so two surfaces one cluster holds stay apart where a clear edge parts them, while a
 *  step to another cluster nearby does not part a run. */
function joinsOf(r: SurfaceRaster, split: number): (i: number, j: number) => boolean {
  const { w, label, lab } = r;
  const n = w * r.h;
  const reach = Math.max(1, Math.round(S.reach * Math.sqrt(r.perCell)));
  const right = new Float32Array(n);
  const down = new Float32Array(n);
  const between: number[] = [];
  for (let i = 0; i < n; i++) {
    if (label[i]! < 0) continue;
    for (const [j, dx, dy, into] of [[i % w + 1 < w ? i + 1 : -1, 1, 0, right], [i + w < n ? i + w : -1, 0, 1, down]] as const) {
      if (j < 0 || label[j]! < 0) continue;
      if (label[j] !== label[i]) between.push(labDistance(lab, outFrom(r, i, -dx, -dy, reach), outFrom(r, j, dx, dy, reach)));
      else into[i] = labDistance(lab, outWithin(r, i, -dx, -dy, reach), outWithin(r, j, dx, dy, reach));
    }
  }
  const clear = between.length > 0 ? split * median(between, 'upper') : Infinity;
  return (i, j) => {
    if (label[i] !== label[j]) return false;
    const [a, b] = i < j ? [i, j] : [j, i];
    return (b === a + 1 ? right[a]! : down[a]!) < clear;
  };
}

export function regionsOf(r: SurfaceRaster, edgeMask: Uint8Array, split: number = S.split): Regions {
  const { w, h, label } = r;
  const n = w * h;
  const seen = new Uint8Array(n);
  for (let i = 0; i < n; i++) seen[i] = label[i]! >= 0 ? 1 : 0;
  const { labels, sizes } = labelComponents(seen, w, h, false, joinsOf(r, split));
  const parts = sizes.length;
  const parent = Int32Array.from({ length: parts }, (_, i) => i);
  const root = (x: number): number => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; }
    return x;
  };
  const size = Float64Array.from(sizes);
  const touching: Map<number, number>[] = Array.from({ length: parts }, () => new Map());
  for (let i = 0; i < n; i++) {
    const a = labels[i]!;
    if (!a) continue;
    const x = i % w;
    for (const j of [x + 1 < w ? i + 1 : -1, i + w < n ? i + w : -1]) {
      const b = j < 0 ? 0 : labels[j]!;
      if (!b || b === a) continue;
      touching[a]!.set(b, (touching[a]!.get(b) ?? 0) + 1);
      touching[b]!.set(a, (touching[b]!.get(a) ?? 0) + 1);
    }
  }
  const colour = new Float64Array(parts * 3);
  for (let i = 0; i < n; i++) {
    const a = labels[i]!;
    if (!a) continue;
    for (let q = 0; q < 3; q++) colour[a * 3 + q]! += r.lab[i * 3 + q]!;
  }
  const merge = (s: number, into: number) => {
    parent[s] = into;
    size[into]! += size[s]!;
    for (let q = 0; q < 3; q++) colour[into * 3 + q]! += colour[s * 3 + q]!;
    const near = touching[into]!;
    near.delete(s);
    for (const [t, c] of touching[s]!) {
      if (t === into) continue;
      near.set(t, (near.get(t) ?? 0) + c);
      const back = touching[t]!;
      back.delete(s);
      back.set(into, (back.get(into) ?? 0) + c);
    }
    touching[s]!.clear();
  };
  // Specks join the neighbour they share the most edge with, the smallest first.
  const speck = S.speck * r.perCell;
  const order = Array.from({ length: parts - 1 }, (_, i) => i + 1).sort((p, q) => size[p]! - size[q]! || p - q);
  for (const s of order) {
    if (root(s) !== s || size[s]! >= speck) continue;
    let best = -1;
    let most = 0;
    for (const [t, c] of touching[s]!) if (c > most || (c === most && t < best)) { most = c; best = t; }
    if (best >= 0) merge(s, best);
  }
  // Ribbons under `S.ribbon` cells thick (twice the area over the edge length), the blends and foam
  // the camera draws along an edge, join the neighbour nearest their mean colour: an edge seen as two
  // half steps is still one edge.
  const ribbon = S.ribbon * Math.sqrt(r.perCell);
  const edgeOf = (s: number) => { let e = 0; for (const c of touching[s]!.values()) e += c; return e; };
  const thin = order.filter((s) => root(s) === s).sort((p, q) => (2 * size[p]!) / Math.max(1, edgeOf(p)) - (2 * size[q]!) / Math.max(1, edgeOf(q)) || p - q);
  for (const s of thin) {
    if (root(s) !== s || 2 * size[s]! >= ribbon * edgeOf(s)) continue;
    let best = -1;
    let near = Infinity;
    for (const t of touching[s]!.keys()) {
      let d = 0;
      for (let q = 0; q < 3; q++) d += (colour[s * 3 + q]! / size[s]! - colour[t * 3 + q]! / size[t]!) ** 2;
      if (d < near || (d === near && t < best)) { near = d; best = t; }
    }
    if (best >= 0) merge(s, best);
  }
  const id = new Int32Array(parts).fill(-1);
  let count = 0;
  for (let p = 1; p < parts; p++) if (root(p) === p) id[p] = count++;
  const of = new Int32Array(n).fill(-1);
  const cluster = new Int32Array(count);
  const edge = new Float64Array(count);
  for (let i = 0; i < n; i++) {
    if (!labels[i]) continue;
    const top = root(labels[i]!);
    const reg = id[top]!;
    of[i] = reg;
    if (top === labels[i]) cluster[reg] = label[i]!;
    if (edgeMask[i]) edge[reg]! += 1;
  }
  // The colour step across an edge pair is read `S.reach` cells further out on either side, over
  // whatever lies there, so a step the camera blurs over a few pixels, or a blend of the two colours
  // between them, counts whole, while a speck of another colour does not make an edge of its own.
  const pairs = new Map<number, { a: number; b: number; n: number; step: number }>();
  const reach = Math.max(1, Math.round(S.reach * Math.sqrt(r.perCell)));
  for (let i = 0; i < n; i++) {
    const a = of[i]!;
    if (a < 0) continue;
    const x = i % w;
    for (const [d, dx, dy] of [[1, 1, 0], [w, 0, 1]] as const) {
      if (d === 1 ? x + 1 >= w : i + w >= n) continue;
      const j = i + d;
      const b = of[j]!;
      if (b < 0 || b === a) continue;
      const key = Math.min(a, b) * count + Math.max(a, b);
      const e = pairs.get(key) ?? pairs.set(key, { a: Math.min(a, b), b: Math.max(a, b), n: 0, step: 0 }).get(key)!;
      e.n++;
      e.step += labDistance(r.lab, outFrom(r, i, -dx, -dy, reach), outFrom(r, j, dx, dy, reach));
    }
  }
  return { of, count, cluster, edge, pairs };
}

/**
 * Each region's label (`SEA`, `SAND` or `GRASS`): the minimum cut over the ordered labels, two
 * binary layers a region (label at least sand, label sea). The regions at the outside whose cluster
 * holds `S.seaBorder` of the edge pixels are fixed to sea, and the regions holding `S.deepShare` of
 * the deep interior (pixels at least `S.deep` of the deepest pixel's distance from the outside) are
 * fixed to grass, with every region of the cluster holding most of it that reaches into it, since
 * roads and rivers cut the grass into pieces.
 * Cutting an edge costs its length over 1 + (step / sigma)^2, sigma `S.contrast` times the edges'
 * length-weighted median step, so of two clear steps round one surface the clearer still costs less;
 * sea next to grass costs `S.touch` times the edge's length.
 */
export function labelRegions(r: SurfaceRaster, outside: Uint8Array, regions: Regions, k: number): Int8Array {
  const { w, h } = r;
  const n = w * h;
  const { count, pairs } = regions;
  const from: number[] = [];
  for (let i = 0; i < n; i++) if (outside[i]) from.push(i);
  const steps = stepDistance(from, w, h);
  const depth = (i: number) => {
    const x = i % w;
    const y = (i - x) / w;
    return Math.min(steps[i]!, x + 1, y + 1, w - x, h - y);
  };
  let deepest = 0;
  for (let i = 0; i < n; i++) if (regions.of[i]! >= 0) deepest = Math.max(deepest, depth(i));
  const inner = new Float64Array(count);
  for (let i = 0; i < n; i++) if (regions.of[i]! >= 0 && depth(i) >= S.deep * deepest) inner[regions.of[i]!]! += 1;
  const innerOf = new Float64Array(k);
  for (let g = 0; g < count; g++) innerOf[regions.cluster[g]!]! += inner[g]!;
  let core = 0;
  for (let c = 1; c < k; c++) if (innerOf[c]! > innerOf[core]!) core = c;
  let interior = 0;
  for (let g = 0; g < count; g++) interior += inner[g]!;
  const grass = new Uint8Array(count);
  for (let g = 0; g < count; g++) if ((regions.cluster[g] === core && inner[g]! > 0) || inner[g]! >= S.deepShare * interior) grass[g] = 1;
  const clusterEdge = new Float64Array(k);
  let edges = 0;
  for (let g = 0; g < count; g++) { clusterEdge[regions.cluster[g]!]! += regions.edge[g]!; edges += regions.edge[g]!; }
  const sea = new Uint8Array(count);
  for (let g = 0; g < count; g++) if (!grass[g] && regions.edge[g]! > 0 && clusterEdge[regions.cluster[g]!]! >= S.seaBorder * edges) sea[g] = 1;
  const byStep = [...pairs.values()].map((e) => ({ step: e.step / e.n, n: e.n })).sort((p, q) => p.step - q.step);
  let total = 0;
  for (const e of byStep) total += e.n;
  let seen = 0;
  let median = 0;
  for (const e of byStep) { seen += e.n; if (seen >= total / 2) { median = e.step; break; } }
  const sigma = Math.max(1e-6, S.contrast * median);
  let sum = 0;
  const cost = new Map<number, number>();
  for (const [key, e] of pairs) {
    const step = e.step / e.n;
    const c = e.n / (1 + (step / sigma) ** 2);
    cost.set(key, c);
    sum += 2 * c + 2 * S.touch * e.n;
  }
  const fixed = 2 * sum + 1;
  const flow = new MaxFlow(2 * count, 4 * pairs.size + count);
  const at = (g: number, layer: 1 | 2) => 2 * g + layer - 1;
  for (const [key, e] of pairs) {
    const c = cost.get(key)!;
    flow.edge(at(e.a, 1), at(e.b, 1), c, c);
    flow.edge(at(e.a, 2), at(e.b, 2), c, c);
    flow.edge(at(e.a, 2), at(e.b, 1), S.touch * e.n, 0);
    flow.edge(at(e.b, 2), at(e.a, 1), S.touch * e.n, 0);
  }
  for (let g = 0; g < count; g++) {
    flow.edge(at(g, 2), at(g, 1), fixed, 0);
    const toSea = sea[g] ? fixed : 0;
    const toGrass = grass[g] ? fixed : 0;
    flow.terminal(at(g, 1), toSea, toGrass);
    flow.terminal(at(g, 2), toSea, toGrass);
  }
  flow.solve();
  const out = new Int8Array(count);
  for (let g = 0; g < count; g++) out[g] = flow.sourceSide(at(g, 2)) ? SEA : flow.sourceSide(at(g, 1)) ? SAND : GRASS;
  // The grass's own colour is grass wherever it lies on land: roads and rivers that cut it into
  // pieces draw contours inside it as clear as its edge.
  for (let g = 0; g < count; g++) if (out[g] === SAND && regions.cluster[g] === core) out[g] = GRASS;
  return out;
}
