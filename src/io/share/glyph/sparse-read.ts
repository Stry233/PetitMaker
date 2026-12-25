// Reads a sparse profile's data: a linear equaliser fitted on the pilot modules undoes the blur a
// resize leaves between neighbouring modules, and its estimates go to the code as likelihoods.
import { CURRENT_TOP_ROWS, FINDER, GRID_COLS } from './geometry';
import { isPilot, pilotTone, sparseOrder, type GlyphPlan } from './profiles';
import { ldpcCode, ldpcDecoding, ldpcMessages } from './ldpc';
import { sparseMask } from './encode';
import { crc32 } from '../../../core/base/crc32';

/** Where a band stands in a picture: its top-left corner, the width of a base cell and, where the
 *  second finder pair measured it, the height of a base row. */
interface BandGeometry { ox: number; oy: number; module: number; rise?: number }

/** Samples each side of a module's centre, and their spacing in modules. */
const REACH = 2;
const STEP = 0.5;
const SIDE = 2 * REACH + 1;
const TAPS = SIDE * SIDE;

/** Fewer pilots than this fit only a gain and an offset on the centre sample. */
const FULL_FIT_PILOTS = 6 * TAPS;

/** The least noise a fit is trusted to report, in tone steps squared. */
const VARIANCE_FLOOR = 0.003;

/** The most one module says of a bit: recompression noise has tails no Gaussian fit foresees, and a
 *  confident wrong likelihood costs the code more than a dozen doubtful ones. */
const LLR_CAP = 8;

/** BT.601 luma of the picture rows a band covers. */
interface Plane { luma: Float32Array; width: number; top: number; rows: number }

/** A band as one reading takes it: its picture rows, where it stands in them and its plan. */
interface Band { plane: Plane; geometry: BandGeometry; plan: GlyphPlan }

function planeOf(img: { rgba: Uint8Array; width: number; height: number }, geometry: BandGeometry, plan: GlyphPlan): Plane {
  const { rgba, width, height } = img;
  const rise = geometry.rise ?? geometry.module;
  const top = Math.max(0, Math.floor(geometry.oy) - 4);
  const bottom = Math.min(height, Math.ceil(geometry.oy + plan.gridRows * rise + rise) + 4);
  const rows = Math.max(1, bottom - top);
  const luma = new Float32Array(width * rows);
  for (let i = 0, p = top * width * 4; i < luma.length; i++, p += 4) {
    luma[i] = 0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!;
  }
  return { luma, width, top, rows };
}

const cubic = (v: number): number => {
  const a = v < 0 ? -v : v;
  return a < 1 ? (1.5 * a - 2.5) * a * a + 1 : a < 2 ? ((-0.5 * a + 2.5) * a - 4) * a + 2 : 0;
};

/** Writes the `TAPS` bicubic samples around the centre of data module `place` (row-major) to `out` at `at`. */
function sampleModule(band: Band, place: number, out: Float32Array, at: number): void {
  const { plane: { luma, width, top, rows }, geometry, plan } = band;
  const col = place % plan.profile.dataCols, row = Math.floor(place / plan.profile.dataCols);
  const div = plan.profile.div;
  const pitchX = geometry.module / div;
  const pitchY = (geometry.rise ?? geometry.module) / div;
  const cx = geometry.ox + (col + 0.5) * pitchX;
  // Rows of a measured band count from the top pair's centre, the one height both pairs fix.
  const cy = geometry.rise === undefined
    ? geometry.oy + CURRENT_TOP_ROWS * geometry.module + (row + 0.5) * pitchY
    : geometry.oy + FINDER * geometry.module / 2 + (CURRENT_TOP_ROWS - FINDER / 2) * geometry.rise + (row + 0.5) * pitchY;
  for (let j = -REACH; j <= REACH; j++) {
    const sy = cy + j * STEP * pitchY - 0.5 - top;
    const fy = Math.floor(sy);
    const wy0 = cubic(sy - fy + 1), wy1 = cubic(sy - fy), wy2 = cubic(sy - fy - 1), wy3 = cubic(sy - fy - 2);
    const r0 = Math.max(0, Math.min(rows - 1, fy - 1)) * width, r1 = Math.max(0, Math.min(rows - 1, fy)) * width;
    const r2 = Math.max(0, Math.min(rows - 1, fy + 1)) * width, r3 = Math.max(0, Math.min(rows - 1, fy + 2)) * width;
    for (let i = -REACH; i <= REACH; i++) {
      const sx = cx + i * STEP * pitchX - 0.5;
      const fx = Math.floor(sx);
      let value = 0;
      for (let b = -1; b <= 2; b++) {
        const x = Math.max(0, Math.min(width - 1, fx + b));
        value += cubic(sx - fx - b) * (wy0 * luma[r0 + x]! + wy1 * luma[r1 + x]! + wy2 * luma[r2 + x]! + wy3 * luma[r3 + x]!);
      }
      out[at++] = value;
    }
  }
}

