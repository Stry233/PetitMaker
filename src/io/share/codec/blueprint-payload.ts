/** The blueprint set frame: a set of blueprint records carried by the same PetitGlyph band as a map,
 *  told apart by its frame byte (`payload.ts:BLUEPRINT_FRAMES_FROM`). The records travel as one
 *  columnar record, deflated, under a SHA-256 and the catalog signature. */
import { CORNER_TRIMS, ROTATIONS, type Corners } from '../../../core/model/types';
import { isIsletCell } from '../../../core/model/blueprint';
import { SQUARE_CORNERS } from '../../../core/model/corners';
import { sha256 } from '../../../platform/device/sha256';
import { catalogHash } from '../../save/records/catalog-signature';
import { ImportError } from '../../save/admission/import-error';
import { BLUEPRINT_FILE_MAX_RECORDS, BLUEPRINT_FILE_VERSION, type BlueprintRecord } from '../../blueprint/format';
import { admitBlueprintFile, type BlueprintFile } from '../../blueprint/codec';
import { ShareTooLargeError } from '../errors';
import { CompressionMethod, deflate, inflate } from './zlib';
import { ByteReader, ByteWriter } from './bytes';
import { SHARE_CATALOG_LIMIT, SHARE_CATALOG_ORDER, readCatalogIndex, shareCatalogIndex, writeCatalogIndex } from './catalog-order';
import { footprintsBytes, readFootprints } from './footprints-record';
import {
  BLUEPRINT_FRAMES_FROM, decodeProvenanceRecord, encodeProvenanceRecord,
  type ProvenanceInfo, type ShareCodeMeta,
} from './payload';

const MAGIC0 = 0x50; // 'P'
const MAGIC1 = 0x32; // '2'
/** Frame 64 is the first blueprint set frame. Its layout: magic, frame byte, catalog signature
 *  (u32), provenance record (blob8), SHA-256 of all of them and the rest (`contentBytes`), footprints record
 *  (blob16, as frame 8 writes it, empty when no item needs one), then the set record raw-deflated
 *  (blob16), and nothing after. */
const BLUEPRINT_FRAME_VERSION = BLUEPRINT_FRAMES_FROM;

/** A cell's kind byte: 0 for a null cell, else its terrain type in the low two bits with flags for
 *  the fields that follow it in the cell extras column. */
const CELL_TYPE_MASK = 3, CELL_CORNERS = 4, CELL_PATCH_ONLY = 8, CELL_PATCH_BASE = 16;
/** An object's attribute byte: its quarter turns in the low two bits, flags for the fields that
 *  follow it in the object extras column, and its rise in the high four bits. */
const OBJ_SPAN = 4, OBJ_CORNERS = 8, OBJ_RISE_SHIFT = 4;
/** A head's id kind: a lowercase hyphenated UUID as its sixteen bytes, or any other id as text. */
const ID_UUID = 0, ID_TEXT = 1;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Saved times travel in milliseconds as a u48. */
const SAVED_AT_MAX = 2 ** 48 - 1;
/** The set record's bound once inflated: the largest file, each blueprint at a generous size. */
const SET_RECORD_MAX_BYTES = BLUEPRINT_FILE_MAX_RECORDS * 128 * 1024;
const SET_RECORD_MAX_RATIO = 256;

/** What a blueprint set code records about the build that wrote it. */
type BlueprintShareMeta = Pick<ShareCodeMeta, 'appVersion' | 'createdAt'>;

interface EncodedBlueprintSet {
  readonly payload: Uint8Array;
  /** Objects left out because their item has no place in the share order (an item this build reads
   *  from a newer file but cannot name). */
  readonly omitted: number;
}

interface DecodedBlueprintSet {
  /** The records as a version 2 blueprint file would hold them: each names the folder it lands in,
   *  and one naming none lands in its author's folder. Thumbnails are empty; the receiver draws them. */
  readonly file: BlueprintFile;
  readonly provenance: ProvenanceInfo;
  readonly catalogHash: number;
  /** Objects passed over because their item is newer than this build's share order. */
  readonly unknownItems: number;
}

