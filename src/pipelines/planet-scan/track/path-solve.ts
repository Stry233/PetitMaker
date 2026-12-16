import { median } from '../../../core/base/math';
import { SCAN_PROFILE } from '../model/profile';
import { EDGE_CONSECUTIVE, EDGE_GATED, EdgeList, SOURCE_ASSUMED } from './edge-list';
import { AxisSystem, type AxisPins, type Pinned } from './axis-system';

/**
 * How the lattice pins enter the path solve. The scan solves `SCAN_PIN_MODE`; the other modes exist
 * for the eval to compare against, and nothing else selects them:
 * - `pinned`: pins at `pinWeight` with the calibrated period;
 * - `scaled`: as `pinned`, with each axis's period solved as an unknown, absorbing a scale mismatch
 *   between the calibrated period and the tracked ground motion, on axes with `SCALE_MIN_PINS` pins
 *   or more, the kept frames' own (moving) pins counted with the still runs';
 * - `light`: pins at `LIGHT_PIN_WEIGHT`;
 * - `unpinned`: no pins; the lattice is fitted to the unpinned path afterwards.
 */
export type PinMode = 'pinned' | 'light' | 'scaled' | 'unpinned';
/** Tracked motion can read a few percent long or short against the lattice; held at scale 1, the
 *  robust solve meets the pins by cutting pinned frames from their neighbours, which leaves the
 *  frames between them cells off. */
const SCAN_PIN_MODE: PinMode = 'scaled';
const LIGHT_PIN_WEIGHT = 1;
/** Pins an axis needs, still and moving together, before `scaled` fits its scale; the slope is
 *  fitted through both kinds before the moving pins' offset is solved. */
const SCALE_MIN_PINS = 8;

// The camera path as weighted least squares. Unknowns are each distinct frame's tile origin in
// scan coordinates (frame 0 at the origin). An edge from frame a to frame b with shift d states
// pos[a] - pos[b] = d. A lattice pin states that a still run saw a chunk line at tile offset
// `phase`: pos + phase = origin + n * period, with n unwrapped against the unpinned path and the
// origin solved with the path. A point `t` tile pixels from frame k's origin sits at pos[k] + t. In
// `scaled` mode the tracked shifts are first divided by the per-axis scale under which the pins'
// lattice has the calibrated period; otherwise the scale is 1.

// Weights multiply residuals, so the normal equations carry their squares. The axes are solved and
// reweighted independently: each round keeps an edge within `outlierScale` robust scales at its
// prior weight and drops the others to `outlierWeight`, which keeps the path connected without
// constraining it. Conjugate gradients, preconditioned with the tridiagonal part the consecutive
// edges dominate, solve it deterministically.

/** Solve tuning; each value defaults to, and is documented in, `SCAN_PROFILE.tracking.solve`. */
export interface PathSolveOptions {
  readonly iterations?: number;
  readonly outlierScale?: number;
  readonly minScale?: number;
  readonly outlierWeight?: number;
  readonly pinWeight?: number;
  readonly framePinWeight?: number;
  readonly pinReject?: number;
  /** The eval's comparison modes; the scan leaves it at `SCAN_PIN_MODE`. */
  readonly pins?: PinMode;
  readonly scaleInlier?: number;
  readonly pinFirstReject?: number;
  /** The calibrated lattice period per axis in rectified pixels; defaults to the chunk size. */
  readonly period?: { readonly x: number; readonly y: number };
}

/** The lattice the pins of one axis agree on. */
interface PinFit {
  /** Lines sit at `origin + n * period` in scan coordinates; origin in [0, period). */
  readonly origin: number;
  /** The calibrated period. */
  readonly period: number;
  /** The tracked shifts were divided by this to put the pins' lattice at the calibrated period;
   *  1 unless `scaled`. */
  readonly scale: number;
  /** `scaled` fitted the scale; false in the other modes, and when the axis had under
   *  `SCALE_MIN_PINS` pins, still and moving together, or an unusable slope, which leaves the scale
   *  at 1. */
  readonly scaleFitted: boolean;
  readonly pins: number;
  /** Pins within `pinReject` of the final lattice; every pin in `unpinned` mode. `pins` and
   *  `accepted` count the still runs' pins only, as does `rmsAfter`. */
  readonly accepted: number;
  /** On the path solved from the tracked shifts without pins: the RMS distance of the pins from
   *  one lattice of the calibrated period, and the slope of that distance along the scan
   *  (residual pixels per scan pixel); a slope is a scale mismatch between the period and the
   *  tracked motion. */
  readonly rmsBefore: number;
  readonly slope: number;
  /** RMS residual of the accepted pins on the final path; equal to `rmsBefore` when unpinned. */
  readonly rmsAfter: number;
}