/** Solves the symmetric system `a x = b` of `n` unknowns in place; `a` is row-major. */
function solve(a: Float64Array, b: Float64Array, n: number): Float64Array {
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(a[r * n + i]!) > Math.abs(a[pivot * n + i]!)) pivot = r;
    if (pivot !== i) {
      for (let c = 0; c < n; c++) { const held = a[i * n + c]!; a[i * n + c] = a[pivot * n + c]!; a[pivot * n + c] = held; }
      const held = b[i]!; b[i] = b[pivot]!; b[pivot] = held;
    }
    const d = a[i * n + i]! || 1e-12;
    for (let r = i + 1; r < n; r++) {
      const f = a[r * n + i]! / d;
      if (f === 0) continue;
      for (let c = i; c < n; c++) a[r * n + c]! -= f * a[i * n + c]!;
      b[r]! -= f * b[i]!;
    }
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let sum = b[i]!;
    for (let c = i + 1; c < n; c++) sum -= a[i * n + c]! * x[c]!;
    x[i] = sum / (a[i * n + i]! || 1e-12);
  }
  return x;
}

/** An equaliser: a module's tone, in tone steps from the darkest, is `weights` over its samples,
 *  `near` over its eight neighbours' tones where a decoding has told them, plus `offset`.
 *  `variance` is what the pilots missed by, in tone steps squared, and `spread` what each unit of
 *  doubt about the neighbours (their tones' variances under `near` squared) adds to it. */
interface Equaliser { weights: Float64Array; near: Float64Array; offset: number; variance: number; spread: number }

/** The eight modules around a module, row by row. */
const NEAR = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;

/** The tone a band's surroundings read as: paper is as light as the lightest tone. */
const EDGE_TONE = 3;

/** Writes the values `tones` holds for the eight modules around module `place` to `out`, and `edge` for one off the band. */
function nearTones(tones: Float32Array, plan: GlyphPlan, place: number, out: Float64Array | Float32Array, edge = EDGE_TONE): void {
  const cols = plan.profile.dataCols;
  const col = place % cols, row = Math.floor(place / cols);
  NEAR.forEach(([dx, dy], p) => {
    const x = col + dx, y = row + dy;
    out[p] = x < 0 || y < 0 || x >= cols || y >= plan.dataRows ? edge : tones[y * cols + x]!;
  });
}

/** Every module's tone as far as a decoding knows it, and the variance of each. */
interface Known { tones: Float32Array; doubts: Float32Array }

/** The least-squares equaliser of the band's pilots, or of every `stride`-th of them, or null for a
 *  band without enough. With `known`, the fit also weighs each pilot's neighbours, as much as their
 *  tones turn out to tell. */
