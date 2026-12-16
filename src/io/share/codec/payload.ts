/** PetitGlyph payload framing: canonical map data, annotations, format identities, provenance, and
 *  a SHA-256 integrity check around the range-coded map residual. */
import { attributedNotes } from '../../../state/map/notes-attribution';
import type { CanonicalSave } from '../../save/canonical';
import { canonicalize, canonicalBytes, templateHash, sortCanonicalObjects } from '../../save/canonical';
import { catalogHash } from '../../save/records/catalog-signature';
import { getMapTemplate } from '../../../config/maps';
import { resolveTemplate, UnknownTemplateError } from '../../../config/maps/resolve';
import { isCustomTemplate, PLANET_MAX_CELLS } from '../../../core/model/planet/planet';
import { ByteWriter, ByteReader } from './bytes';
import { encodeTemplateRecord, decodeTemplateRecord, planetTrimsText, withPlanetTrims } from './template-record';
import { sha256 } from '../../../platform/device/sha256';
import { ShareTooLargeError } from '../errors';
import { ImportError } from '../../save/admission/import-error';
import type { MapProvenanceSummary } from '../../../core/provenance/types';
import type { AnnotationsState } from '../../../core/model/annotation/annotations';
import { tokensOf, tokensToCells, tokenOf, parseToken, type CellFields } from './grid-io';
import { encodeMap, decodeMap, MODEL_VARIANTS, hasHalfPosition, modelCanRepresent, type MapModelOpts } from './map-coder';
import { RangeEncoder, RangeDecoder } from './bitio';
import type { GridState, MapNotes, MapTemplate } from '../../../core/model/types';
import type { RecordedRecipe } from '../../../tools/generation/recipe';
import { clampNotes } from '../../../core/model/notes';
import { decodeAnnotations } from '../../save/sections/annotations-codec';
import { isGenerationConfig } from '../../save/sections/generation-record';
import { CompressionMethod, deflate, inflate } from './zlib';
import { SHARE_CATALOG_ORDER, writeCatalogIndex, readCatalogIndex, shareCatalogIndex } from './catalog-order';
import { recordFootprints, type RecordedFootprints } from '../../save/admission/footprints';

export interface ShareCodeMeta {
  appVersion: string;
  saveVersion: number;
  createdAt?: string;
}

export interface ProvenanceInfo {
  aiUsed: boolean;
  proceduralUsed: boolean;
  appVersion: string;
  saveVersion: number;
  createdAt?: string;
  title?: string;
}

const MAGIC0 = 0x50; // 'P'
const MAGIC1 = 0x32; // '2'
/** Supported frame range. Frame 3 has no annotations; frame 4 adds a length-prefixed annotation
 * record between the generation note and map residual; frame 5 adds the title and description
 * after the annotations; frame 6 adds the custom planet after the notes, whose record it always
 * writes; frame 7 adds, after that record, the planet's cells its elevations and water cannot carry
 * (corners and fillets, `template-record.ts:planetTrimsText`), compressed; frame 8 adds, after those
 * cells, the footprints of the items whose footprint differs from the baseline (`save/admission/footprints.ts`),
 * always some, with the planet record and its cells written empty for a map without them. A map
 * without notes is still written as frame 4, a built-in map never as frame 6, a planet without such
 * cells never as frame 7 and a map without such items never as frame 8, so older readers keep
 * reading them. */
const EARLIEST_FRAME_VERSION = 3;
const ANNOTATIONS_FRAME_VERSION = 4;
const NOTES_FRAME_VERSION = 5;
const TEMPLATE_FRAME_VERSION = 6;
const PLANET_CELLS_FRAME_VERSION = 7;
const FOOTPRINTS_FRAME_VERSION = 8;
const FRAME_VERSION = 8;
/** The first frame byte of the blueprint set frames (`blueprint-payload.ts`): every map frame stays
 *  below it for good, so a reader tells the two kinds apart by this byte alone. */
export const BLUEPRINT_FRAMES_FROM = 64;
/** The flag a footprint side byte carries when the side holds a half cell; the low bits are then
 *  twice the side. A whole side is its own byte. */
const HALF_SIDE_FLAG = 0x80;

/** One footprint side as its byte: a whole side as itself, a side with a half cell as
 *  `HALF_SIDE_FLAG | (2 x side)`. */
const sideByte = (side: number): number => (Number.isInteger(side) ? side : HALF_SIDE_FLAG | (side * 2));

