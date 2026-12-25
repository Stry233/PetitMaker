/** A systematic repeat-accumulate low-density parity-check code. Check `j` sums a few payload bits
 *  with parity bits `j` and `j - 1`, so encoding is one pass and decoding is belief propagation over
 *  the same sparse rows. The graph is wire layout: writer and reader both build it from `k` and `m`. */
interface LdpcCode {
  /** Payload bits. */
  readonly k: number;
  /** Parity bits, one to a check. */
  readonly m: number;
  /** Where each check's payload bits start in `cols`; `m + 1` entries. */
  readonly rowStart: Int32Array;
  /** The payload bits each check sums, check by check. */
  readonly cols: Int32Array;
}

/** The fewest checks a code is built with: its heaviest payload bit sits in `HEAVY` distinct checks. */
export const LDPC_MIN_CHECKS = 16;

/** One payload bit in `GROUP` sits in `HEAVY` checks and the rest in `LIGHT`, the mix of long
 *  repeat-accumulate codes that decode close to the channel's limit. */
const GROUP = 9;
const HEAVY = 12;
const LIGHT = 3;
const GROUP_EDGES = HEAVY + (GROUP - 1) * LIGHT;

/** Check-to-bit messages are the least other magnitude scaled by this, which undoes min-sum's overestimate. */
const NORMALISE = 0.8;
/** Beliefs are held to this, far above any likelihood a reader hands in, so a message taken back out of a belief is what went in. */
const LLR_LIMIT = 400;

function xorshift(seed: number): () => number {
  let state = seed >>> 0 || 0x6d2b79f5;
  return () => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state;
  };
}

const degreeOf = (bit: number): number => (bit % GROUP === 0 ? HEAVY : LIGHT);
const firstEdgeOf = (bit: number): number => {
  const within = bit % GROUP;
  return Math.floor(bit / GROUP) * GROUP_EDGES + (within === 0 ? 0 : HEAVY + (within - 1) * LIGHT);
};
const bitOfEdge = (edge: number): number => {
  const within = edge % GROUP_EDGES;
  return Math.floor(edge / GROUP_EDGES) * GROUP + (within < HEAVY ? 0 : 1 + Math.floor((within - HEAVY) / LIGHT));
};

/** The messages one decoding pass sends over the code of `k` payload bits and `m` checks: one to
 *  each payload bit of each check, and two to parity bits. */
export function ldpcMessages(k: number, m: number): number {
  return firstEdgeOf(k) + 2 * m;
}

let cached: LdpcCode | null = null;

/** The code of `k` payload bits and `m` checks. Every check holds the same count of payload bits to
 *  within one, dealt by a seeded shuffle; a bit never meets the same check twice. */
export function ldpcCode(k: number, m: number): LdpcCode {
  if (cached && cached.k === k && cached.m === m) return cached;
  if (!Number.isInteger(k) || !Number.isInteger(m) || k < 1 || m < LDPC_MIN_CHECKS) throw new Error('LDPC code size is out of range');
  const edges = firstEdgeOf(k);
  const rows = new Int32Array(edges);
  for (let edge = 0; edge < edges; edge++) rows[edge] = edge % m;
  const next = xorshift(Math.imul(k, 0x9e3779b1) ^ Math.imul(m, 0x85ebca6b));
  for (let edge = edges - 1; edge > 0; edge--) {
    const other = next() % (edge + 1);
    const held = rows[edge]!;
    rows[edge] = rows[other]!;
    rows[other] = held;
  }
  const meets = (bit: number, row: number, except: number): boolean => {
    const first = firstEdgeOf(bit);
    for (let edge = first; edge < first + degreeOf(bit); edge++) if (edge !== except && rows[edge] === row) return true;
    return false;
  };
  for (let bit = 0; bit < k; bit++) {
    const first = firstEdgeOf(bit);
    for (let edge = first; edge < first + degreeOf(bit); edge++) {
      // A repeated check is traded for an edge of another bit that neither side then repeats.
      for (let tries = 0; meets(bit, rows[edge]!, edge); tries++) {
        if (tries > 10_000) throw new Error('LDPC code could not be dealt');
        const other = next() % edges;
        const otherBit = bitOfEdge(other);
        if (otherBit === bit || meets(bit, rows[other]!, edge) || meets(otherBit, rows[edge]!, other)) continue;
        const held = rows[edge]!;
        rows[edge] = rows[other]!;
        rows[other] = held;
      }
    }
  }
  const rowStart = new Int32Array(m + 1);
  for (let edge = 0; edge < edges; edge++) rowStart[rows[edge]! + 1]!++;
  for (let row = 0; row < m; row++) rowStart[row + 1]! += rowStart[row]!;
  const fill = rowStart.slice(0, m);
  const cols = new Int32Array(edges);
  for (let edge = 0; edge < edges; edge++) cols[fill[rows[edge]!]!++] = bitOfEdge(edge);
  cached = { k, m, rowStart, cols };
  return cached;
}