export interface PathSolution {
  readonly mode: PinMode;
  readonly x: Float64Array;
  readonly y: Float64Array;
  /** Final weight of each edge per axis. */
  readonly weightX: Float64Array;
  readonly weightY: Float64Array;
  /** Edges rejected on either axis, and the consecutive ones among them. */
  readonly rejected: number;
  readonly rejectedConsecutive: number;
  /** Assumed edges that no matched path spans: where the camera moved too fast to follow and no
   *  revisit tells where it went. Edge indices. */
  readonly unbridged: Int32Array;
  /** Revisits dropped by the tracking gate. Edge indices. */
  readonly gated: Int32Array;
  /** Per frame, its part of the path over matched edges, numbered from 0 in frame order. Frames
   *  in different parts are placed relative to each other only by assumed edges. */
  readonly matchedPart: Int32Array;
  /** Median edge residual on the final path, in scan pixels. */
  readonly edgeResidual: number;
  readonly lattice: { readonly x: PinFit | null; readonly y: PinFit | null };
}

const SOLVE = SCAN_PROFILE.tracking.solve;

/** Root frame of each frame's part over the matched edges; assumed and gated edges do not join. */
function matchedParts(frames: number, edges: EdgeList): Int32Array {
  const parent = new Int32Array(frames);
  for (let i = 0; i < frames; i++) parent[i] = i;
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  for (let e = 0; e < edges.count; e++) {
    if (edges.weight[e]! <= 0 || edges.source[e] === SOURCE_ASSUMED || edges.kind[e] === EDGE_GATED) continue;
    const ra = find(edges.a[e]!);
    const rb = find(edges.b[e]!);
    if (ra !== rb) parent[ra] = rb;
  }
  for (let i = 0; i < frames; i++) parent[i] = find(i);
  return parent;
}

/** Renumbers part roots 0, 1, ... in order of each part's first frame. */
function numberParts(roots: Int32Array): Int32Array {
  const ids = new Map<number, number>();
  return roots.map((r) => {
    let id = ids.get(r);
    if (id === undefined) ids.set(r, (id = ids.size));
    return id;
  });
}

/** Least-squares line `r = a + slope * l` through the samples `keep` accepts. */
function fitLine(l: Float64Array, r: Float64Array, keep: (i: number) => boolean): { a: number; slope: number } {
  let n = 0;
  let sl = 0;
  let sr = 0;
  let sll = 0;
  let slr = 0;
  for (let i = 0; i < l.length; i++) {
    if (!keep(i)) continue;
    n++;
    sl += l[i]!;
    sr += r[i]!;
    sll += l[i]! * l[i]!;
    slr += l[i]! * r[i]!;
  }
  const den = n * sll - sl * sl;
  if (n < 2 || den === 0) return { a: n ? sr / n : 0, slope: 0 };
  const slope = (n * slr - sl * sr) / den;
  return { a: (sr - slope * sl) / n, slope };
}

/**
 * Solves the camera path of `frames` distinct frames from `edges` and optional lattice pins: a
 * robust solve without pins, then, unless the mode is `unpinned`, a robust solve with them whose
 * first round takes the pins within `pinFirstReject` of a period of the line through their
 * residuals on the unpinned path; later rounds take the pins within `pinReject` pixels. Throws when
 * the edges, assumed ones included, leave the frames in more than one part.
 */