/** The side a footprint side byte names (`sideByte`). */
const byteSide = (byte: number): number => (byte & HALF_SIDE_FLAG ? (byte & ~HALF_SIDE_FLAG) / 2 : byte);
/** The planet cells record's bound once inflated: every cell of the largest planet, at a generous
 *  entry length. */
const PLANET_CELLS_MAX_BYTES = PLANET_MAX_CELLS * PLANET_MAX_CELLS * 32;

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// ── Provenance record (binary) ──────────────────────────────────────────────────────────────

const FLAG_AI = 1, FLAG_PROCEDURAL = 2, FLAG_CREATED_AT = 4;
// The title bit remains reserved for reading older provenance records.
const FLAG_TITLE = 8;

export function encodeProvenanceRecord(summary: MapProvenanceSummary | null, meta: ShareCodeMeta): Uint8Array {
  const aiUsed = summary?.containsAi ?? false;
  const proceduralUsed = summary?.containsProcedural ?? false;
  const hasCreatedAt = meta.createdAt !== undefined;

  let flags = 0;
  if (aiUsed) flags |= FLAG_AI;
  if (proceduralUsed) flags |= FLAG_PROCEDURAL;
  if (hasCreatedAt) flags |= FLAG_CREATED_AT;

  const w = new ByteWriter();
  w.u8(flags);
  w.u8(meta.saveVersion);
  w.str8(meta.appVersion);
  if (hasCreatedAt) w.u32(Math.floor(new Date(meta.createdAt!).getTime() / 1000));
  return w.toBytes();
}

export function decodeProvenanceRecord(bytes: Uint8Array): ProvenanceInfo {
  const r = new ByteReader(bytes);
  const flags = r.u8();
  const saveVersion = r.u8();
  const appVersion = r.str8();
  const info: ProvenanceInfo = {
    aiUsed: (flags & FLAG_AI) !== 0,
    proceduralUsed: (flags & FLAG_PROCEDURAL) !== 0,
    appVersion,
    saveVersion,
  };
  if (flags & FLAG_CREATED_AT) info.createdAt = new Date(r.u32() * 1000).toISOString();
  if (flags & FLAG_TITLE) info.title = r.str8();
  return info;
}

// ── frame assembly ──────────────────────────────────────────────────────────────────────────

/** Maximum generation-note size within the approximately 21 KB densest glyph tier. */
const NOTE_MAX_BYTES = 2048;

/** Encode generation metadata when it is compact and JSON-safe. Stencil source arrays are omitted. */
function noteBytes(generation: RecordedRecipe | undefined): Uint8Array {
  if (!generation || (generation as { stencilPlan?: unknown }).stencilPlan) return new Uint8Array(0);
  const bytes = new TextEncoder().encode(JSON.stringify(generation));
  return bytes.length <= NOTE_MAX_BYTES ? bytes : new Uint8Array(0);
}

const ANNOTATION_MAX_BYTES = 4 * 1024 * 1024;
const ANNOTATION_MAX_INFLATE_RATIO = 256;

interface AnnotationRecord {
  plain: Uint8Array;
  compressed: Uint8Array;
}

/** Serialize the validated annotation layer independently from the canonical map. */
async function annotationRecord(raw: unknown): Promise<AnnotationRecord> {
  const annotations = decodeAnnotations(raw);
  if (!annotations) return { plain: new Uint8Array(0), compressed: new Uint8Array(0) };
  const plain = new TextEncoder().encode(JSON.stringify(annotations));
  if (plain.length > ANNOTATION_MAX_BYTES) {
    throw new ShareTooLargeError('Annotation data exceeds the PetitGlyph safety limit.');
  }
  const compressed = await deflate(plain, CompressionMethod.Deflate);
  if (compressed.length > 0xffff) {
    throw new ShareTooLargeError('Annotation data exceeds the PetitGlyph frame limit.');
  }
  return { plain, compressed };
}

/** The notes record: title then description, each u16-length-prefixed UTF-8; empty when there are none. */
function notesBytes(notes: MapNotes | undefined): Uint8Array {
  if (!notes) return new Uint8Array(0);
  const w = new ByteWriter();
  w.str16(notes.title ?? '');
  w.str16(notes.description ?? '');
  return w.toBytes();
}

function readNotes(bytes: Uint8Array): MapNotes | undefined {
  const r = new ByteReader(bytes);
  return clampNotes({ title: r.str16(), description: r.str16() });
}