function fitEqualiser(band: Band, stride = 1, known?: Known): Equaliser | null {
  const { plan } = band;
  const tones = known?.tones, doubts = known?.doubts;
  const cols = plan.profile.dataCols;
  const places: number[] = [];
  let seen = 0;
  for (let row = 4; row < plan.dataRows; row += 8) {
    for (let col = 0; col < cols; col++) if (isPilot(col, row) && seen++ % stride === 0) places.push(row * cols + col);
  }
  if (places.length < 16) return null;
  const samples = new Float32Array(places.length * TAPS);
  places.forEach((place, i) => sampleModule(band, place, samples, i * TAPS));
  // The unknowns are the taps in use, the neighbours' weights and the offset.
  const used = places.length >= FULL_FIT_PILOTS ? Array.from({ length: TAPS }, (_, i) => i) : [(TAPS - 1) / 2];
  const around = tones && places.length >= FULL_FIT_PILOTS ? NEAR.length : 0;
  const n = used.length + around + 1;
  const a = new Float64Array(n * n);
  const b = new Float64Array(n);
  const row = new Float64Array(n);
  row[n - 1] = 1;
  const neighbours = new Float32Array(places.length * NEAR.length);
  if (around) places.forEach((place, i) => nearTones(tones!, plan, place, neighbours.subarray(i * NEAR.length, (i + 1) * NEAR.length)));
  places.forEach((place, i) => {
    for (let p = 0; p < used.length; p++) row[p] = samples[i * TAPS + used[p]!]!;
    for (let p = 0; p < around; p++) row[used.length + p] = neighbours[i * NEAR.length + p]!;
    const tone = pilotTone(place % cols, Math.floor(place / cols));
    for (let p = 0; p < n; p++) {
      b[p]! += row[p]! * tone;
      for (let q = p; q < n; q++) a[p * n + q]! += row[p]! * row[q]!;
    }
  });
  for (let p = 0; p < n; p++) for (let q = 0; q < p; q++) a[p * n + q] = a[q * n + p]!;
  // A small ridge keeps a clean picture's nearly equal samples from trading huge weights.
  for (let p = 0; p < n - 1; p++) a[p * n + p]! += 1e-6 * a[p * n + p]! + 1e-9;
  const solved = solve(a, b, n);
  const weights = new Float64Array(TAPS);
  used.forEach((tap, p) => { weights[tap] = solved[p]!; });
  const near = new Float64Array(NEAR.length);
  for (let p = 0; p < around; p++) near[p] = solved[used.length + p]!;
  const offset = solved[n - 1]!;
  // What each pilot missed by, against the doubt about its neighbours: a straight line through the two.
  const misses = new Float64Array(places.length);
  const unsure = new Float64Array(places.length);
  const variances = new Float32Array(NEAR.length);
  let missed = 0, doubt = 0;
  places.forEach((place, i) => {
    let value = offset;
    for (let tap = 0; tap < TAPS; tap++) value += weights[tap]! * samples[i * TAPS + tap]!;
    for (let p = 0; p < around; p++) value += near[p]! * neighbours[i * NEAR.length + p]!;
    misses[i] = (value - pilotTone(place % cols, Math.floor(place / cols))) ** 2;
    missed += misses[i]!;
    if (around && doubts) {
      nearTones(doubts, plan, place, variances, 0);
      for (let p = 0; p < around; p++) unsure[i]! += near[p]! * near[p]! * variances[p]!;
      doubt += unsure[i]!;
    }
  });
  const count = places.length;
  const freedom = count / Math.max(1, count - n);
  let spread = 0, variance = missed / count;
  if (around && doubts) {
    let cross = 0, square = 0;
    for (let i = 0; i < count; i++) {
      cross += (unsure[i]! - doubt / count) * (misses[i]! - missed / count);
      square += (unsure[i]! - doubt / count) ** 2;
    }
    spread = square > 0 ? Math.max(0, cross / square) : 0;
    variance = missed / count - spread * doubt / count;
  }
  return { weights, near, offset, variance: Math.max(VARIANCE_FLOOR, variance * freedom), spread: spread * freedom };
}

/** A band and the equaliser its pilots give where it stands. */
export interface SparseFit extends Band { equaliser: Equaliser }

/** Fits the band's pilots at `geometry`: the lower `equaliser.variance`, the truer the geometry. */
export function fitSparse(rgba: Uint8Array, width: number, height: number, geometry: BandGeometry, plan: GlyphPlan): SparseFit | null {
  const band = { plane: planeOf({ rgba, width, height }, geometry, plan), geometry, plan };
  const equaliser = fitEqualiser(band);
  return equaliser && { ...band, equaliser };
}

/** Pilots a geometry is judged on while it is polished; more only cost time. */
const POLISH_PILOTS = 700;

/** How far, in pixels at the band's far edge, each round of the polish moves a geometry. */
const POLISH_STEPS = [0.3, 0.15, 0.07] as const;

