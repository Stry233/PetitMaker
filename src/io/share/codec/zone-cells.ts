/** The zone cells record of payload frame 9: the cells of every zone an annotation record names, in
 *  the record's item order, as one range-coded stream. A zone travels as its bounding box and one bit
 *  per box cell, each coded under the cells to its left and above it, so a painted area costs about
 *  its outline; a zone too sparse for its box lists its cells. Cells are read back once each, in row
 *  order (by y, then x), whatever order they were painted in. */
import type { MacroCoord } from '../../../core/model/types';
import { ImportError } from '../../save/admission/import-error';
import { ShareTooLargeError } from '../errors';
import { BitModel, RangeDecoder, RangeEncoder, unzigzag, zigzag } from './bitio';
import { ByteWriter } from './bytes';

/** Field widths in bits: a zigzagged coordinate, a box side less one, a listed zone's count less one. */
const COORD_BITS = 13, SIDE_BITS = 13, COUNT_BITS = 15;
/** A zone is listed when its box holds more than this many cells for each of its own. Measured, cells
 *  scattered by chance cost less in a box up to about 700, outlines and areas far apart well beyond. */
const SPARSE_BOX_PER_CELL = 512;
/** The most box cells one record spans and the most cells its zones hold between them, which bound
 *  a reader's work and memory. The annotation JSON's own bound held about as many cells. */
const BOX_CELLS_MAX = 4 * 1024 * 1024, ZONE_CELLS_MAX = 256 * 1024;
const FORM_BOX = 0, FORM_LIST = 1;

/** `cells` once each, in row order. */
function rowOrder(cells: readonly MacroCoord[]): MacroCoord[] {
  const sorted = [...cells].sort((a, b) => a.y - b.y || a.x - b.x);
  return sorted.filter((c, i) => i === 0 || c.x !== sorted[i - 1]!.x || c.y !== sorted[i - 1]!.y);
}

/** One model per reading of the four cells already coded around a box cell. */
const neighbourModels = (): BitModel[] => Array.from({ length: 16 }, () => new BitModel());

/** A box's cells with an empty column on each side and an empty row above, so every neighbour of a
 *  box cell has an index; cell (x, y) stands at `(y + 1) * stride + x + 1`. */
function paddedBox(w: number, h: number): { bits: Uint8Array; stride: number } {
  return { bits: new Uint8Array((w + 2) * (h + 1)), stride: w + 2 };
}

/** Which model codes the cell at `i`: its left, upper left, upper and upper right neighbours. */
const neighbours = (bits: Uint8Array, stride: number, i: number): number =>
  bits[i - 1]! | (bits[i - stride - 1]! << 1) | (bits[i - stride]! << 2) | (bits[i - stride + 1]! << 3);

/** The zone cells record of `zones`, and each zone's cells as the record's reader lists them. */
export function encodeZoneCells(zones: readonly (readonly MacroCoord[])[]): { record: Uint8Array; cells: MacroCoord[][] } {
  const enc = new RangeEncoder();
  const models = neighbourModels();
  const out: MacroCoord[][] = [];
  let spanned = 0, held = 0;
  const bound = (boxCells: number, cells: number): void => {
    spanned += boxCells;
    held += cells;
    if (spanned > BOX_CELLS_MAX || held > ZONE_CELLS_MAX) throw new ShareTooLargeError('Annotation data exceeds the PetitGlyph safety limit.');
  };
  for (const zone of zones) {
    const cells = rowOrder(zone);
    out.push(cells);
    if (cells.length === 0 || cells.length > 1 << COUNT_BITS) throw new Error('payload: a zone holds no cells or too many');
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of cells) {
      if (!Number.isInteger(c.x) || !Number.isInteger(c.y) || zigzag(c.x) >= 1 << COORD_BITS || zigzag(c.y) >= 1 << COORD_BITS) throw new Error('payload: a zone cell lies off the grid');
      x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x);
      y0 = Math.min(y0, c.y); y1 = Math.max(y1, c.y);
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    // A box the record has no room left for is listed too, so the box bound refuses no zone.
    if (w * h > cells.length * SPARSE_BOX_PER_CELL || spanned + w * h > BOX_CELLS_MAX) {
      bound(0, cells.length);
      enc.encodeDirect(FORM_LIST, 1);
      enc.encodeDirect(cells.length - 1, COUNT_BITS);
      for (const c of cells) { enc.encodeDirect(zigzag(c.x), COORD_BITS); enc.encodeDirect(zigzag(c.y), COORD_BITS); }
      continue;
    }
    bound(w * h, cells.length);
    enc.encodeDirect(FORM_BOX, 1);
    enc.encodeDirect(zigzag(x0), COORD_BITS);
    enc.encodeDirect(zigzag(y0), COORD_BITS);
    enc.encodeDirect(w - 1, SIDE_BITS);
    enc.encodeDirect(h - 1, SIDE_BITS);
    const { bits, stride } = paddedBox(w, h);
    for (const c of cells) bits[(c.y - y0 + 1) * stride + c.x - x0 + 1] = 1;
    for (let y = 0; y < h; y++) {
      for (let x = 0, i = (y + 1) * stride + 1; x < w; x++, i++) enc.encodeBit(models[neighbours(bits, stride, i)]!, bits[i] as 0 | 1);
    }
  }
  return { record: enc.finish(), cells: out };
}

/** The cells of `count` zones as `encodeZoneCells` wrote them. The record is read before the content
 *  hash vouches for it, so a stream asking for more than a record may hold is damage. */
export function decodeZoneCells(record: Uint8Array, count: number): MacroCoord[][] {
  const dec = new RangeDecoder(record);
  const models = neighbourModels();
  const out: MacroCoord[][] = [];
  let spanned = 0, held = 0;
  const bound = (boxCells: number, cells: number): void => {
    spanned += boxCells;
    held += cells;
    if (spanned > BOX_CELLS_MAX || held > ZONE_CELLS_MAX) throw new ImportError('corrupt', 'Zone cells record exceeds its bound.');
  };
  for (let z = 0; z < count; z++) {
    const cells: MacroCoord[] = [];
    out.push(cells);
    if (dec.decodeDirect(1) === FORM_LIST) {
      const n = dec.decodeDirect(COUNT_BITS) + 1;
      bound(0, n);
      for (let i = 0; i < n; i++) cells.push({ x: unzigzag(dec.decodeDirect(COORD_BITS)), y: unzigzag(dec.decodeDirect(COORD_BITS)) });
      continue;
    }
    const x0 = unzigzag(dec.decodeDirect(COORD_BITS)), y0 = unzigzag(dec.decodeDirect(COORD_BITS));
    const w = dec.decodeDirect(SIDE_BITS) + 1, h = dec.decodeDirect(SIDE_BITS) + 1;
    bound(w * h, 0);
    const { bits, stride } = paddedBox(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0, i = (y + 1) * stride + 1; x < w; x++, i++) {
        if (!dec.decodeBit(models[neighbours(bits, stride, i)]!)) continue;
        bound(0, 1);
        bits[i] = 1;
        cells.push({ x: x0 + x, y: y0 + y });
      }
    }
  }
  return out;
}

/** What the content hash covers of the zones' cells: each zone's count, then its cells as the reader
 *  lists them, x then y. */
export function zoneCellsBytes(zones: readonly (readonly MacroCoord[])[]): Uint8Array {
  const w = new ByteWriter();
  for (const cells of zones) {
    w.u32(cells.length);
    for (const c of cells) { w.i16(c.x); w.i16(c.y); }
  }
  return w.toBytes();
}
