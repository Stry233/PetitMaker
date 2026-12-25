/**
 * Context-mixing binary coder of the frame 10 map stream: every decision is predicted from several
 * contexts at once, each context's adaptive probability weighed by a small online mixer, and coded
 * by a 32-bit range coder. Integer and exact double arithmetic only, so encoder and decoder agree
 * on every machine. Its tables, rates and hash are wire constants: a change is a new frame.
 */

/** Probabilities handed to the range coder are 12 bits wide. */
const P_BITS = 12;
const P_ONE = 1 << P_BITS;
/** A context's probability is kept at 22 bits, so a settled context costs next to nothing. */
const SLOT_P_BITS = 22;
const SLOT_HALF = 1 << (SLOT_P_BITS - 1);
/** Context slots, hashed; a map names fewer contexts than this, and two that share a slot only cost bytes. */
const SLOT_BITS = 20;
/** A context adapts by 1/(n + 1.5) for its first observations and by 1/(RATE_LIMIT + 1.5) from then on. */
const RATE_LIMIT = 255;
/** The most contexts one decision mixes. */
const MAX_INPUTS = 8;
/** How many times a decision's first context was seen selects one of this many weight sets. */
const CONFIDENCE_SETS = 4;
/** A weight of 1 in fixed point. */
const W_ONE = 1 << 16;
const W_INITIAL = Math.round(0.3 * W_ONE);
/** Weight step: the input times the error, shifted down by this. */
const W_SHIFT = 10;
/** The refinement curve's knots over the mixer's output, and the shift its knots adapt by. */
const CURVE_KNOTS = 33;
const CURVE_SHIFT = 6;

/** The logistic function over fixed point: `squash(d) = 4096 / (1 + e^(-d / 256))`, from 33 knots. */
const SQUASH_KNOTS = [
  1, 2, 3, 6, 10, 16, 27, 45, 73, 120, 194, 310, 488, 747, 1101, 1546, 2047, 2549, 2994, 3348, 3607,
  3785, 3901, 3975, 4022, 4050, 4068, 4079, 4085, 4089, 4092, 4093, 4094,
];
const STRETCH_MAX = 2047;
const SQUASH = new Uint16Array(2 * STRETCH_MAX + 1);
const STRETCH = new Int16Array(P_ONE);
{
  let filled = 0;
  for (let d = -STRETCH_MAX; d <= STRETCH_MAX; d++) {
    const w = d & 127;
    const k = (d >> 7) + 16;
    const p = (SQUASH_KNOTS[k]! * (128 - w) + SQUASH_KNOTS[k + 1]! * w + 64) >> 7;
    SQUASH[d + STRETCH_MAX] = p;
    for (let i = filled; i <= p; i++) STRETCH[i] = d;
    filled = p + 1;
  }
  for (let i = filled; i < P_ONE; i++) STRETCH[i] = STRETCH_MAX;
}
const RATE = new Float64Array(RATE_LIMIT + 1);
for (let n = 0; n <= RATE_LIMIT; n++) RATE[n] = Math.floor(W_ONE / (n + 1.5));

/** The adaptive state every decision of a stream shares: context slots, mixer weights and refinement curves. */
class MixModel {
  private readonly prob = new Int32Array(1 << SLOT_BITS).fill(SLOT_HALF);
  private readonly seen = new Uint8Array(1 << SLOT_BITS);
  private readonly weights: Int32Array;
  /** Per weight set, the coded probability as a curve over the mixer's output, 16 bits a knot. */
  private readonly curve: Int32Array;
  /** The contexts of the next decisions, and how many of them count. */
  readonly ctx = new Int32Array(MAX_INPUTS);
  n = 0;
  private readonly slot = new Int32Array(MAX_INPUTS);
  private readonly input = new Int32Array(MAX_INPUTS);
  private inputs = 0;
  private set = 0;
  private knot = 0;
  private mixed = P_ONE >> 1;

  /** `sites` is how many decision sites the stream's coder names. */
  constructor(sites: number) {
    this.weights = new Int32Array(sites * CONFIDENCE_SETS * MAX_INPUTS).fill(W_INITIAL);
    this.curve = new Int32Array(sites * CONFIDENCE_SETS * CURVE_KNOTS);
    for (let i = 0; i < this.curve.length; i++) {
      const d = Math.max(-STRETCH_MAX, Math.min(STRETCH_MAX, ((i % CURVE_KNOTS) - 16) * 128));
      this.curve[i] = SQUASH[d + STRETCH_MAX]! * 16;
    }
  }

