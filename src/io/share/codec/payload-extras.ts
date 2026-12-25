/**
 * Optional records at the end of a map payload: what a code or a link carries beside its frame with
 * no frame of its own. A reader that knows none of this reads the frame as it always did, and a
 * reader that knows it skips every record whose id it does not know, so a new record is a new id
 * here and never a new frame.
 *
 * Wire, after the frame's own bytes:
 *   padding  zero bytes up to the frame's reach, the offset a frame's reader may read to: frame 10's
 *            arithmetic decoder reads zeros past its stream's end, so no record may stand where it
 *            still reads (`mix-coder.ts:MixIo.reach`); frames 3 to 9 are given `RANGE_PAD` zeros.
 *   records  each `id` (u8), `length` (u16, little-endian), then `length` bytes; ids in any order.
 *   footer   the records' length (u16, little-endian), the first eight bytes of the SHA-256 of
 *            everything before the footer (frame, padding and records), then 0x58 0x52.
 * The footer is found from the payload's end. Bytes that end otherwise, a length that reaches into
 * the frame's first bytes or a hash that differs are no extras: the payload is its frame alone. A
 * record that runs past the records' end ends the reading there, and of an id that stands twice the
 * first is taken. Nothing here refuses a payload: the frame vouches for the map by its own hash.
 */
import { concatBytes } from '../../../core/base/bytes';
import { sha256 } from '../../../platform/device/sha256';

/** The record ids in use; append-only. */
export const EXTRA_DESIGN_NOTES = 1;

const MAGIC = [0x58, 0x52] as const;
const HASH_BYTES = 8;
const FOOTER_BYTES = 2 + HASH_BYTES + MAGIC.length;
/** The magic, the frame byte and at least one byte of frame. */
const LEAST_FRAME_BYTES = 4;
/** Zero bytes after a frame whose reader reads no further than its own bytes (frames 3 to 9). */
export const RANGE_PAD = 4;
/** The longest a record's bytes and all the records together may be: a two-byte length. */
const LENGTH_MAX = 0xffff;

/** `frame` followed by `records`, each an id and its bytes; `reach` is the offset the frame's own
 *  reader may read to. No records gives `frame` itself, byte for byte. Throws where a record or the
 *  records together outgrow their two-byte length. */
export async function withExtras(frame: Uint8Array, reach: number, records: readonly (readonly [number, Uint8Array])[]): Promise<Uint8Array> {
  if (records.length === 0) return frame;
  const parts: Uint8Array[] = [];
  for (const [id, bytes] of records) {
    if (bytes.length > LENGTH_MAX) throw new Error('payload extras: a record exceeds its length field');
    parts.push(Uint8Array.of(id & 0xff, bytes.length & 0xff, bytes.length >>> 8), bytes);
  }
  const packed = concatBytes(parts);
  if (packed.length > LENGTH_MAX) throw new Error('payload extras: the records exceed their length field');
  const body = concatBytes([frame, new Uint8Array(Math.max(0, reach - frame.length)), packed]);
  const hash = (await sha256(body)).subarray(0, HASH_BYTES);
  return concatBytes([body, Uint8Array.of(packed.length & 0xff, packed.length >>> 8), hash, Uint8Array.from(MAGIC)]);
}

/** Where a payload's records start and end, by its footer's own account; null where its last bytes are no footer. */
function footerSpan(payload: Uint8Array): { from: number; to: number } | null {
  const end = payload.length;
  if (end < LEAST_FRAME_BYTES + FOOTER_BYTES || payload[end - 2] !== MAGIC[0] || payload[end - 1] !== MAGIC[1]) return null;
  const to = end - FOOTER_BYTES;
  const from = to - (payload[to]! | (payload[to + 1]! << 8));
  return from < LEAST_FRAME_BYTES ? null : { from, to };
}

/** The records between `from` and `to`, the first of each id. */
function readRecords(payload: Uint8Array, from: number, to: number): Map<number, Uint8Array> {
  const records = new Map<number, Uint8Array>();
  for (let at = from; at + 3 <= to;) {
    const id = payload[at]!;
    const length = payload[at + 1]! | (payload[at + 2]! << 8);
    if (at + 3 + length > to) break;
    if (!records.has(id)) records.set(id, payload.subarray(at + 3, at + 3 + length));
    at += 3 + length;
  }
  return records;
}

/** A payload's frame and the records after it. A payload without extras is its own frame; the frame of
 *  one with extras keeps the padding, which its reader reads as the zeros past its stream. */
export async function splitExtras(payload: Uint8Array): Promise<{ frame: Uint8Array; records: ReadonlyMap<number, Uint8Array> }> {
  const span = footerSpan(payload);
  if (!span) return { frame: payload, records: new Map() };
  const hash = (await sha256(payload.subarray(0, span.to))).subarray(0, HASH_BYTES);
  for (let i = 0; i < HASH_BYTES; i++) if (hash[i] !== payload[span.to + 2 + i]) return { frame: payload, records: new Map() };
  return { frame: payload.subarray(0, span.from), records: readRecords(payload, span.from, span.to) };
}