/** Whether `bytes` is a blueprint set frame of any version, by its frame byte alone. */
export function isBlueprintPayload(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === MAGIC0 && bytes[1] === MAGIC1 && bytes[2]! >= BLUEPRINT_FRAMES_FROM;
}

const cornersCode = (c: Corners): number => c.reduce((n, t, i) => n | (CORNER_TRIMS.indexOf(t) << (3 * i)), 0);
const codeCorners = (v: number): string[] => [0, 1, 2, 3].map((i) => CORNER_TRIMS[(v >> (3 * i)) & 7] ?? '');

function writeId(w: ByteWriter, id: string): void {
  if (!UUID.test(id)) {
    w.u8(ID_TEXT);
    w.str8(id);
    return;
  }
  w.u8(ID_UUID);
  const hex = id.replace(/-/g, '');
  for (let i = 0; i < 32; i += 2) w.u8(parseInt(hex.slice(i, i + 2), 16));
}

function readId(r: ByteReader): string {
  const kind = r.u8();
  if (kind === ID_TEXT) return r.str8();
  if (kind !== ID_UUID) throw new ImportError('corrupt', 'Malformed blueprint id.');
  const hex = Array.from(r.raw(16), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Unambiguous hash input: the frame byte and the catalog signature, then the provenance record,
 *  the footprints and the plain set record, each length-prefixed, so a code cannot be read as another
 *  kind or another set. */
function contentBytes(version: number, catalog: number, provenance: Uint8Array, footprints: Uint8Array, set: Uint8Array): Uint8Array {
  const w = new ByteWriter();
  w.u8(version);
  w.u32(catalog);
  for (const part of [provenance, footprints, set]) {
    w.u32(part.length);
    w.raw(part);
  }
  return w.toBytes();
}

/**
 * The plain set record: a u16 count, then each blueprint's head (id, name, author, origin and folder
 * as str8, empty for none; saved time; `w`, `h`; object count), then columns across the whole set so
 * like bytes sit together: cell kinds, cell rises, cell extras (corners as a u16 of 3-bit trims, then
 * the support rise), object catalog indices (`writeCatalogIndex`: u8, past the escape a u16), x as
 * `2x + 2` in a u8, y as the step in `2y` from the blueprint's previous object (the first from 0)
 * modulo 256, attributes, and object extras (span length u16, corners u16), objects in body order.
 */
function setRecord(
  records: readonly BlueprintRecord[], indexOf: (id: string) => number,
): { bytes: Uint8Array; shared: { catalogId: string }[]; omitted: number } {
  const head = new ByteWriter(), kinds = new ByteWriter(), rises = new ByteWriter(), cellExtras = new ByteWriter();
  const ids = new ByteWriter(), xs = new ByteWriter(), ys = new ByteWriter(), attrs = new ByteWriter(), objExtras = new ByteWriter();
  const shared: { catalogId: string }[] = [];
  let omitted = 0;
  head.u16(records.length);
  for (const r of records) {
    const { w, h, cells, objects } = r.body;
    const kept = objects.filter((o) => {
      const index = indexOf(o.catalogId);
      return index >= 0 && index < SHARE_CATALOG_LIMIT;
    });
    omitted += objects.length - kept.length;
    writeId(head, r.id);
    for (const text of [r.name, r.author, r.origin, r.folder]) head.str8(text ?? '');
    const savedAt = Math.min(SAVED_AT_MAX, Math.max(0, Math.round(r.savedAt)));
    head.u32(savedAt % 2 ** 32);
    head.u16(Math.floor(savedAt / 2 ** 32));
    head.u8(w);
    head.u8(h);
    head.u16(kept.length);
    for (const cell of cells) {
      if (!cell) { kinds.u8(0); continue; }
      // Kind 0 is a null cell, so square land in water writes its corners.
      const c = isIsletCell(cell) && !cell.corners ? { ...cell, corners: [...SQUARE_CORNERS] as Corners } : cell;
      kinds.u8(c.type | (c.corners ? CELL_CORNERS : 0) | (c.patchOnly ? CELL_PATCH_ONLY : 0) | (c.patchBase !== undefined ? CELL_PATCH_BASE : 0));
      rises.u8(c.rise);
      if (c.corners) cellExtras.u16(cornersCode(c.corners));
      if (c.patchBase !== undefined) cellExtras.u8(c.patchBase);
    }
    let row = 0;
    for (const o of kept) {
      writeCatalogIndex(indexOf(o.catalogId), (v) => ids.u8(v), (v) => ids.u16(v));
      xs.u8(o.x * 2 + 2);
      ys.u8((o.y * 2 - row) & 0xff);
      row = o.y * 2;
      attrs.u8(ROTATIONS.indexOf(o.rotation) | (o.spanLength !== undefined ? OBJ_SPAN : 0) | (o.corners ? OBJ_CORNERS : 0) | (o.rise << OBJ_RISE_SHIFT));
      if (o.spanLength !== undefined) objExtras.u16(o.spanLength);
      if (o.corners) objExtras.u16(cornersCode(o.corners));
      shared.push(o);
    }
  }
  const out = new ByteWriter();
  out.raw(head.toBytes());
  for (const column of [kinds, rises, cellExtras, ids, xs, ys, attrs, objExtras]) out.raw(column.toBytes());
  return { bytes: out.toBytes(), shared, omitted };
}

interface Head { id: string; name: string; author: string; origin: string; folder: string; savedAt: number; w: number; h: number; objects: number }

/** The records a plain set record holds, in the shape a blueprint file writes them, for the file's
 *  admission; an object whose index names no item is passed over and counted. */
function readSetRecord(bytes: Uint8Array, recorded: Record<string, [number, number]>, appVersion: string): { records: unknown[]; unknownItems: number } {
  const r = new ByteReader(bytes, () => new ImportError('corrupt', 'Malformed blueprint set record.'));
  const count = r.u16();
  if (count > BLUEPRINT_FILE_MAX_RECORDS) throw new ImportError('corrupt', 'Too many blueprints in one code.');
  const heads: Head[] = [];
  for (let i = 0; i < count; i++) {
    const id = readId(r);
    const [name, author, origin, folder] = [r.str8(), r.str8(), r.str8(), r.str8()] as [string, string, string, string];
    const savedAt = r.u32() + r.u16() * 2 ** 32;
    heads.push({ id, name, author, origin, folder, savedAt, w: r.u8(), h: r.u8(), objects: r.u16() });
  }
  const kinds = heads.map((hd) => Array.from(r.raw((hd.w + 1) * (hd.h + 1))));
  const rises = heads.map((_, i) => kinds[i]!.map((k) => (k === 0 ? 0 : r.u8())));
  const cells = heads.map((_, i) => kinds[i]!.map((k, j) => {
    if (k === 0) return null;
    const cell: Record<string, unknown> = { type: k & CELL_TYPE_MASK, rise: rises[i]![j] };
    if (k & CELL_CORNERS) cell.corners = codeCorners(r.u16());
    if (k & CELL_PATCH_ONLY) cell.patchOnly = true;
    if (k & CELL_PATCH_BASE) cell.patchBase = r.u8();
    if (k & ~(CELL_TYPE_MASK | CELL_CORNERS | CELL_PATCH_ONLY | CELL_PATCH_BASE)) throw new ImportError('corrupt', 'Malformed blueprint cell.');
    return cell;
  }));
  const items = heads.map((hd) => Array.from({ length: hd.objects }, () => SHARE_CATALOG_ORDER[readCatalogIndex(() => r.u8(), () => r.u16())]));
  const xs = heads.map((hd) => Array.from(r.raw(hd.objects), (b) => (b - 2) / 2));
  const ys = heads.map((hd) => {
    let row = 0;
    return Array.from(r.raw(hd.objects), (b) => {
      row = (row + b) & 0xff;
      return (row >= 0x80 ? row - 0x100 : row) / 2;
    });
  });
  const attrs = heads.map((hd) => Array.from(r.raw(hd.objects)));
  let unknownItems = 0;
  const records = heads.map((hd, i) => {
    const objects: unknown[] = [];
    attrs[i]!.forEach((a, j) => {
      const o: Record<string, unknown> = {
        catalogId: items[i]![j], x: xs[i]![j], y: ys[i]![j], rotation: ROTATIONS[a & 3], rise: a >> OBJ_RISE_SHIFT,
      };
      if (a & OBJ_SPAN) o.spanLength = r.u16();
      if (a & OBJ_CORNERS) o.corners = codeCorners(r.u16());
      if (o.catalogId === undefined) unknownItems++;
      else objects.push(o);
    });
    return {
      id: hd.id, name: hd.name, author: hd.author, origin: hd.origin, folder: hd.folder, savedAt: hd.savedAt, appVersion,
      body: { w: hd.w, h: hd.h, cells: cells[i], objects, footprints: recorded },
      thumbs: {},
    };
  });
  if (r.remaining() > 0) throw new ImportError('corrupt', 'Trailing bytes in the blueprint set record.');
  return { records, unknownItems };
}

/** Build and verify the code of `records`, each named, filed and authored as a blueprint file
 *  names them. `order` is the share order the code is written in, this build's by default. */
export async function encodeBlueprintPayload(
  records: readonly BlueprintRecord[], meta: BlueprintShareMeta, order: readonly string[] = SHARE_CATALOG_ORDER,
): Promise<EncodedBlueprintSet> {
  const indexOf = order === SHARE_CATALOG_ORDER ? shareCatalogIndex : (id: string) => order.indexOf(id);
  const set = setRecord(records, indexOf);
  const footprints = footprintsBytes(set.shared, indexOf);
  const compressed = await deflate(set.bytes, CompressionMethod.DeflateRaw);
  if (compressed.length > 0xffff) throw new ShareTooLargeError('Blueprint set exceeds the PetitGlyph frame limit.');
  const w = new ByteWriter();
  w.u8(MAGIC0);
  w.u8(MAGIC1);
  w.u8(BLUEPRINT_FRAME_VERSION);
  const catalog = catalogHash();
  const provenance = encodeProvenanceRecord(null, { ...meta, saveVersion: BLUEPRINT_FILE_VERSION });
  w.u32(catalog);
  w.blob8(provenance);
  w.raw(await sha256(contentBytes(BLUEPRINT_FRAME_VERSION, catalog, provenance, footprints, set.bytes)));
  w.blob16(footprints);
  w.blob16(compressed);
  const payload = w.toBytes();
  await decodeBlueprintPayload(payload);
  return { payload, omitted: set.omitted };
}

/** Reads a blueprint set code; a map frame is refused as not this kind, a newer blueprint frame as
 *  `future-version`. Throws `ImportError`. */
export async function decodeBlueprintPayload(bytes: Uint8Array): Promise<DecodedBlueprintSet> {
  const r = new ByteReader(bytes);
  if (r.u8() !== MAGIC0 || r.u8() !== MAGIC1) throw new ImportError('corrupt', 'Not a PetitGlyph payload (bad magic).');
  const version = r.u8();
  if (version < BLUEPRINT_FRAMES_FROM) throw new ImportError('decode-failed', 'This code carries a map, not blueprints.');
  if (version > BLUEPRINT_FRAME_VERSION) throw new ImportError('future-version', `Blueprint frame ${version} is newer than this build supports.`);
  const cHash = r.u32();
  const provenanceBytes = r.blob8();
  const contentHash = r.raw(32);
  const footprints = r.blob16();
  const compressed = r.blob16();
  if (r.remaining() > 0) throw new ImportError('corrupt', 'Trailing bytes after the blueprint set.');
  const set = await inflate(compressed, CompressionMethod.DeflateRaw, { maxBytes: SET_RECORD_MAX_BYTES, maxRatio: SET_RECORD_MAX_RATIO });
  const got = await sha256(contentBytes(version, cHash, provenanceBytes, footprints, set));
  if (got.length !== contentHash.length || got.some((b, i) => b !== contentHash[i])) throw new ImportError('corrupt', 'Content hash mismatch.');
  const provenance = decodeProvenanceRecord(provenanceBytes);
  const { records, unknownItems } = readSetRecord(set, readFootprints(footprints, 'skip'), provenance.appVersion);
  const file = admitBlueprintFile(records);
  if (!file) throw new ImportError('corrupt', 'A blueprint in this code fails the file rules.');
  return { file, provenance, catalogHash: cHash, unknownItems };
}