  /** The probability, in 4096ths, that the decision at `site` and `node` is 1 under the contexts set. */
  predict(site: number, node: number): number {
    const { prob, slot, input, weights, ctx, n } = this;
    const salt = Math.imul(node + 1, 0x9e3779b1) ^ Math.imul(site + 1, 0x27d4eb2f);
    let dot = 0;
    let set = site * CONFIDENCE_SETS;
    for (let k = 0; k < n; k++) {
      let h = Math.imul(ctx[k]! ^ salt, 0x85ebca6b) + Math.imul(k + 1, 0x165667b1);
      h ^= h >>> 15;
      h = Math.imul(h, 0x2c1b3c6d);
      h ^= h >>> 13;
      const s = h & ((1 << SLOT_BITS) - 1);
      slot[k] = s;
      if (k === 0) {
        const seen = this.seen[s]!;
        set += seen === 0 ? 0 : seen < 4 ? 1 : seen < 30 ? 2 : 3;
      }
      const st = STRETCH[prob[s]! >>> (SLOT_P_BITS - P_BITS)]!;
      input[k] = st;
      dot += weights[set * MAX_INPUTS + k]! * st;
    }
    this.inputs = n;
    this.set = set;
    // Exact: a sum of integer products below 2^53, divided by a power of two.
    let d = Math.trunc(dot / W_ONE);
    if (d > STRETCH_MAX) d = STRETCH_MAX; else if (d < -STRETCH_MAX) d = -STRETCH_MAX;
    const mixed = SQUASH[d + STRETCH_MAX]!;
    this.mixed = mixed;
    // The curve between its two knots nearest the mixer's output, averaged with that output.
    const at = d + STRETCH_MAX + 1;
    const base = set * CURVE_KNOTS + (at >> 7);
    const w = at & 127;
    this.knot = base + (w >> 6);
    const p = (mixed + ((this.curve[base]! * (128 - w) + this.curve[base + 1]! * w) >> 11) + 1) >> 1;
    return p < 1 ? 1 : p > P_ONE - 1 ? P_ONE - 1 : p;
  }

  /** Teaches the contexts, weights and curve of the last `predict` the bit that was coded. */
  update(bit: number): void {
    const { prob, seen, slot, input, weights, curve, knot } = this;
    const err = (bit << P_BITS) - this.mixed;
    curve[knot] = curve[knot]! + (((bit << 16) - curve[knot]!) >> CURVE_SHIFT);
    const target = bit ? (1 << SLOT_P_BITS) - 1 : 0;
    const set = this.set * MAX_INPUTS;
    for (let k = 0; k < this.inputs; k++) {
      weights[set + k] = weights[set + k]! + ((input[k]! * err) >> W_SHIFT);
      const s = slot[k]!;
      const n = seen[s]!;
      prob[s] = prob[s]! + Math.trunc(((target - prob[s]!) * RATE[n]!) / W_ONE);
      if (n < RATE_LIMIT) seen[s] = n + 1;
    }
  }
}

/** What the coder throws for a value its stream cannot hold or a stream it cannot read: a writer falls back to an earlier frame, a reader refuses the code. */
export class MixRefusal extends Error {}

/** Carry-less 32-bit binary range encoder over 12-bit probabilities. */
class MixEncoder {
  private x1 = 0;
  private x2 = 0xffffffff;
  private out: number[] = [];

  /** Codes `bit`, whose probability of being 1 is `p` in 4096ths (1 to 4095). */
  encode(bit: number, p: number): void {
    const mid = this.x1 + ((this.x2 - this.x1) >>> P_BITS) * p;
    if (bit) this.x2 = mid; else this.x1 = mid + 1;
    while (((this.x1 ^ this.x2) & 0xff000000) === 0) {
      this.out.push(this.x2 >>> 24);
      this.x1 = (this.x1 << 8) >>> 0;
      this.x2 = ((this.x2 << 8) | 255) >>> 0;
    }
  }

  /** How many bytes the decoder of this stream reads: four to begin with and one for each byte coded
   *  so far. Past the stream's end it reads zeros, so what follows a stream stands no nearer. */
  get reach(): number { return this.out.length + 4; }

  /** The stream: one last byte names a value inside the final range, and trailing zero bytes are
   *  left off, since the decoder reads zeros past the end. */
  finish(): Uint8Array {
    const out = this.out.slice();
    out.push(Math.ceil(this.x1 / 0x1000000) & 0xff);
    while (out.length > 0 && out[out.length - 1] === 0) out.pop();
    return Uint8Array.from(out);
  }
}

/** The decoder of `MixEncoder`'s stream; bytes past the end read as zero. */
class MixDecoder {
  private x1 = 0;
  private x2 = 0xffffffff;
  private x = 0;
  private pos = 0;

  constructor(private readonly buf: Uint8Array) {
    for (let i = 0; i < 4; i++) this.x = ((this.x << 8) | (this.buf[this.pos++] ?? 0)) >>> 0;
  }