/** The fit at the geometry near `fit`'s whose pilots miss least. A finder pair places a band to a
 *  fraction of a pixel at its corners, which across a tall band is a fraction of a module; the
 *  pilots, spread over the whole band, hold its origin, its width and its height closer. */
export function polishSparse(fit: SparseFit): SparseFit {
  const { plane, plan } = fit;
  const pilots = Math.floor(plan.dataRows / 8) * Math.floor(plan.profile.dataCols / 8);
  const stride = Math.max(1, Math.floor(pilots / POLISH_PILOTS));
  let geometry: BandGeometry = { ...fit.geometry, rise: fit.geometry.rise ?? fit.geometry.module };
  let missed = fitEqualiser({ plane, geometry, plan }, stride)?.variance ?? Infinity;
  // Width and height change about the band's middle, so each move is felt alone.
  const moved = (from: BandGeometry, axis: number, by: number): BandGeometry => {
    if (axis === 0) return { ...from, ox: from.ox + by };
    if (axis === 1) return { ...from, oy: from.oy + by };
    if (axis === 2) return { ...from, module: from.module + by / GRID_COLS, ox: from.ox - by / 2 };
    return { ...from, rise: from.rise! + by / plan.gridRows, oy: from.oy - by / 2 };
  };
  for (const step of POLISH_STEPS) {
    for (let round = 0, better = true; better && round < 4; round++) {
      better = false;
      for (let axis = 0; axis < 4; axis++) {
        for (const by of [-step, step]) {
          const tried = moved(geometry, axis, by);
          const variance = fitEqualiser({ plane, geometry: tried, plan }, stride)?.variance ?? Infinity;
          if (variance < missed) { geometry = tried; missed = variance; better = true; }
        }
      }
    }
  }
  const equaliser = fitEqualiser({ plane, geometry, plan });
  return equaliser && equaliser.variance < fit.equaliser.variance ? { plane, geometry, plan, equaliser } : fit;
}

/** Passes before the first round, which settle a picture a resize left legible on its own. */
export const FIRST_PASSES = 6;

/** Further rounds and the passes of each. A decoding that has not settled still tells most tones,
 *  so each round fits the equaliser again with every module's neighbours as the passes so far know
 *  them, takes them out of its samples and hands the decoding the better likelihoods. Few passes
 *  to a round keep a wrong belief from hardening before the neighbours can correct it. */
const ROUNDS = 34;
const ROUND_PASSES = 3;

/** What a round's fit and likelihoods cost beside its passes, in passes. */
const ROUND_COST = 2;

/** How far each round moves a tone towards what the passes now make of it: all the way lets a
 *  round's mistakes feed the next. */
const SETTLE = 0.7;

/** The most check-to-bit messages one read passes, rounds counted at their cost. This is what bounds
 *  a read that fails: the largest band (65,535 bytes) ends within five seconds on a 2024 laptop
 *  core, since the largest codes get fewer rounds. */
export const MESSAGE_BUDGET = 200e6;

/** The work a read of `plan` may spend at most: its rounds, and the check-to-bit messages they and
 *  the first passes come to, rounds counted at their cost. */
function readBudget(plan: GlyphPlan, payloadLen: number): { rounds: number; messages: number } {
  // A payload bit sits in 4 checks on average and a check also holds two parity bits (`ldpc.ts`).
  const each = ldpcMessages(payloadLen * 8, plan.checks!);
  const rounds = Math.max(0, Math.min(ROUNDS, Math.floor((MESSAGE_BUDGET / each - FIRST_PASSES) / (ROUND_PASSES + ROUND_COST))));
  return { rounds, messages: each * (FIRST_PASSES + rounds * (ROUND_PASSES + ROUND_COST)) };
}

/** The most a decoding in progress is believed about a bit when its tones are fed back. */
const FEEDBACK_CAP = 6;