/** The footprints record of a map holding `objects`, one entry per item that needs one; empty when
 *  none does. An entry is the item's index in `SHARE_CATALOG_ORDER` (a u8, past the escape followed by
 *  a u16: `catalog-order.ts:writeCatalogIndex`), its width and its height, each a u8. Every shared item
 *  has an index, since the map stream names it by one. */
export function footprintsBytes(objects: readonly { catalogId: string }[], indexOf: (id: string) => number = shareCatalogIndex): Uint8Array {
  const recorded = recordFootprints(objects.map((o) => o.catalogId));
  if (!recorded) return new Uint8Array(0);
  const w = new ByteWriter();
  for (const [id, [width, height]] of Object.entries(recorded)) {
    writeCatalogIndex(indexOf(id), (v) => w.u8(v), (v) => w.u16(v));
    w.u8(sideByte(width));
    w.u8(sideByte(height));
  }
  return w.toBytes();
}

/** The footprints a record written by `footprintsBytes` names; an entry for an item past the share
 *  order refuses the record, or is passed over where `newerItems` is `'skip'`. */
export function readFootprints(bytes: Uint8Array, newerItems: 'refuse' | 'skip' = 'refuse'): RecordedFootprints {
  const r = new ByteReader(bytes, () => new ImportError('corrupt', 'Malformed footprints record.'));
  const out: RecordedFootprints = {};
  while (r.remaining() > 0) {
    const id = SHARE_CATALOG_ORDER[readCatalogIndex(() => r.u8(), () => r.u16())];
    if (id === undefined && newerItems === 'refuse') throw new ImportError('corrupt', 'Footprints record names an unknown item.');
    const side = [byteSide(r.u8()), byteSide(r.u8())] as [number, number];
    if (id !== undefined) out[id] = side;
  }
  return out;
}

/** The records after the annotations in frame order (the notes, the planet record, the planet's
 *  cells, the footprints: frames 5 to 8), cut after the last non-empty one, so a frame carries every
 *  record up to its own and an earlier one empty when the map has none. */
function laterRecords(...records: Uint8Array[]): Uint8Array[] {
  let n = records.length;
  while (n > 0 && records[n - 1]!.length === 0) n--;
  return records.slice(0, n);
}

/** Unambiguous hash input: length-prefixed map bytes, then annotations, then the later records
 *  (`laterRecords`), the planet's cells as plain text. */
