// Reads the sixteen header bytes from the lumas of the header's 64 modules: against given levels,
// against the modules' own clusters, and as the best sequence where a resize ran them together.
import { HEADER_BYTES, HEADER_ENC_BYTES, HEADER_NSYM, HEADER_SYMBOL_BITS } from './geometry';
import { symbolErasuresToByteErasures, symbolsToBytes } from './bitpack';
import { rsDecode } from './rs';

const HEADER_ERASURE_CONFIDENCE = 0.15;

/** The header bytes the modules' lumas spell against four reference levels, or null where more than
 *  `maxErasures` bytes are in doubt or the header's own parity cannot mend them. */
export function headerBytesAt(values: readonly number[], references: readonly number[], maxErasures: number): Uint8Array | null {
  const symbols: number[] = [];
  const erasures: number[] = [];
  values.forEach((value, k) => {
    let best = 0;
    let nearest = Infinity;
    let second = Infinity;
    for (let index = 0; index < references.length; index++) {
      const distance = Math.abs(value - references[index]!);
      if (distance < nearest) {
        second = nearest;
        nearest = distance;
        best = index;
      } else if (distance < second) {
        second = distance;
      }
    }
    symbols.push(best);
    const confidence = second > 0 ? (second - nearest) / second : 1;
    if (confidence < HEADER_ERASURE_CONFIDENCE) erasures.push(k);
  });
  const encoded = symbolsToBytes(symbols, HEADER_SYMBOL_BITS, HEADER_ENC_BYTES);
  const byteErasures = symbolErasuresToByteErasures(erasures, HEADER_SYMBOL_BITS, HEADER_ENC_BYTES);
  if (byteErasures.length > maxErasures) return null;
  const bytes = rsDecode(encoded, HEADER_NSYM, byteErasures);
  return bytes && bytes.length >= HEADER_BYTES ? bytes : null;
}

/** Four levels the values gather around, darkest first, from evenly spread starts. */
export function clusterLevels(values: readonly number[]): number[] {
  const low = Math.min(...values), high = Math.max(...values);
  const levels = [0, 1, 2, 3].map((i) => low + (high - low) * i / 3);
  for (let pass = 0; pass < 12; pass++) {
    const sums = [0, 0, 0, 0], counts = [0, 0, 0, 0];
    for (const value of values) {
      let best = 0;
      for (let i = 1; i < 4; i++) if (Math.abs(value - levels[i]!) < Math.abs(value - levels[best]!)) best = i;
      sums[best]! += value;
      counts[best]!++;
    }
    for (let i = 0; i < 4; i++) if (counts[i]! > 0) levels[i] = sums[i]! / counts[i]!;
  }
  return levels;
}

/** Shares of a header module's luma that each of its two neighbours may hold after a strong resize. */
const HEADER_BLEEDS = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3] as const;

/** The header bytes where a resize ran each module into its two neighbours: for each share in
 *  `HEADER_BLEEDS`, the symbol sequence that best explains the lumas and the four levels that
 *  sequence then gives are found in turn, and the share that explains them best is read. */
export function headerBytesInSequence(values: readonly number[], start: readonly number[], paper: number): Uint8Array | null {
  let best: { symbols: number[]; miss: number } | null = null;
  for (const bleed of HEADER_BLEEDS) {
    const levels = [...start];
    let symbols: number[] = [];
    let miss = Infinity;
    for (let turn = 0; turn < 4; turn++) {
      const found = bestSequence(values, levels, paper, bleed);
      symbols = found.symbols;
      miss = found.miss;
      // The four levels by least squares, given the sequence: each luma is its own level and `bleed` of each neighbour's.
      const a = new Float64Array(16), b = new Float64Array(4), row = new Float64Array(4);
      values.forEach((value, k) => {
        row.fill(0);
        let rest = value;
        row[symbols[k]!]! += 1 - 2 * bleed;
        for (const near of [k - 1, k + 1]) {
          if (near < 0 || near >= values.length) rest -= bleed * paper; else row[symbols[near]!]! += bleed;
        }
        for (let p = 0; p < 4; p++) { b[p]! += row[p]! * rest; for (let q = 0; q < 4; q++) a[p * 4 + q]! += row[p]! * row[q]!; }
      });
      const solved = solveSmall(a, b, 4);
      if (!solved || solved.some((level, i) => i > 0 && level <= solved[i - 1]!)) break;
      solved.forEach((level, i) => { levels[i] = level; });
    }
    if (!best || miss < best.miss) best = { symbols, miss };
  }
  if (!best) return null;
  const bytes = rsDecode(symbolsToBytes(best.symbols, HEADER_SYMBOL_BITS, HEADER_ENC_BYTES), HEADER_NSYM, []);
  return bytes && bytes.length >= HEADER_BYTES ? bytes : null;
}

/** The symbols whose levels, each with `bleed` of both neighbours' and paper past the ends, miss `values` least. */
function bestSequence(values: readonly number[], levels: readonly number[], paper: number, bleed: number): { symbols: number[]; miss: number } {
  const n = values.length;
  // A state is the pair (previous symbol, this symbol); the cost of module k is known once the next symbol is.
  let cost = new Float64Array(16).fill(Infinity);
  const from: Uint8Array[] = [];
  for (let s = 0; s < 4; s++) cost[12 + s] = 0;
  const level = (symbol: number): number => (symbol < 4 ? levels[symbol]! : paper);
  for (let k = 0; k < n; k++) {
    const next = new Float64Array(16).fill(Infinity);
    const back = new Uint8Array(16);
    for (let state = 0; state < 16; state++) {
      if (cost[state] === Infinity) continue;
      const before = k === 0 ? 4 : state >> 2, own = state & 3;
      for (let after = 0; after < 4; after++) {
        const beyond = k === n - 1 ? 4 : after;
        const expected = (1 - 2 * bleed) * level(own) + bleed * (level(before) + level(beyond));
        const total = cost[state]! + (values[k]! - expected) ** 2;
        const to = (own << 2) | after;
        if (total < next[to]!) { next[to] = total; back[to] = state; }
      }
    }
    cost = next;
    from.push(back);
  }
  let state = 0;
  for (let s = 1; s < 16; s++) if (cost[s]! < cost[state]!) state = s;
  const miss = cost[state]!;
  const symbols = new Array<number>(n);
  for (let k = n - 1; k >= 0; k--) {
    state = from[k]![state]!;
    symbols[k] = state & 3;
  }
  return { symbols, miss };
}

/** Solves `a x = b` of `n` unknowns by elimination, or null where it has no one answer. */
function solveSmall(a: Float64Array, b: Float64Array, n: number): number[] | null {
  const m = Array.from({ length: n }, (_, i) => [...a.subarray(i * n, (i + 1) * n), b[i]!]);
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(m[r]![i]!) > Math.abs(m[pivot]![i]!)) pivot = r;
    if (Math.abs(m[pivot]![i]!) < 1e-9) return null;
    [m[i], m[pivot]] = [m[pivot]!, m[i]!];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = m[r]![i]! / m[i]![i]!;
      for (let c = i; c <= n; c++) m[r]![c]! -= f * m[i]![c]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}