export function solvePath(
  frames: number,
  edges: EdgeList,
  pins: { readonly x?: AxisPins; readonly y?: AxisPins } = {},
  options: PathSolveOptions = {},
): PathSolution {
  const mode = options.pins ?? SCAN_PIN_MODE;
  const iterations = options.iterations ?? SOLVE.iterations;
  const outlierScale = options.outlierScale ?? SOLVE.outlierScale;
  const minScale = options.minScale ?? SOLVE.minScale;
  const outlierWeight = options.outlierWeight ?? SOLVE.outlierWeight;
  const pinWeight = mode === 'light' ? LIGHT_PIN_WEIGHT : (options.pinWeight ?? SOLVE.pinWeight);
  const framePinWeight = options.framePinWeight ?? SOLVE.framePinWeight;
  const weightOf = (p: AxisPins, i: number) => (p.moving?.[i] ? framePinWeight : pinWeight);
  const pinReject = options.pinReject ?? SOLVE.pinReject;
  const scaleInlier = options.scaleInlier ?? SOLVE.scaleInlier;
  const pinFirstReject = options.pinFirstReject ?? SOLVE.pinFirstReject;
  const period = options.period ?? { x: SCAN_PROFILE.chunk.width, y: SCAN_PROFILE.chunk.height };
  if (frames < 1) throw new Error('the path needs a frame');
  for (let e = 0; e < edges.count; e++) {
    const a = edges.a[e]!;
    const b = edges.b[e]!;
    if (a < 0 || b < 0 || a >= frames || b >= frames || a === b) throw new Error(`edge ${e} joins frames ${a} and ${b}`);
  }

  const m = edges.count;
  const isGated = (e: number) => edges.kind[e] === EDGE_GATED;
  const parts = matchedParts(frames, edges);
  const unbridged: number[] = [];
  const gated: number[] = [];
  {
    // Join the matched parts through the assumed edges to check the whole graph.
    const joined = Int32Array.from({ length: frames }, (_, i) => i);
    const find = (i: number): number => {
      while (joined[i] !== i) i = joined[i] = joined[joined[i]!]!;
      return i;
    };
    for (let e = 0; e < m; e++) {
      if (isGated(e)) {
        gated.push(e);
        continue;
      }
      if (edges.source[e] !== SOURCE_ASSUMED || edges.weight[e]! <= 0) continue;
      const pa = parts[edges.a[e]!]!;
      const pb = parts[edges.b[e]!]!;
      if (pa !== pb) unbridged.push(e);
      const ra = find(pa);
      const rb = find(pb);
      if (ra !== rb) joined[ra] = rb;
    }
    const roots = new Set<number>();
    for (let i = 0; i < frames; i++) roots.add(find(parts[i]!));
    if (roots.size > 1) throw new Error(`the path graph has ${roots.size} disconnected parts`);
  }

  const prior = edges.weight.subarray(0, m);
  const tracked = { x: edges.dx.subarray(0, m), y: edges.dy.subarray(0, m) };
  // Shifts in scan pixels: the tracked shifts divided by the axis's scale.
  const shift = { x: tracked.x.slice(), y: tracked.y.slice() };
  const scale = { x: 1, y: 1 };
  const fitted = { x: false, y: false };
  const weight = { x: new Float64Array(m), y: new Float64Array(m) };
  // Each axis's unknowns: the frames, the lattice origin, then the moving pins' offset.
  const sol = { x: new Float64Array(frames + 2), y: new Float64Array(frames + 2) };
  const solved: number[] = [];
  for (let e = 0; e < m; e++) if (!isGated(e)) solved.push(e);
  const residual = new Float64Array(solved.length);

  const reweight = (axis: 'x' | 'y'): void => {
    const pos = sol[axis];
    const d = shift[axis];
    solved.forEach((e, i) => (residual[i] = Math.abs(pos[edges.a[e]!]! - pos[edges.b[e]!]! - d[e]!)));
    const s = Math.max(minScale, 1.4826 * median(residual, 'mean'));
    const w = weight[axis];
    solved.forEach((e, i) => (w[e] = residual[i]! < outlierScale * s ? prior[e]! : Math.min(prior[e]!, outlierWeight)));
  };
  const pinResidual = (axis: 'x' | 'y', p: Pinned, i: number): number => {
    const pos = sol[axis];
    return pos[p.pins.frame[i]!]! - pos[frames]! - (p.pins.moving?.[i] ? pos[frames + 1]! : 0) - p.target[i]!;
  };
  const repin = (axis: 'x' | 'y', p: Pinned | null): void => {
    if (!p) return;
    for (let i = 0; i < p.weight.length; i++) p.weight[i] = Math.abs(pinResidual(axis, p, i)) < pinReject ? weightOf(p.pins, i) : 0;
  };
  const robust = (pinned: { x: Pinned | null; y: Pinned | null }): void => {
    weight.x.set(prior);
    weight.y.set(prior);
    for (let round = 0; round < iterations; round++) {
      for (const axis of ['x', 'y'] as const) {
        const p = pinned[axis];
        const system = new AxisSystem(frames, edges, shift[axis], weight[axis], p);
        system.solve(sol[axis].subarray(0, system.unknowns));
        if (round + 1 < iterations) {
          reweight(axis);
          repin(axis, p);
        }
      }
    }
  };

  /** The pins of one axis unwrapped against the current path with the calibrated period. */
  const prepare = (axisPins: AxisPins | undefined, axis: 'x' | 'y'): Pinned | null => {
    if (!axisPins || axisPins.frame.length === 0) return null;
    const P = period[axis];
    const pos = sol[axis];
    const count = axisPins.frame.length;
    const line = new Float64Array(count);
    let c = 0;
    let s = 0;
    for (let i = 0; i < count; i++) {
      const k = axisPins.frame[i]!;
      if (k < 0 || k >= frames) throw new Error(`pin ${i} names frame ${k}`);
      line[i] = pos[k]! + axisPins.phase[i]!;
      c += Math.cos((2 * Math.PI * line[i]!) / P);
      s += Math.sin((2 * Math.PI * line[i]!) / P);
    }
    const origin = (Math.atan2(s, c) / (2 * Math.PI)) * P;
    const wrapped = new Float64Array(count);
    const target = new Float64Array(count);
    let sq = 0;
    for (let i = 0; i < count; i++) {
      const turns = Math.round((line[i]! - origin) / P);
      wrapped[i] = line[i]! - origin - turns * P;
      target[i] = turns * P - axisPins.phase[i]!;
      sq += wrapped[i]! ** 2;
    }
    const first = fitLine(line, wrapped, () => true);
    const fit = fitLine(line, wrapped, (i) => Math.abs(wrapped[i]! - first.a - first.slope * line[i]!) < scaleInlier);
    pos[frames] = origin;
    pos[frames + 1] = 0;
    // The first pinned round takes only the pins near the line through the residuals: a pin read
    // off an alias of the lines sits up to half a period away, and at full weight in that round it
    // bends the path far enough to drop the true edges around it.
    const weight = new Float64Array(count);
    for (let i = 0; i < count; i++) weight[i] = Math.abs(wrapped[i]! - fit.a - fit.slope * line[i]!) < pinFirstReject * P ? weightOf(axisPins, i) : 0;
    return { pins: axisPins, target, weight, origin, rmsBefore: Math.sqrt(sq / count), slope: fit.slope };
  };

  robust({ x: null, y: null });
  const before = { x: prepare(pins.x, 'x'), y: prepare(pins.y, 'y') };
  if (mode === 'scaled') {
    // Pins whose distance from the lattice grows by `slope` per path pixel see the lines, P tile
    // pixels apart within every tile, recur every P / (1 - slope) pixels of tracked motion. The
    // tracked shifts are divided by that scale so the path places every tile's lines on one
    // lattice of period P, and the path solved again; a second pass settles the slope. An axis
    // with too few pins, moving ones included, or a slope of 1 or more keeps scale 1.
    for (const axis of ['x', 'y'] as const) fitted[axis] = (pins[axis]?.frame.length ?? 0) >= SCALE_MIN_PINS;
    for (let pass = 0; pass < 2; pass++) {
      for (const axis of ['x', 'y'] as const) {
        const p = pass === 0 ? before[axis] : prepare(pins[axis], axis);
        if (!p || !fitted[axis]) continue;
        if (!(1 - p.slope > 0)) {
          fitted[axis] = false;
          scale[axis] = 1;
        } else scale[axis] /= 1 - p.slope;
        const t = tracked[axis];
        const d = shift[axis];
        for (let e = 0; e < m; e++) d[e] = t[e]! / scale[axis];
      }
      robust({ x: null, y: null });
    }
  }
  const pinned = mode === 'scaled' ? { x: prepare(pins.x, 'x'), y: prepare(pins.y, 'y') } : before;
  if (mode !== 'unpinned' && (pinned.x || pinned.y)) robust(pinned);

  const report = (axis: 'x' | 'y'): PinFit | null => {
    const p = pinned[axis];
    const b = before[axis];
    if (!p || !b) return null;
    const P = period[axis];
    let still = 0;
    for (let i = 0; i < p.weight.length; i++) if (!p.pins.moving?.[i]) still++;
    if (mode === 'unpinned') {
      return {
        origin: ((p.origin % P) + P) % P, period: P, scale: 1, scaleFitted: false, pins: still, accepted: still,
        rmsBefore: b.rmsBefore, slope: b.slope, rmsAfter: b.rmsBefore,
      };
    }
    let sq = 0;
    let accepted = 0;
    for (let i = 0; i < p.weight.length; i++) {
      if (p.weight[i] === 0 || p.pins.moving?.[i]) continue;
      accepted++;
      sq += pinResidual(axis, p, i) ** 2;
    }
    const at = sol[axis][frames]!;
    return {
      origin: ((at % P) + P) % P, period: P, scale: scale[axis], scaleFitted: fitted[axis], pins: still, accepted,
      rmsBefore: b.rmsBefore, slope: b.slope, rmsAfter: accepted ? Math.sqrt(sq / accepted) : 0,
    };
  };

  const x = sol.x.slice(0, frames);
  const y = sol.y.slice(0, frames);
  let rejected = 0;
  let rejectedConsecutive = 0;
  solved.forEach((e, i) => {
    const a = edges.a[e]!;
    const b = edges.b[e]!;
    residual[i] = Math.hypot(x[a]! - x[b]! - shift.x[e]!, y[a]! - y[b]! - shift.y[e]!);
    if (weight.x[e]! < prior[e]! || weight.y[e]! < prior[e]!) {
      rejected++;
      if (edges.kind[e] === EDGE_CONSECUTIVE) rejectedConsecutive++;
    }
  });
  return {
    mode,
    x,
    y,
    weightX: weight.x,
    weightY: weight.y,
    rejected,
    rejectedConsecutive,
    unbridged: Int32Array.from(unbridged),
    gated: Int32Array.from(gated),
    matchedPart: numberParts(parts),
    edgeResidual: median(residual, 'mean'),
    lattice: { x: report('x'), y: report('y') },
  };
}
