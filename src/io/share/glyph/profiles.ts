import { codedBits } from './convolution';
import { CURRENT_GRID_ROWS, CURRENT_TOP_ROWS, GRID_COLS, RS_N, TALL_BOTTOM_ROWS } from './geometry';
import { LDPC_MIN_CHECKS } from './ldpc';
import { PRODUCT_FOUR, type RGB } from './palette';

export interface GlyphProfile {
  readonly id: number;
  readonly name: string;
  readonly bits: 2;
  readonly colors: 4;
  readonly div: 1 | 2 | 3 | 4 | 6;
  readonly dataCols: number;
  readonly palette: readonly RGB[];
  /** Payload bits to each parity bit where the data is one `ldpc.ts` codeword among pilot modules;
   *  absent where it is the convolutional code over Reed-Solomon blocks. A sparse profile's band is
   *  as high as its payload needs and carries a second finder pair under its data; a ribbon's is
   *  always 26 base rows. */
  readonly sparse?: number;
}

export interface GlyphPlan {
  readonly profile: GlyphProfile;
  readonly blocks: number;
  readonly dataBytes: number;
  readonly codewordBytes: number;
  readonly parityBytes: number;
  readonly streamBytes: number;
  readonly symbolCount: number;
  readonly moduleCount: number;
  /** Module rows of data. */
  readonly dataRows: number;
  /** Base rows of the whole raster. */
  readonly gridRows: number;
  /** Parity bits of a sparse profile's codeword; its payload bits are the payload's own. */
  readonly checks?: number;
}

/** The outer code's parity share, the same for every profile: it repairs bursts left by the soft
 *  convolutional decoder. The decoder replans from the payload length, so this is wire layout. */
const PARITY_SHARE = 0.125;

/** The most a ribbon is planned for, and the most the header's u16 length can name. */
const RIBBON_PAYLOAD_LIMIT = 12_000;
const SPARSE_PAYLOAD_LIMIT = 0xffff;

function profile(id: number, div: GlyphProfile['div'], sparse?: number): GlyphProfile {
  const name = sparse ? `tall 4-tone/${div} sparse ${sparse}:1` : `4-tone/${div}`;
  return { id, name, bits: 2, colors: 4, div, dataCols: GRID_COLS * div, palette: PRODUCT_FOUR, ...(sparse ? { sparse } : {}) };
}

const RIBBON_PROFILES: readonly GlyphProfile[] = [profile(32, 1), profile(33, 2), profile(34, 3), profile(35, 4), profile(36, 6)];

/** The sparse profiles: a band as tall as its payload needs whose data is one sparse codeword read
 *  through an equaliser fitted on pilot modules. 3 px modules at five payload bits to a parity bit,
 *  4 px modules at five, and 4 px modules at one, for the pages too tall for the others. */
export const SPARSE_PROFILES: readonly GlyphProfile[] = [profile(37, 4, 5), profile(38, 3, 5), profile(39, 3, 1)];

/** Every profile a reader knows, by wire id. */
export const KNOWN_PROFILES: readonly GlyphProfile[] = [...RIBBON_PROFILES, ...SPARSE_PROFILES];

/** A sparse profile's pilots: every eighth module of every eighth data row, alternate rows offset by four. */
export function isPilot(col: number, row: number): boolean {
  return (row & 7) === 4 && ((col + ((row >> 3) & 1) * 4) & 7) === 2;
}

/** The tone a pilot shows, fixed by its place so a reader knows it before reading anything. */
export function pilotTone(col: number, row: number): number {
  let hash = Math.imul(col + 1, 0x9e3779b1) ^ Math.imul(row + 1, 0x85ebca6b);
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x2c1b3c6d);
  return (hash >>> 28) & 3;
}

/** Modules of `rows` data rows that are not pilots. */
function sparseSlots(rows: number, cols: number): number {
  let pilots = 0;
  for (let row = 4; row < rows; row += 8) for (let col = 0; col < cols; col++) if (isPilot(col, row)) pilots++;
  return rows * cols - pilots;
}