function contentBytes(canonical: CanonicalSave, annotations: Uint8Array, later: readonly Uint8Array[] = []): Uint8Array {
  const parts = [canonicalBytes(canonical), annotations, ...later];
  const out = new Uint8Array(parts.reduce((n, b) => n + 4 + b.length, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const b of parts) {
    view.setUint32(at, b.length, true);
    out.set(b, at + 4);
    at += 4 + b.length;
  }
  return out;
}

/** Everything a payload frame carries besides the model variant that encodes its cells. */
interface FrameParts {
  canonical: CanonicalSave;
  /** `canonical.cells` parsed, once for every variant. */
  cells: (CellFields | null)[];
  template: MapTemplate;
  templateRecord: Uint8Array;
  /** The compressed planet cells record; empty below frame 7. */
  planetCells: Uint8Array;
  /** The footprints record; empty below frame 8. */
  footprints: Uint8Array;
  contentHash: Uint8Array;
  generation: RecordedRecipe | undefined;
  annotations: Uint8Array;
  notes: Uint8Array;
  summary: MapProvenanceSummary | null;
  meta: ShareCodeMeta;
}

function buildFrame(parts: FrameParts, variant: number): Uint8Array {
  const { canonical, cells, template, templateRecord, planetCells, footprints, contentHash, generation, annotations, notes, summary, meta } = parts;
  const enc = new RangeEncoder();
  encodeMap(enc, template, cells, canonical.objects, MODEL_VARIANTS[variant]!);
  const residual = enc.finish();
  const prov = encodeProvenanceRecord(summary, meta);
  // Generation metadata is optional and is not required to reconstruct the encoded map.
  const note = noteBytes(generation);

  const w = new ByteWriter();
  w.u8(MAGIC0);
  w.u8(MAGIC1);
  const later = laterRecords(notes, templateRecord, planetCells, footprints);
  w.u8(ANNOTATIONS_FRAME_VERSION + later.length);
  w.u8(variant);
  w.u8(canonical.version);
  w.str8(canonical.templateId);
  w.u32(templateHash(template));
  w.u32(catalogHash());
  w.blob8(prov);
  w.raw(contentHash);
  w.blob16(note);
  w.blob16(annotations);
  for (const record of later) w.blob16(record);
  w.raw(residual);
  return w.toBytes();
}

/** Build and verify a payload frame before returning it. */
export async function encodeMapPayload(state: GridState, summary: MapProvenanceSummary | null, meta: ShareCodeMeta): Promise<Uint8Array> {
  const canonical = canonicalize(state);
  const custom = isCustomTemplate(state.template);
  const template = custom ? state.template : getMapTemplate(canonical.templateId);
  const templateRecord = custom ? encodeTemplateRecord(template) : new Uint8Array(0);
  const planetCellsText = custom ? new TextEncoder().encode(planetTrimsText(template)) : new Uint8Array(0);
  const planetCells = planetCellsText.length ? await deflate(planetCellsText, CompressionMethod.Deflate) : new Uint8Array(0);
  if (planetCells.length > 0xffff) throw new ShareTooLargeError('Planet terrain exceeds the PetitGlyph frame limit.');
  const cells = tokensOf(canonical.cells).map(parseToken);
  const annotations = await annotationRecord(state.annotations);
  const notes = notesBytes(clampNotes(attributedNotes(state)));
  const footprints = footprintsBytes(canonical.objects);
  const want = await sha256(contentBytes(canonical, annotations.plain, laterRecords(notes, templateRecord, planetCellsText, footprints)));
  // Try applicable models and retain the smallest frame; half-cell anchors require half support.
  const half = hasHalfPosition(canonical.objects);
  let frame: Uint8Array | null = null;
  const parts: FrameParts = {
    canonical, cells, template, templateRecord, planetCells, footprints, contentHash: want,
    generation: isGenerationConfig(state.generation) ? state.generation : undefined,
    annotations: annotations.compressed, notes, summary, meta,
  };
  for (let v = 0; v < MODEL_VARIANTS.length; v++) {
    if (MODEL_VARIANTS[v]!.half !== half) continue;
    if (!modelCanRepresent(template, cells, canonical.objects, MODEL_VARIANTS[v]!)) continue;
    const f = buildFrame(parts, v);
    if (!frame || f.length < frame.length) frame = f;
  }
  await decodeMapPayload(frame!);
  return frame!;
}

export interface DecodedMapPayload {
  canonical: CanonicalSave;
  provenance: ProvenanceInfo;
  generation?: RecordedRecipe;
  annotations?: AnnotationsState;
  notes?: MapNotes;
  /** The custom planet a frame-6 payload carries, validated and matching `canonical.templateId`. */
  template?: MapTemplate;
  /** The footprints a frame-8 payload records, as a map file records them. */
  footprints?: RecordedFootprints;
  templateHash: number;
  catalogHash: number;
}

export async function decodeMapPayload(bytes: Uint8Array): Promise<DecodedMapPayload> {
  const r = new ByteReader(bytes);
  const m0 = r.u8(), m1 = r.u8();
  if (m0 !== MAGIC0 || m1 !== MAGIC1) throw new ImportError('corrupt', 'Not a PetitGlyph payload (bad magic).');

  const version = r.u8();
  if (version > FRAME_VERSION) throw new ImportError('future-version', `Payload version ${version} is newer than this build supports.`);
  if (version < EARLIEST_FRAME_VERSION) throw new ImportError('decode-failed', `Unsupported payload version ${version}.`);

  const variant = r.u8();
  const model: MapModelOpts | undefined = MODEL_VARIANTS[variant];
  // The variant table is append-only, so an unknown index requires a newer reader.
  if (!model) throw new ImportError('future-version', `Model variant ${variant} is newer than this build supports.`);

  const canonicalVersion = r.u8();
  const templateId = r.str8();
  const tHash = r.u32();
  const cHash = r.u32();
  const provBytes = r.blob8();
  const provenance = decodeProvenanceRecord(provBytes);
  const contentHash = r.raw(32);
  const note = r.blob16();
  const annotationBlob = version >= ANNOTATIONS_FRAME_VERSION ? r.blob16() : new Uint8Array(0);
  const notesBlob = version >= NOTES_FRAME_VERSION ? r.blob16() : new Uint8Array(0);
  const templateBlob = version >= TEMPLATE_FRAME_VERSION ? r.blob16() : new Uint8Array(0);
  const planetCellsBlob = version >= PLANET_CELLS_FRAME_VERSION ? r.blob16() : new Uint8Array(0);
  const footprintsBlob = version >= FOOTPRINTS_FRAME_VERSION ? r.blob16() : new Uint8Array(0);
  const residual = r.rest();

  // A frame's own record is never empty, while a later frame writes an earlier one's empty for a map
  // without it; a planet's cells never come without the planet.
  if (version === TEMPLATE_FRAME_VERSION && templateBlob.length === 0) throw new ImportError('corrupt', 'Planet frame without a planet record.');
  if (planetCellsBlob.length > 0 && templateBlob.length === 0) throw new ImportError('corrupt', 'Planet cells without a planet record.');
  if (version === PLANET_CELLS_FRAME_VERSION && planetCellsBlob.length === 0) throw new ImportError('corrupt', 'Planet cells frame without its cells.');
  if (version === FOOTPRINTS_FRAME_VERSION && footprintsBlob.length === 0) throw new ImportError('corrupt', 'Footprints frame without its footprints.');
  const planetCellsText = planetCellsBlob.length > 0
    ? await inflate(planetCellsBlob, CompressionMethod.Deflate, { maxBytes: PLANET_CELLS_MAX_BYTES, maxRatio: ANNOTATION_MAX_INFLATE_RATIO })
    : new Uint8Array(0);
  const record = templateBlob.length > 0 ? decodeTemplateRecord(templateBlob) : undefined;
  const embedded = record && planetCellsText.length > 0 ? withPlanetTrims(record, new TextDecoder().decode(planetCellsText)) : record;
  if (embedded && embedded.id !== templateId) throw new ImportError('corrupt', 'Planet record does not match the map.');
  let template: MapTemplate;
  try {
    template = resolveTemplate(templateId, embedded);
  } catch (e) {
    if (e instanceof UnknownTemplateError) throw new ImportError('incompatible-template', e.message);
    throw e;
  }

  let generation: RecordedRecipe | undefined;
  if (note.length > 0) {
    try {
      generation = JSON.parse(new TextDecoder().decode(note)) as RecordedRecipe;
    } catch {
      throw new ImportError('decode-failed', 'Malformed generation note.');
    }
  }

  const annotationBytes = annotationBlob.length > 0
    ? await inflate(annotationBlob, CompressionMethod.Deflate, {
        maxBytes: ANNOTATION_MAX_BYTES,
        maxRatio: ANNOTATION_MAX_INFLATE_RATIO,
      })
    : new Uint8Array(0);

  let decoded: ReturnType<typeof decodeMap>;
  try {
    decoded = decodeMap(new RangeDecoder(residual), template, model);
  } catch (e) {
    // The map stream is read before the content hash can vouch for it; a stream it refuses is damage.
    throw new ImportError('corrupt', `Malformed map stream: ${e instanceof Error ? e.message : String(e)}`);
  }
  const { cells, objects } = decoded;
  const canonical: CanonicalSave = {
    version: canonicalVersion,
    templateId,
    cells: tokensToCells(cells.map(tokenOf)),
    // Canonical order, not the raster order the object plane decodes in.
    objects: sortCanonicalObjects(objects).map((o, i) => ({ ...o, id: `o${i}` })),
  };

  const gotHash = await sha256(version >= ANNOTATIONS_FRAME_VERSION
    ? contentBytes(canonical, annotationBytes, laterRecords(notesBlob, templateBlob, planetCellsText, footprintsBlob))
    : canonicalBytes(canonical));
  if (!bytesEqual(gotHash, contentHash)) throw new ImportError('corrupt', 'Content hash mismatch.');

  const result: DecodedMapPayload = { canonical, provenance, templateHash: tHash, catalogHash: cHash };
  if (generation !== undefined) result.generation = generation;
  if (embedded) result.template = embedded;
  if (footprintsBlob.length > 0) result.footprints = readFootprints(footprintsBlob);
  if (notesBlob.length > 0) {
    const notes = readNotes(notesBlob);
    if (notes) result.notes = notes;
  }
  if (annotationBytes.length > 0) {
    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder().decode(annotationBytes));
    } catch {
      throw new ImportError('decode-failed', 'Malformed annotation record.');
    }
    const annotations = decodeAnnotations(raw);
    if (!annotations) throw new ImportError('decode-failed', 'Malformed annotation record.');
    result.annotations = annotations;
  }
  return result;
}
