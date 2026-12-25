import {
  GRID_COLS, TOP_ROWS, CURRENT_TOP_ROWS, bandSize, HEADER_NSYM, HEADER_BYTES, HEADER_VERSION, HEADER_OFFSET,
  HEADER_SYMBOL_BITS, FINDER, CALIB_CELLS,
  calibrationRect, headerModuleAt,
} from './geometry';
import { PRODUCT_HEADER_LEVELS, PRODUCT_INK, PRODUCT_PAPER, type RGB } from './palette';
import { dataCellAt, choosePlan, isPilot, pilotTone, sparseOrder, type GlyphPlan, type GlyphProfile } from './profiles';
import { ldpcCode, ldpcEncode } from './ldpc';
import { rsEncode } from './rs';
import { interleaveBlocks } from './interleave';
import { bytesToSymbols } from './bitpack';
import { convolutionEncode } from './convolution';
import { crc32 } from '../../../core/base/crc32';

interface EncodedGlyph {
  rgba: Uint8Array;
  width: number;
  height: number;
  profile: GlyphProfile;
  plan: GlyphPlan;
}

/** Build version(u8), transport id(u8), payload length(u16 LE), and CRC-32(u32 LE). */
export function buildHeaderBytes(version: number, transportId: number, payload: Uint8Array): Uint8Array {
  if (version < 0 || version > 0xff || transportId < 0 || transportId > 0xff || payload.length > 0xffff) {
    throw new Error('PetitGlyph header field is out of range');
  }
  const out = new Uint8Array(HEADER_BYTES);
  const view = new DataView(out.buffer);
  view.setUint8(HEADER_OFFSET.version, version);
  view.setUint8(HEADER_OFFSET.tier, transportId);
  view.setUint16(HEADER_OFFSET.payloadLen, payload.length, true);
  view.setUint32(HEADER_OFFSET.crc, crc32(payload) >>> 0, true);
  return out;
}

/** XOR-whiten a stream against a deterministic LCG. Applying it twice restores the input. */
export function whiten(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  let state = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    out[i] = bytes[i]! ^ (state >>> 24);
  }
  return out;
}

/** An RGBA pixel buffer and its size. */
interface Raster { rgba: Uint8Array; width: number; height: number }

/** A pixel box from (x0, y0) to (x1, y1), exclusive at the far edge. */
interface Box { x0: number; y0: number; x1: number; y1: number }

function fillRect(img: Raster, box: Box, color: RGB): void {
  const { rgba, width, height } = img;
  const { x0, y0, x1, y1 } = box;
  const xa = Math.max(0, Math.floor(x0));
  const xb = Math.min(width, Math.ceil(x1));
  const ya = Math.max(0, Math.floor(y0));
  const yb = Math.min(height, Math.ceil(y1));
  for (let y = ya; y < yb; y++) {
    for (let x = xa; x < xb; x++) {
      const index = (y * width + x) * 4;
      rgba[index] = color[0];
      rgba[index + 1] = color[1];
      rgba[index + 2] = color[2];
      rgba[index + 3] = 255;
    }
  }
}

function fillRoundedRect(img: Raster, box: Box, radius: number, color: RGB): void {
  const { rgba, width, height } = img;
  const { x0, y0, x1, y1 } = box;
  const xa = Math.max(0, Math.floor(x0));
  const xb = Math.min(width, Math.ceil(x1));
  const ya = Math.max(0, Math.floor(y0));
  const yb = Math.min(height, Math.ceil(y1));
  for (let y = ya; y < yb; y++) {
    for (let x = xa; x < xb; x++) {
      const dx = Math.max(x0 + radius - x - 0.5, 0, x + 0.5 - (x1 - radius));
      const dy = Math.max(y0 + radius - y - 0.5, 0, y + 0.5 - (y1 - radius));
      if (dx * dx + dy * dy > radius * radius) continue;
      const index = (y * width + x) * 4;
      rgba[index] = color[0];
      rgba[index + 1] = color[1];
      rgba[index + 2] = color[2];
      rgba[index + 3] = 255;
    }
  }
}

function paintCurrentChrome(img: Raster, profile: GlyphProfile, payload: Uint8Array, moduleBase: number): void {
  const { width, height } = img;
  fillRect(img, { x0: 0, y0: 0, x1: width, y1: height }, PRODUCT_PAPER);
  // A sparse band's second pair sits in its last three rows, so a reader measures the row pitch between the pairs.
  for (const y0 of profile.sparse ? [0, height - FINDER * moduleBase] : [0]) {
    const y1 = y0 + TOP_ROWS * moduleBase;
    fillRoundedRect(img, { x0: 0, y0, x1: FINDER * moduleBase, y1 }, FINDER * moduleBase / 2, PRODUCT_INK);
    fillRoundedRect(img, { x0: (GRID_COLS - FINDER) * moduleBase, y0, x1: width, y1 }, FINDER * moduleBase / 2, PRODUCT_INK);
  }

  for (let i = 0; i < profile.palette.length; i++) {
    const { col, row } = calibrationRect(i);
    fillRoundedRect(img, {
      x0: col * moduleBase + 1, y0: row * moduleBase + 1,
      x1: (col + CALIB_CELLS) * moduleBase - 1, y1: (row + CALIB_CELLS) * moduleBase - 1,
    }, 4, profile.palette[i]!);
  }

  const header = bytesToSymbols(
    rsEncode(buildHeaderBytes(HEADER_VERSION, profile.id, payload), HEADER_NSYM),
    HEADER_SYMBOL_BITS,
  );
  for (let k = 0; k < header.length; k++) {
    const { col, row } = headerModuleAt(k);
    fillRoundedRect(img, {
      x0: col * moduleBase + 1, y0: row * moduleBase + 1,
      x1: (col + 1) * moduleBase - 1, y1: (row + 1) * moduleBase - 1,
    }, moduleBase / 4, PRODUCT_HEADER_LEVELS[header[k]!]!);
  }
}