/** The data modules of a sparse plan in the order its code symbols take them: a fixed stride across
 *  the non-pilot modules, so neighbouring code bits stand far apart. */
export function sparseOrder(plan: GlyphPlan): Int32Array {
  const cols = plan.profile.dataCols;
  const slots = new Int32Array(sparseSlots(plan.dataRows, cols));
  let count = 0;
  for (let row = 0; row < plan.dataRows; row++) for (let col = 0; col < cols; col++) if (!isPilot(col, row)) slots[count++] = row * cols + col;
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  let stride = Math.max(1, Math.floor(count * 0.6180339887498949));
  while (gcd(stride, count) !== 1) stride++;
  const order = new Int32Array(count);
  for (let i = 0, at = 0; i < count; i++, at = (at + stride) % count) order[i] = slots[at]!;
  return order;
}

/** The fewest base rows of data a sparse band stands on, whatever its payload: enough rows of pilots
 *  to fit the whole equaliser. Reader and writer both derive a band's rows, so this is wire layout. */
const SPARSE_MIN_ROWS = 16;

function planSparse(payloadLen: number, profile: GlyphProfile): GlyphPlan {
  const checks = Math.max(LDPC_MIN_CHECKS, Math.ceil(payloadLen * 8 / profile.sparse!));
  const symbolCount = Math.ceil((payloadLen * 8 + checks) / profile.bits);
  let baseRows = Math.max(SPARSE_MIN_ROWS, Math.ceil(symbolCount / (profile.dataCols * profile.div)));
  while (sparseSlots(baseRows * profile.div, profile.dataCols) < symbolCount) baseRows++;
  const dataRows = baseRows * profile.div;
  return { profile, blocks: 1, dataBytes: payloadLen, codewordBytes: payloadLen, parityBytes: 0, streamBytes: payloadLen, symbolCount,
    dataRows, gridRows: CURRENT_TOP_ROWS + baseRows + TALL_BOTTOM_ROWS, moduleCount: dataRows * profile.dataCols, checks };
}

export function planFor(payloadLen: number, profile: GlyphProfile): GlyphPlan | null {
  const limit = profile.sparse ? SPARSE_PAYLOAD_LIMIT : RIBBON_PAYLOAD_LIMIT;
  if (!Number.isInteger(payloadLen) || payloadLen < 1 || payloadLen > limit) return null;
  if (profile.sparse) return planSparse(payloadLen, profile);
  const target = PARITY_SHARE;
  const blocks = Math.ceil(payloadLen / Math.floor(RS_N * (1 - target)));
  const dataBytes = Math.ceil(payloadLen / blocks);
  const parityBytes = Math.ceil(dataBytes * target / (1 - target));
  const codewordBytes = dataBytes + parityBytes;
  const streamBytes = blocks * codewordBytes;
  const symbolCount = Math.ceil(codedBits(streamBytes) / profile.bits);
  const dataRows = (CURRENT_GRID_ROWS - CURRENT_TOP_ROWS) * profile.div;
  if (symbolCount > dataRows * profile.dataCols) return null;
  return { profile, blocks, dataBytes, codewordBytes, parityBytes, streamBytes, symbolCount,
    dataRows, gridRows: CURRENT_GRID_ROWS, moduleCount: dataRows * profile.dataCols };
}

/** The first ribbon that holds the payload, as every released build writes it; a picture's code is
 *  planned for its page instead (`planner.ts`). */
export function choosePlan(payloadLen: number): GlyphPlan | null {
  for (const profile of RIBBON_PROFILES) {
    const plan = planFor(payloadLen, profile);
    if (plan) return plan;
  }
  return null;
}

/** Center the active rows without spending parity on empty capacity. */
export function dataCellAt(k: number, plan: GlyphPlan): { col: number; row: number } {
  const cols = plan.profile.dataCols;
  const row = Math.floor(k / cols);
  const rowLength = Math.min(cols, plan.symbolCount - row * cols);
  return {
    col: k % cols + Math.floor((cols - rowLength) / 2),
    row: row + Math.floor((plan.dataRows - Math.ceil(plan.symbolCount / cols)) / 2),
  };
}