  decode(p: number): number {
    const mid = this.x1 + ((this.x2 - this.x1) >>> P_BITS) * p;
    const bit = this.x <= mid ? 1 : 0;
    if (bit) this.x2 = mid; else this.x1 = mid + 1;
    while (((this.x1 ^ this.x2) & 0xff000000) === 0) {
      this.x1 = (this.x1 << 8) >>> 0;
      this.x2 = ((this.x2 << 8) | 255) >>> 0;
      this.x = ((this.x << 8) | (this.buf[this.pos++] ?? 0)) >>> 0;
    }
    return bit;
  }
}

/**
 * One stream read or written through the same calls: a writer codes the value it is handed and
 * returns it, a reader ignores the value and returns the one it decodes, so a format is walked by
 * one routine in both directions.
 */
export class MixIo {
  readonly model: MixModel;
  private readonly enc: MixEncoder | null;
  private readonly dec: MixDecoder | null;
  private teaching = false;
  /** How many decisions this stream has taken, taught ones included: the work done so far. */
  decisions = 0;
  /** The most decisions a reader takes before it refuses the stream: a hostile stream costs bounded work. */
  limit = Infinity;
  /** A reader's stream length in bytes, which bounds what its lengths may claim; none for a writer. */
  readonly size: number;

  /** A writer when `from` is absent, else a reader of `from`. */
  constructor(sites: number, from?: Uint8Array) {
    this.model = new MixModel(sites);
    this.enc = from ? null : new MixEncoder();
    this.dec = from ? new MixDecoder(from) : null;
    this.size = from ? from.length : Infinity;
  }

  /** Runs `walk` with nothing coded: each value it hands over only teaches the model, in a writer and a reader alike. */
  teach(walk: () => void): void {
    this.teaching = true;
    try { walk(); } finally { this.teaching = false; }
  }

  /** Sets the contexts the decisions that follow are predicted from, the most specific first, until the next call. */
  under(...contexts: number[]): this {
    const { ctx } = this.model;
    this.model.n = contexts.length;
    for (let k = 0; k < contexts.length; k++) ctx[k] = contexts[k]!;
    return this;
  }

  /** One decision at `site`, and at `node` within a value's decisions. */
  bit(v: number, site: number, node = 0): number {
    if (++this.decisions > this.limit) throw new MixRefusal('mix-coder: more work than the stream allows');
    const p = this.model.predict(site, node);
    if (this.teaching) { /* the value is given */ } else if (this.enc) this.enc.encode(v, p); else v = this.dec!.decode(p);
    this.model.update(v);
    return v;
  }

  /** A `bits`-wide value, most significant bit first, each bit under the bits before it. */
  sym(v: number, bits: number, site: number): number {
    let node = 1;
    for (let i = bits - 1; i >= 0; i--) node = node * 2 + this.bit((v >>> i) & 1, site, node);
    return node - (1 << bits);
  }

  /** An unsigned value below `2^maxBits - 1`: the bit length of `v + 1` in unary, then its bits
   *  below the leading one. Small values take few decisions. A reader refuses a longer length. */
  uint(v: number, maxBits: number, site: number): number {
    if ((this.enc || this.teaching) && !(v >= 0)) throw new MixRefusal(`mix-coder: ${v} is not an unsigned value`);
    const length = this.enc || this.teaching ? 32 - Math.clz32(v + 1) : 0;
    if (length > maxBits) throw new MixRefusal(`mix-coder: ${v} needs more than ${maxBits} bits`);
    let k = 1;
    while (this.bit(k < length ? 1 : 0, site, k) === 1) {
      if (++k > maxBits) throw new MixRefusal('mix-coder: integer length out of range');
    }
    let m = 1;
    for (let i = k - 2; i >= 0; i--) m = m * 2 + this.bit(((v + 1) >>> i) & 1, site, 64 + m);
    return m - 1;
  }

  /** `bits` bits no context predicts. */
  raw(v: number, bits: number): number {
    let out = 0;
    for (let i = bits - 1; i >= 0; i--) {
      let b = Math.floor(v / 2 ** i) % 2;
      if (this.enc) this.enc.encode(b, P_ONE >> 1); else b = this.dec!.decode(P_ONE >> 1);
      out = out * 2 + b;
    }
    return out;
  }

  /** The written stream. */
  finish(): Uint8Array {
    if (!this.enc) throw new MixRefusal('mix-coder: a reader has no stream to finish');
    return this.enc.finish();
  }

  /** How many bytes a reader of the written stream reads, the zeros past its end among them. */
  get reach(): number {
    if (!this.enc) throw new MixRefusal('mix-coder: a reader has no stream to measure');
    return this.enc.reach;
  }
}