/** The two-bit value each tone carries, darkest first, and the tone of each value: neighbouring tones differ in one bit. */
const TONE_BITS = [0, 1, 3, 2] as const;

/** The bits a sparse codeword is XORed with on the picture, so no payload draws a flat or periodic band. */
export function sparseMask(length: number): Uint8Array {
  const out = new Uint8Array(length);
  let state = 0x9e3779b9;
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = state >>> 31;
  }
  return out;
}

/** The tone of every data module of a sparse plan: the codeword's symbols in `sparseOrder`, pilots
 *  at their places and seeded tones on the modules the codeword leaves over. */
function sparseModules(payload: Uint8Array, plan: GlyphPlan): Uint8Array {
  const { profile } = plan;
  const info = new Uint8Array(payload.length * 8);
  for (let i = 0; i < info.length; i++) info[i] = (payload[i >>> 3]! >>> (7 - (i & 7))) & 1;
  const bits = ldpcEncode(ldpcCode(info.length, plan.checks!), info);
  const mask = sparseMask(plan.symbolCount * 2);
  const order = sparseOrder(plan);
  const modules = new Uint8Array(plan.moduleCount);
  for (let i = 0; i < order.length; i++) {
    modules[order[i]!] = i < plan.symbolCount
      ? TONE_BITS[((bits[i * 2]! ^ mask[i * 2]!) << 1) | ((bits[i * 2 + 1] ?? 0) ^ mask[i * 2 + 1]!)]!
      : pilotTone(i, plan.dataRows);
  }
  for (let row = 4; row < plan.dataRows; row += 8) {
    for (let col = 0; col < profile.dataCols; col++) if (isPilot(col, row)) modules[row * profile.dataCols + col] = pilotTone(col, row);
  }
  return modules;
}

/** Encode `payload` as the band `plan` lays out for it. */
export function encodePlannedGlyph(payload: Uint8Array, moduleBase: number, plan: GlyphPlan): EncodedGlyph {
  const { profile } = plan;
  const { width, height } = bandSize(moduleBase, plan.gridRows);
  const rgba = new Uint8Array(width * height * 4);
  const img: Raster = { rgba, width, height };
  paintCurrentChrome(img, profile, payload, moduleBase);
  if (profile.sparse) {
    paintModules(img, plan, moduleBase, sparseModules(payload, plan));
    return { rgba, width, height, profile, plan };
  }

  const padded = new Uint8Array(plan.blocks * plan.dataBytes);
  padded.set(payload);
  const blocks: Uint8Array[] = [];
  for (let block = 0; block < plan.blocks; block++) {
    const data = padded.subarray(block * plan.dataBytes, (block + 1) * plan.dataBytes);
    blocks.push(rsEncode(data, plan.parityBytes));
  }
  const bits = convolutionEncode(whiten(interleaveBlocks(blocks)));
  const symbols: number[] = [];
  for (let i = 0; i < bits.length; i += 2) {
    const value = (bits[i]! << 1) | (bits[i + 1] ?? 0);
    symbols.push([0, 1, 3, 2][value]!);
  }
  // Readers sample only active cells; repeat the coded pattern across unused capacity.
  const modules = Uint8Array.from({ length: plan.moduleCount }, (_, k) => symbols[k % symbols.length]!);
  for (let k = 0; k < symbols.length; k++) {
    const { col, row } = dataCellAt(k, plan);
    modules[row * profile.dataCols + col] = symbols[k]!;
  }
  paintModules(img, plan, moduleBase, modules);
  return { rgba, width, height, profile, plan };
}

function paintModules(img: Raster, plan: GlyphPlan, moduleBase: number, modules: Uint8Array): void {
  const { profile } = plan;
  const size = moduleBase / profile.div;
  for (let k = 0; k < modules.length; k++) {
    const col = k % profile.dataCols;
    const row = Math.floor(k / profile.dataCols);
    const x = col * size;
    const y = CURRENT_TOP_ROWS * moduleBase + row * size;
    fillRect(img, { x0: Math.round(x), y0: Math.round(y), x1: Math.round(x + size), y1: Math.round(y + size) }, profile.palette[modules[k]!]!);
  }
}

/** Encode a v3 band as the first ribbon that holds the payload. */
export function encodeGlyph(payload: Uint8Array, moduleBase: number): EncodedGlyph | null {
  const plan = choosePlan(payload.length);
  return plan ? encodePlannedGlyph(payload, moduleBase, plan) : null;
}
