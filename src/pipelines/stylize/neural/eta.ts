/*
 * How long an on-device take will take to draw, as this page has measured it, and where a take being
 * made stands.
 *
 * A student redraws a fixed input (the band in one of five aspects, 1536 on its long edge, one
 * inference a take), so on one device and backend a take of one aspect takes nearly the same time
 * every run. The page keeps what it measured for its session only, per backend and style: a rate in
 * ms per pixel, first from the calibration inference a newly opened session runs and then from every
 * take, and each aspect's own last takes. Every time here is in ms on `performance.now()`'s clock.
 */
import type { NeuralBackend, NeuralProgress } from './neural.worker';
import type { NeuralStyle } from './models';

/** How many of an aspect's last takes its estimate reads. */
const HISTORY = 5;
/** The share of the ring a timed draw reaches at its estimate, so the ring fills only as the
 *  picture lands. */
const RING_AT_ESTIMATE = 0.95;
/** How far past its estimate a draw runs before the card's ring gives way to the spinner. */
const OVERRUN = 1.25;

interface Measured { rate: number | null; byAspect: Map<string, number[]> }

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** What this page has measured of its on-device takes. */
export class NeuralTimes {
  private readonly measured = new Map<string, Measured>();
  private readonly lastBackend = new Map<NeuralStyle, NeuralBackend>();

  private of(backend: NeuralBackend, style: NeuralStyle): Measured {
    const key = `${backend}:${style}`;
    let m = this.measured.get(key);
    if (!m) this.measured.set(key, (m = { rate: null, byAspect: new Map() }));
    return m;
  }

  /** A calibration inference of `pixels` took `ms` on a session newly opened for `style`. */
  calibrated(backend: NeuralBackend, style: NeuralStyle, ms: number, pixels: number): void {
    if (!(ms > 0 && pixels > 0)) return;
    this.of(backend, style).rate = ms / pixels;
    this.lastBackend.set(style, backend);
  }

  /** A take of `aspectId`, `pixels` in, took `ms` from its draw's start to its picture: it joins the
   *  aspect's history and sets the rate. */
  took(backend: NeuralBackend, style: NeuralStyle, aspectId: string, pixels: number, ms: number): void {
    if (!(ms > 0 && pixels > 0)) return;
    const m = this.of(backend, style);
    m.rate = ms / pixels;
    const runs = m.byAspect.get(aspectId) ?? [];
    m.byAspect.set(aspectId, [...runs, ms].slice(-HISTORY));
    this.lastBackend.set(style, backend);
  }

  /** The draw time to expect: the median of the aspect's last takes, else the rate at `pixels`, else
   *  null where nothing was measured. */
  estimate(backend: NeuralBackend, style: NeuralStyle, aspectId: string, pixels: number): number | null {
    const m = this.measured.get(`${backend}:${style}`);
    if (!m) return null;
    const runs = m.byAspect.get(aspectId);
    if (runs?.length) return median(runs);
    return m.rate === null ? null : m.rate * pixels;
  }

  /** The backend that last drew or calibrated `style` here, or null before any did. */
  backendOf(style: NeuralStyle): NeuralBackend | null {
    return this.lastBackend.get(style) ?? null;
  }
}

/** The page's own record, kept for the session and never stored. */
export const neuralTimes = new NeuralTimes();

/** What the card for an on-device take being made shows: the files being fetched, `loaded` of
 *  `total` bytes (null where the length is unknown); the style loading; or the draw, since `since`,
 *  expected to take `estimateMs` (null where nothing was measured). */
export type NeuralWait =
  | { step: 'download'; loaded: number; total: number | null }
  | { step: 'load' }
  | { step: 'draw'; since: number; estimateMs: number | null };

/** What an on-device run reports: first the frame it draws (its aspect, the model input's pixels,
 *  and whether the style's session already stands in the worker), then the worker's steps. */
export type NeuralStep = { step: 'frame'; aspectId: string; pixels: number; standing: boolean } | NeuralProgress;

/** The listener a run reports to: `calibrate` asks a session the run opens to time one small
 *  inference. */
export interface NeuralListener {
  readonly calibrate: boolean;
  hear(step: NeuralStep): void;
}

/** One on-device take's way through its steps, read against the page's measured times. A take on a
 *  standing session with a measured time draws from its start, which is where its time is measured
 *  from; one that downloads or loads draws from the worker's word. */
export class NeuralTake {
  private frame: { aspectId: string; pixels: number } | null = null;
  private backend: NeuralBackend | null = null;
  private current: NeuralWait | null = null;

  constructor(private readonly times: NeuralTimes, private readonly style: NeuralStyle, private readonly startedAt: number) {}

  /** Whether the page has no time for the style yet, so a session opened for it calibrates. */
  get calibrate(): boolean {
    return this.times.backendOf(this.style) === null;
  }

  /** Takes in one step heard at `at`; returns what the card shows now. */
  hear(step: NeuralStep, at: number): NeuralWait | null {
    if (step.step === 'frame') {
      this.frame = { aspectId: step.aspectId, pixels: step.pixels };
      const backend = this.times.backendOf(this.style);
      const estimateMs = step.standing && backend ? this.times.estimate(backend, this.style, step.aspectId, step.pixels) : null;
      if (estimateMs !== null) {
        this.backend = backend;
        this.current = { step: 'draw', since: this.startedAt, estimateMs };
      }
    } else if (step.step === 'draw') {
      if (step.calibration) this.times.calibrated(step.backend, this.style, step.calibration.ms, step.calibration.pixels);
      if (this.current?.step !== 'draw' || this.backend !== step.backend) {
        this.backend = step.backend;
        const f = this.frame;
        this.current = { step: 'draw', since: at, estimateMs: f ? this.times.estimate(step.backend, this.style, f.aspectId, f.pixels) : null };
      }
    } else {
      this.backend = null;
      this.current = step.step === 'download' ? { step: 'download', loaded: step.loaded, total: step.total } : { step: 'load' };
    }
    return this.current;
  }

  /** The picture arrived at `at`: the draw's time joins the page's record. */
  landed(at: number): void {
    if (this.current?.step !== 'draw' || !this.backend || !this.frame) return;
    this.times.took(this.backend, this.style, this.frame.aspectId, this.frame.pixels, at - this.current.since);
  }
}

/** Where the card's ring stands for `wait` at `now`, a share of full, or null where the spinner
 *  stands in for it. Under reduced motion a timed ring moves in whole seconds. A timed ring reaches
 *  only `RING_AT_ESTIMATE` at the estimate and gives way to the spinner once the draw runs `OVERRUN`
 *  times past it. */
export function readNeuralWait(wait: NeuralWait, now: number, reduced = false): number | null {
  if (wait.step === 'download') return wait.total ? Math.min(1, wait.loaded / wait.total) : null;
  if (wait.step === 'load') return null;
  const est = wait.estimateMs;
  if (est === null || !(est > 0)) return null;
  const raw = Math.max(0, now - wait.since);
  const elapsed = reduced ? Math.floor(raw / 1000) * 1000 : raw;
  if (raw > OVERRUN * est) return null;
  return RING_AT_ESTIMATE * Math.min(1, elapsed / est);
}
