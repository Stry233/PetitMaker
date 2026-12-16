/** One axis of the path solve as a weighted least-squares system: its edges, its lattice pins and the preconditioned conjugate-gradient solve. */
import { EdgeList } from './edge-list';

/** Lattice pins on one axis: frame `frame[i]` saw a line at tile offset `phase[i]`, as a still run
 *  or, where `moving[i]` is 1, on its own. */
export interface AxisPins {
  readonly frame: Int32Array;
  readonly phase: Float64Array;
  /** Absent when every pin is a still run's. */
  readonly moving?: Uint8Array;
}

/** Normal-equation weight holding the lattice origin at its unwrap estimate when every pin is
 *  rejected, and the moving pins' offset at 0 when no still pin is accepted; negligible otherwise. */
const LATTICE_PRIOR = 1e-6;

/** Pins of one axis prepared for the solve: pos[frame] - origin = target, less the moving pins'
 *  offset for a moving pin. A single frame's ridges sit a little off a still run's deviation ridges
 *  (a pixel or two, by the recording), so the solve fits that offset rather than bend the path
 *  between still runs by it. */
export interface Pinned {
  readonly pins: AxisPins;
  readonly target: Float64Array;
  readonly weight: Float64Array;
  readonly origin: number;
  readonly rmsBefore: number;
  readonly slope: number;
}

/** One axis's normal equations: frame unknowns, then the lattice origin when pinned, then the
 *  moving pins' offset when there are moving pins. */
export class AxisSystem {
  readonly unknowns: number;
  readonly rhs: Float64Array;
  private readonly upper: Float64Array;
  /** Thomas factors of the tridiagonal preconditioner over the frames. */
  private readonly cPrime: Float64Array;
  private readonly denom: Float64Array;
  private readonly originDiag: number;
  private readonly offsetDiag: number;

  constructor(
    private readonly frames: number,
    private readonly edges: EdgeList,
    shift: Float64Array,
    private readonly w: Float64Array,
    private readonly pinned: Pinned | null,
  ) {
    const n = (this.unknowns = frames + (pinned ? (pinned.pins.moving ? 2 : 1) : 0));
    const diag = new Float64Array(n);
    const upper = (this.upper = new Float64Array(n));
    const rhs = (this.rhs = new Float64Array(n));
    // Frame 0 is the origin.
    diag[0]! += 1;
    for (let e = 0; e < edges.count; e++) {
      const we = w[e]! * w[e]!;
      if (we === 0) continue;
      const a = edges.a[e]!;
      const b = edges.b[e]!;
      diag[a]! += we;
      diag[b]! += we;
      if (Math.abs(a - b) === 1) upper[Math.min(a, b)]! -= we;
      rhs[a]! += we * shift[e]!;
      rhs[b]! -= we * shift[e]!;
    }
    if (pinned) {
      const o = frames;
      diag[o]! += LATTICE_PRIOR;
      rhs[o]! += LATTICE_PRIOR * pinned.origin;
      if (n > o + 1) diag[o + 1]! += LATTICE_PRIOR;
      const { pins, target, weight } = pinned;
      for (let p = 0; p < pins.frame.length; p++) {
        const wp = weight[p]! * weight[p]!;
        if (wp === 0) continue;
        const k = pins.frame[p]!;
        diag[k]! += wp;
        diag[o]! += wp;
        rhs[k]! += wp * target[p]!;
        rhs[o]! -= wp * target[p]!;
        if (pins.moving?.[p]) {
          diag[o + 1]! += wp;
          rhs[o + 1]! -= wp * target[p]!;
        }
      }
    }
    this.originDiag = pinned ? diag[frames]! : 1;
    this.offsetDiag = n > frames + 1 ? diag[frames + 1]! : 1;
    this.cPrime = new Float64Array(frames);
    this.denom = new Float64Array(frames);
    let c = 0;
    for (let i = 0; i < frames; i++) {
      // A tiny diagonal lift keeps the preconditioner definite where the chain is broken.
      const d = diag[i]! * (1 + 1e-12) + 1e-12 - (i > 0 ? upper[i - 1]! * c : 0);
      this.denom[i] = d;
      c = this.cPrime[i] = upper[i]! / d;
    }
  }

  private multiply(v: Float64Array, out: Float64Array): void {
    const { edges, w, frames, pinned } = this;
    out.fill(0);
    out[0]! += v[0]!;
    for (let e = 0; e < edges.count; e++) {
      const we = w[e]! * w[e]!;
      if (we === 0) continue;
      const a = edges.a[e]!;
      const b = edges.b[e]!;
      const t = we * (v[a]! - v[b]!);
      out[a]! += t;
      out[b]! -= t;
    }
    if (pinned) {
      const o = frames;
      out[o]! += LATTICE_PRIOR * v[o]!;
      const moving = this.unknowns > o + 1;
      if (moving) out[o + 1]! += LATTICE_PRIOR * v[o + 1]!;
      const { pins, weight } = pinned;
      for (let p = 0; p < pins.frame.length; p++) {
        const wp = weight[p]! * weight[p]!;
        if (wp === 0) continue;
        const k = pins.frame[p]!;
        const off = moving && pins.moving![p] ? 1 : 0;
        const t = wp * (v[k]! - v[o]! - (off ? v[o + 1]! : 0));
        out[k]! += t;
        out[o]! -= t;
        if (off) out[o + 1]! -= t;
      }
    }
  }

  private precondition(r: Float64Array, out: Float64Array): void {
    const { frames, upper, cPrime, denom } = this;
    let prev = 0;
    for (let i = 0; i < frames; i++) prev = out[i] = (r[i]! - (i > 0 ? upper[i - 1]! * prev : 0)) / denom[i]!;
    for (let i = frames - 2; i >= 0; i--) out[i]! -= cPrime[i]! * out[i + 1]!;
    if (this.unknowns > frames) out[frames] = r[frames]! / this.originDiag;
    if (this.unknowns > frames + 1) out[frames + 1] = r[frames + 1]! / this.offsetDiag;
  }

  /** Preconditioned conjugate gradients from `x`, in place, to a relative residual of 1e-12. */
  solve(x: Float64Array): void {
    const n = this.unknowns;
    const r = new Float64Array(n);
    const z = new Float64Array(n);
    const p = new Float64Array(n);
    const q = new Float64Array(n);
    this.multiply(x, q);
    let bNorm = 0;
    for (let i = 0; i < n; i++) {
      r[i] = this.rhs[i]! - q[i]!;
      bNorm += this.rhs[i]! ** 2;
    }
    const tol = 1e-24 * Math.max(bNorm, 1);
    this.precondition(r, z);
    p.set(z);
    let rz = 0;
    for (let i = 0; i < n; i++) rz += r[i]! * z[i]!;
    for (let iter = 0; iter < 10 * n + 50; iter++) {
      let rr = 0;
      for (let i = 0; i < n; i++) rr += r[i]! * r[i]!;
      if (rr <= tol) break;
      this.multiply(p, q);
      let pq = 0;
      for (let i = 0; i < n; i++) pq += p[i]! * q[i]!;
      if (!(pq > 0)) break;
      const alpha = rz / pq;
      for (let i = 0; i < n; i++) {
        x[i]! += alpha * p[i]!;
        r[i]! -= alpha * q[i]!;
      }
      this.precondition(r, z);
      let rzNext = 0;
      for (let i = 0; i < n; i++) rzNext += r[i]! * z[i]!;
      const beta = rzNext / rz;
      rz = rzNext;
      for (let i = 0; i < n; i++) p[i] = z[i]! + beta * p[i]!;
    }
  }
}