/** The payload a fitted band carries, or null when its code does not settle or its checksum differs. */
export function readSparse(fit: SparseFit, payloadLen: number, crc: number): Uint8Array | null {
  const { plan } = fit;
  const cols = plan.profile.dataCols;
  const k = payloadLen * 8;
  const total = k + plan.checks!;
  const decoding = ldpcDecoding(ldpcCode(k, plan.checks!));
  const { rounds } = readBudget(plan, payloadLen);
  const order = sparseOrder(plan);
  const mask = sparseMask(plan.symbolCount * 2);
  const samples = new Float32Array(plan.symbolCount * TAPS);
  for (let i = 0; i < plan.symbolCount; i++) sampleModule(fit, order[i]!, samples, i * TAPS);
  // Every data module's tone as far as known, and its variance: pilots and leftover modules as written, the rest once decoded.
  const tones = new Float32Array(plan.moduleCount).fill(1.5);
  const doubts = new Float32Array(plan.moduleCount);
  for (let row = 4; row < plan.dataRows; row += 8) for (let col = 0; col < cols; col++) if (isPilot(col, row)) tones[row * cols + col] = pilotTone(col, row);
  for (let i = plan.symbolCount; i < order.length; i++) tones[order[i]!] = pilotTone(i, plan.dataRows);
  const llr = new Float32Array(plan.symbolCount * 2);
  const around = new Float64Array(NEAR.length);
  const unsure = new Float64Array(NEAR.length);
  let equaliser = fit.equaliser;
  for (let round = 0; round <= rounds; round++) {
    const { weights, near, offset, variance, spread } = equaliser;
    for (let i = 0; i < plan.symbolCount; i++) {
      let tone = offset;
      let noise = variance;
      for (let tap = 0; tap < TAPS; tap++) tone += weights[tap]! * samples[i * TAPS + tap]!;
      if (round > 0) {
        nearTones(tones, plan, order[i]!, around);
        nearTones(doubts, plan, order[i]!, unsure, 0);
        for (let p = 0; p < NEAR.length; p++) {
          tone += near[p]! * around[p]!;
          noise += spread * near[p]! * near[p]! * unsure[p]!;
        }
      }
      // Likelihood of each tone, then of each bit of its two-bit value (tones 0 to 3 carry 00, 01, 11, 10).
      const scale = 1 / (2 * noise);
      const d0 = -(tone * tone) * scale, d1 = -((tone - 1) ** 2) * scale, d2 = -((tone - 2) ** 2) * scale, d3 = -((tone - 3) ** 2) * scale;
      const high = Math.max(d0, d1, d2, d3);
      const e0 = Math.exp(d0 - high), e1 = Math.exp(d1 - high), e2 = Math.exp(d2 - high), e3 = Math.exp(d3 - high);
      const first = Math.max(-LLR_CAP, Math.min(LLR_CAP, Math.log((e0 + e1 + 1e-30) / (e2 + e3 + 1e-30))));
      const second = Math.max(-LLR_CAP, Math.min(LLR_CAP, Math.log((e0 + e3 + 1e-30) / (e1 + e2 + 1e-30))));
      llr[i * 2] = mask[i * 2] ? -first : first;
      llr[i * 2 + 1] = mask[i * 2 + 1] ? -second : second;
    }
    const bits = decoding.run(llr.subarray(0, total), round === 0 ? FIRST_PASSES : ROUND_PASSES);
    if (bits) {
      const payload = new Uint8Array(payloadLen);
      for (let i = 0; i < k; i++) payload[i >>> 3]! |= bits[i]! << (7 - (i & 7));
      return (crc32(payload) >>> 0) === (crc >>> 0) ? payload : null;
    }
    if (round === rounds) break;
    // Each code symbol's expected tone and its variance from what the passes make of its two bits.
    const { belief } = decoding;
    const chance = (at: number): number => {
      const value = at < total ? Math.max(-FEEDBACK_CAP, Math.min(FEEDBACK_CAP, belief[at]!)) : 0;
      return 1 / (1 + Math.exp(mask[at] ? -value : value));
    };
    for (let i = 0; i < plan.symbolCount; i++) {
      const one = chance(i * 2), two = chance(i * 2 + 1);
      const p1 = (1 - one) * two, p2 = one * two, p3 = one * (1 - two);
      const mean = p1 + 2 * p2 + 3 * p3;
      tones[order[i]!] = round === 0 ? mean : SETTLE * mean + (1 - SETTLE) * tones[order[i]!]!;
      doubts[order[i]!] = p1 + 4 * p2 + 9 * p3 - mean * mean;
    }
    const next = fitEqualiser(fit, 1, { tones, doubts });
    if (!next) break;
    equaliser = next;
  }
  return null;
}