/** The codeword of `info` (one bit to an entry): the payload bits, then the parity bits. */
export function ldpcEncode(code: LdpcCode, info: Uint8Array): Uint8Array {
  const { k, m, rowStart, cols } = code;
  const out = new Uint8Array(k + m);
  out.set(info.subarray(0, k));
  let sum = 0;
  for (let row = 0; row < m; row++) {
    for (let edge = rowStart[row]!; edge < rowStart[row + 1]!; edge++) sum ^= info[cols[edge]!]!;
    out[k + row] = sum;
  }
  return out;
}

/** A decoding in progress: `run` may be called again with better likelihoods and goes on from the
 *  messages already passed. */
interface LdpcDecoding {
  /** Up to `passes` more passes over `llr` (positive favors zero, one entry to a code bit): the
   *  payload bits once every check is satisfied, else null. Each pass visits the checks in order
   *  and lets every later check read what the earlier ones settled. */
  run(llr: Float32Array, passes: number): Uint8Array | null;
  /** What the passes so far make of every code bit. */
  readonly belief: Float32Array;
}

export function ldpcDecoding(code: LdpcCode): LdpcDecoding {
  const { k, m, rowStart, cols } = code;
  const edges = cols.length;
  const belief = new Float32Array(k + m);
  const given = new Float32Array(k + m);
  // A check's messages: one to each payload bit, then to its own parity bit and to the one before.
  const message = new Float32Array(edges + 2 * m);
  const degreeMax = Math.ceil(edges / m) + 3;
  const bits = new Int32Array(degreeMax);
  const slots = new Int32Array(degreeMax);
  const prior = new Float32Array(degreeMax);
  const run = (llr: Float32Array, passes: number): Uint8Array | null => {
    for (let bit = 0; bit < k + m; bit++) {
      const now = Math.max(-LLR_LIMIT, Math.min(LLR_LIMIT, llr[bit]!));
      belief[bit]! += now - given[bit]!;
      given[bit] = now;
    }
    for (let pass = 0; pass < passes; pass++) {
      for (let row = 0; row < m; row++) {
        let count = 0;
        for (let edge = rowStart[row]!; edge < rowStart[row + 1]!; edge++) { bits[count] = cols[edge]!; slots[count++] = edge; }
        bits[count] = k + row; slots[count++] = edges + 2 * row;
        if (row > 0) { bits[count] = k + row - 1; slots[count++] = edges + 2 * row + 1; }
        let least = Infinity, second = Infinity, at = -1, negative = 0;
        for (let i = 0; i < count; i++) {
          const value = belief[bits[i]!]! - message[slots[i]!]!;
          prior[i] = value;
          const size = value < 0 ? -value : value;
          if (size < least) { second = least; least = size; at = i; } else if (size < second) second = size;
          if (value < 0) negative ^= 1;
        }
        for (let i = 0; i < count; i++) {
          const value = prior[i]!;
          const size = Math.min(LLR_LIMIT, NORMALISE * (i === at ? second : least));
          const sent = ((value < 0 ? 1 : 0) ^ negative) === 1 ? -size : size;
          message[slots[i]!] = sent;
          const now = value + sent;
          belief[bits[i]!] = now > LLR_LIMIT ? LLR_LIMIT : now < -LLR_LIMIT ? -LLR_LIMIT : now;
        }
      }
      let unsatisfied = false;
      let before = 0;
      for (let row = 0; row < m && !unsatisfied; row++) {
        let sum = before;
        for (let edge = rowStart[row]!; edge < rowStart[row + 1]!; edge++) sum ^= belief[cols[edge]!]! < 0 ? 1 : 0;
        before = belief[k + row]! < 0 ? 1 : 0;
        unsatisfied = (sum ^ before) === 1;
      }
      if (!unsatisfied) {
        const out = new Uint8Array(k);
        for (let bit = 0; bit < k; bit++) out[bit] = belief[bit]! < 0 ? 1 : 0;
        return out;
      }
    }
    return null;
  };
  return { run, belief };
}
