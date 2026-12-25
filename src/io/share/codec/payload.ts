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
import type { SaveObject } from '../../save/format';
import type { RecordedRecipe } from '../../../tools/generation/recipe';
import { clampNotes } from '../../../core/model/notes';
import { decodeAnnotations } from '../../save/sections/annotations-codec';
import { isGenerationConfig } from '../../save/sections/generation-record';
import { CompressionMethod, deflate, inflate } from './zlib';
import type { RecordedFootprints } from '../../save/admission/footprints';
import { footprintsBytes, readFootprints } from './footprints-record';
import { decodeZoneCells, encodeZoneCells, zoneCellsBytes } from './zone-cells';
import { MixIo, MixRefusal } from './mix-coder';
import { codeMap } from './map-mix-coder';
import { codeMixHead, mixHeadAllowance, mixWorkAllowance, MIX_FRAME_SITES, MIX_HASH_BYTES, type MixHead } from './mix-frame';
import { frozenTemplateMask } from './template-mask';
import type { DesignNotes } from '../../../core/model/design-notes';
import { designNotesRecord, readDesignNotesRecord } from './design-notes-record';
import { EXTRA_DESIGN_NOTES, RANGE_PAD, splitExtras, withExtras } from './payload-extras';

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
 * always some, with the planet record and its cells written empty for a map without them; frame 9
 * adds, after the footprints, the cells of the zones among the annotations (`zone-cells.ts`), which
 * its annotation record then lists none of. A map without notes is still written as frame 4, a
 * built-in map never as frame 6, a planet without such cells never as frame 7, a map without such
 * items never as frame 8 and a map without a zone never as frame 9, so older readers keep reading
 * them. */
const EARLIEST_FRAME_VERSION = 3;
const ANNOTATIONS_FRAME_VERSION = 4;
const NOTES_FRAME_VERSION = 5;
const TEMPLATE_FRAME_VERSION = 6;
const PLANET_CELLS_FRAME_VERSION = 7;
const FOOTPRINTS_FRAME_VERSION = 8;
const ZONE_CELLS_FRAME_VERSION = 9;
const FRAME_VERSION = 9;
/** Frame 10 is one context-mixed stream after the frame byte: the head (`mix-frame.ts`), then the
 *  map (`map-mix-coder.ts`). It carries what frames 4 to 9 carry and keeps the first `MIX_HASH_BYTES`
 *  bytes of a content hash that covers all of it (`headRecord`). It is the frame a map is written in; a map it
 *  refuses (`MixRefusal`) is written in frames 4 to 9 as before it. */
const MIX_FRAME_VERSION = 10;
/** The frozen mask revision frame 10 codes a map under when the mask holds the whole map. */
const MIX_MASK_REVISION = 1;

let writeMixFrame = true;
/** Test-only: `false` makes `encodeMapPayload` write frames 4 to 9, as it does for a map frame 10 refuses. */
export function __setMixFrame(on: boolean): void { writeMixFrame = on; }
/** The first frame byte of the blueprint set frames (`blueprint-payload.ts`): every map frame stays
 *  below it for good, so a reader tells the two kinds apart by this byte alone. */
export const BLUEPRINT_FRAMES_FROM = 64;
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
  /** The zone cells record, and what the content hash covers of it; both empty without a zone. */
  zoneCells: Uint8Array;
  zoneCellsPlain: Uint8Array;
}

/** A raw annotation record's zones, in item order: the items the zone cells record holds cells for. */
function zonesOf(raw: unknown): { cells?: unknown }[] {
  const items = (raw as { items?: unknown } | null)?.items;
  return Array.isArray(items) ? items.filter((n) => (n as { kind?: unknown } | null)?.kind === 'zone') : [];
}

/** Serialize the validated annotation layer independently from the canonical map. The zones' cells
 *  leave the JSON, where a cell took about two bytes, for the zone cells record. */
async function annotationRecord(raw: unknown): Promise<AnnotationRecord> {
  const none = new Uint8Array(0);
  const annotations = decodeAnnotations(raw);
  if (!annotations) return { plain: none, compressed: none, zoneCells: none, zoneCellsPlain: none };
  const zones = annotations.items.filter((n) => n.kind === 'zone');
  const cells = zones.length ? encodeZoneCells(zones.map((z) => z.cells)) : null;
  const written = cells ? { ...annotations, items: annotations.items.map((n) => (n.kind === 'zone' ? { ...n, cells: [] } : n)) } : annotations;
  const plain = new TextEncoder().encode(JSON.stringify(written));
  if (plain.length > ANNOTATION_MAX_BYTES) {
    throw new ShareTooLargeError('Annotation data exceeds the PetitGlyph safety limit.');
  }
  const compressed = await deflate(plain, CompressionMethod.Deflate);
  if (compressed.length > 0xffff || (cells && cells.record.length > 0xffff)) {
    throw new ShareTooLargeError('Annotation data exceeds the PetitGlyph frame limit.');
  }
  return { plain, compressed, zoneCells: cells?.record ?? none, zoneCellsPlain: cells ? zoneCellsBytes(cells.cells) : none };
}

function parseAnnotationJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new ImportError('decode-failed', 'Malformed annotation record.');
  }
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

/** The records after the annotations in frame order (the notes, the planet record, the planet's
 *  cells, the footprints, the zones' cells: frames 5 to 9), cut after the last non-empty one, so a
 *  frame carries every record up to its own and an earlier one empty when the map has none. */
function laterRecords(...records: Uint8Array[]): Uint8Array[] {
  let n = records.length;
  while (n > 0 && records[n - 1]!.length === 0) n--;
  return records.slice(0, n);
}

/** Unambiguous hash input: length-prefixed map bytes, then annotations, then the later records
 *  (`laterRecords`), each as its reader takes it: the planet's cells as plain text and the zones'
 *  cells as the cells read (`zone-cells.ts:zoneCellsBytes`), so the hash vouches for the decoding. */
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
  /** The zone cells record; empty below frame 9. */
  zoneCells: Uint8Array;
  contentHash: Uint8Array;
  generation: RecordedRecipe | undefined;
  annotations: Uint8Array;
  notes: Uint8Array;
  summary: MapProvenanceSummary | null;
  meta: ShareCodeMeta;
}

/** What frame 10 codes as text or bytes where frames 4 to 9 carry a compressed or length-prefixed record, and its own content hash. */
interface MixParts { annotations: Uint8Array; planetCells: Uint8Array; notes: MapNotes | undefined; hash: Uint8Array }

/** What frame 10's content hash covers beside what frames 4 to 9 hash: the provenance record as they write it, then
 *  the planet's and the catalog's signatures, so a misread of any of them is refused as a misread of the map is. */
function headRecord(provenance: Uint8Array, planetSignature: number, catalogSignature: number): Uint8Array {
  const w = new ByteWriter();
  w.raw(provenance);
  w.u32(planetSignature);
  w.u32(catalogSignature);
  return w.toBytes();
}

/** `parts` as frame 10, or null where frame 10 refuses the map or its head outgrows what a reader allows its stream. */
function buildMixFrame(parts: FrameParts, plain: MixParts): { frame: Uint8Array; reach: number } | null {
  const { canonical, cells, template, summary, meta } = parts;
  const half = hasHalfPosition(canonical.objects);
  const masked = modelCanRepresent(template, cells, canonical.objects, { parity: false, half, templateMask: MIX_MASK_REVISION });
  const custom = parts.templateRecord.length > 0;
  const head: MixHead = {
    half,
    mask: masked ? MIX_MASK_REVISION : 0,
    canonicalVersion: canonical.version,
    templateId: custom ? '' : canonical.templateId,
    templateHash: templateHash(template),
    catalogHash: catalogHash(),
    aiUsed: summary?.containsAi ?? false,
    proceduralUsed: summary?.containsProcedural ?? false,
    saveVersion: meta.saveVersion,
    appVersion: meta.appVersion,
    ...(meta.createdAt === undefined ? {} : { createdAt: Math.floor(new Date(meta.createdAt).getTime() / 1000) }),
    contentHash: plain.hash.subarray(0, MIX_HASH_BYTES),
    recipe: noteBytes(parts.generation),
    annotations: plain.annotations,
    ...(plain.notes ? { notes: { title: plain.notes.title ?? '', description: plain.notes.description ?? '' } } : {}),
    templateRecord: parts.templateRecord,
    planetCells: plain.planetCells,
    footprints: parts.footprints,
    zoneCells: parts.zoneCells,
  };
  const io = new MixIo(MIX_FRAME_SITES);
  let held: number;
  try {
    held = codeMixHead(io, head).held;
    codeMap(io, template, masked ? frozenTemplateMask(template, MIX_MASK_REVISION) : null, { half }, { cells, objects: canonical.objects });
  } catch (e) {
    if (e instanceof MixRefusal) return null;
    throw e;
  }
  const stream = io.finish();
  if (held > mixHeadAllowance(stream.length) || io.decisions > mixWorkAllowance(stream.length, cells.length)) return null;
  const frame = new Uint8Array(3 + stream.length);
  frame.set([MAGIC0, MAGIC1, MIX_FRAME_VERSION]);
  frame.set(stream, 3);
  return { frame, reach: 3 + io.reach };
}

function buildFrame(parts: FrameParts, variant: number): Uint8Array {
  const { canonical, cells, template, templateRecord, planetCells, footprints, zoneCells } = parts;
  const { contentHash, generation, annotations, notes, summary, meta } = parts;
  const enc = new RangeEncoder();
  encodeMap(enc, template, cells, canonical.objects, MODEL_VARIANTS[variant]!);
  const residual = enc.finish();
  const prov = encodeProvenanceRecord(summary, meta);
  // Generation metadata is optional and is not required to reconstruct the encoded map.
  const note = noteBytes(generation);

  const w = new ByteWriter();
  w.u8(MAGIC0);
  w.u8(MAGIC1);
  const later = laterRecords(notes, templateRecord, planetCells, footprints, zoneCells);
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

/** The design notes record's bound once inflated, four times what a writer keeps, and the most it may inflate by. */
const DESIGN_NOTES_MAX_BYTES = 8192;
const DESIGN_NOTES_MAX_INFLATE_RATIO = 256;

/** Build and verify a payload before returning it: the map's frame, written as a map without design notes is, and
 *  after it the design notes of `state` as an optional record (`payload-extras.ts`), which every frame can carry. */
export async function encodeMapPayload(state: GridState, summary: MapProvenanceSummary | null, meta: ShareCodeMeta): Promise<Uint8Array> {
  const { frame, reach } = await encodeFrame(state, summary, meta);
  const notes = designNotesRecord(state.designNotes);
  if (notes.length === 0) return frame;
  const payload = await withExtras(frame, reach, [[EXTRA_DESIGN_NOTES, await deflate(notes, CompressionMethod.DeflateRaw)]]);
  const read = (await decodeMapPayload(payload)).designNotes;
  if (JSON.stringify(read) !== JSON.stringify(readDesignNotesRecord(notes))) throw new Error('payload: the design notes do not read back as written');
  return payload;
}

/** Build and verify a payload frame before returning it, with the offset its reader may read to. */
async function encodeFrame(state: GridState, summary: MapProvenanceSummary | null, meta: ShareCodeMeta): Promise<{ frame: Uint8Array; reach: number }> {
  const canonical = canonicalize(state);
  const custom = isCustomTemplate(state.template);
  const template = custom ? state.template : getMapTemplate(canonical.templateId);
  const templateRecord = custom ? encodeTemplateRecord(template) : new Uint8Array(0);
  const planetCellsText = custom ? new TextEncoder().encode(planetTrimsText(template)) : new Uint8Array(0);
  const planetCells = planetCellsText.length ? await deflate(planetCellsText, CompressionMethod.Deflate) : new Uint8Array(0);
  if (planetCells.length > 0xffff) throw new ShareTooLargeError('Planet terrain exceeds the PetitGlyph frame limit.');
  const cells = tokensOf(canonical.cells).map(parseToken);
  const annotations = await annotationRecord(state.annotations);
  const mapNotes = clampNotes(attributedNotes(state));
  const notes = notesBytes(mapNotes);
  const footprints = footprintsBytes(canonical.objects);
  const hashed = laterRecords(notes, templateRecord, planetCellsText, footprints, annotations.zoneCellsPlain);
  const want = await sha256(contentBytes(canonical, annotations.plain, hashed));
  // Try applicable models and retain the smallest frame; half-cell anchors require half support.
  const half = hasHalfPosition(canonical.objects);
  let frame: Uint8Array | null = null;
  const parts: FrameParts = {
    canonical, cells, template, templateRecord, planetCells, footprints, zoneCells: annotations.zoneCells, contentHash: want,
    generation: isGenerationConfig(state.generation) ? state.generation : undefined,
    annotations: annotations.compressed, notes, summary, meta,
  };
  if (writeMixFrame) {
    const head = headRecord(encodeProvenanceRecord(summary, meta), templateHash(template), catalogHash());
    const everything = [notes, templateRecord, planetCellsText, footprints, annotations.zoneCellsPlain, noteBytes(parts.generation), head];
    const hash = await sha256(contentBytes(canonical, annotations.plain, everything));
    const mixed = buildMixFrame(parts, { annotations: annotations.plain, planetCells: planetCellsText, notes: mapNotes, hash });
    if (mixed) {
      await decodeMapPayload(mixed.frame);
      return mixed;
    }
  }
  for (let v = 0; v < MODEL_VARIANTS.length; v++) {
    if (MODEL_VARIANTS[v]!.half !== half) continue;
    if (!modelCanRepresent(template, cells, canonical.objects, MODEL_VARIANTS[v]!)) continue;
    const f = buildFrame(parts, v);
    if (!frame || f.length < frame.length) frame = f;
  }
  await decodeMapPayload(frame!);
  return { frame: frame!, reach: frame!.length + RANGE_PAD };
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
  /** The design notes the payload carries after its frame: text from outside, bounded and not yet checked. */
  designNotes?: DesignNotes;
  templateHash: number;
  catalogHash: number;
}

/** A frame's fields as its reader took them, each record as the content hash covers it. */
interface FrameFields {
  canonicalVersion: number;
  /** Null where the frame leaves the planet's id to its record. */
  templateId: string | null;
  templateHash: number;
  catalogHash: number;
  provenance: ProvenanceInfo;
  /** The leading bytes of the content hash the frame keeps. */
  contentHash: Uint8Array;
  /** What the hash covers: the map alone (frame 3), the annotations and the later records beside it up to the last
   *  one written (frames 4 to 9), or every record, the recipe and `head` (frame 10). */
  hashes: 'map' | 'records' | 'all';
  head?: Uint8Array;
  note: Uint8Array;
  annotations: Uint8Array;
  notes: Uint8Array;
  templateRecord: Uint8Array;
  planetCells: Uint8Array;
  footprints: Uint8Array;
  zoneCells: Uint8Array;
  /** Reads the map stream once its planet is known. */
  decodeMap(template: MapTemplate): { cells: (CellFields | null)[]; objects: SaveObject[] };
}

/** Frames 3 to 9, after the frame byte. */
async function readFrame(r: ByteReader, version: number): Promise<FrameFields> {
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
  const zoneCellsBlob = version >= ZONE_CELLS_FRAME_VERSION ? r.blob16() : new Uint8Array(0);
  const residual = r.rest();

  // A frame's own record is never empty, while a later frame writes an earlier one's empty for a map
  // without it; a planet's cells never come without the planet.
  if (version === TEMPLATE_FRAME_VERSION && templateBlob.length === 0) throw new ImportError('corrupt', 'Planet frame without a planet record.');
  if (planetCellsBlob.length > 0 && templateBlob.length === 0) throw new ImportError('corrupt', 'Planet cells without a planet record.');
  if (version === PLANET_CELLS_FRAME_VERSION && planetCellsBlob.length === 0) throw new ImportError('corrupt', 'Planet cells frame without its cells.');
  if (version === FOOTPRINTS_FRAME_VERSION && footprintsBlob.length === 0) throw new ImportError('corrupt', 'Footprints frame without its footprints.');
  if (version === ZONE_CELLS_FRAME_VERSION && zoneCellsBlob.length === 0) throw new ImportError('corrupt', 'Zone cells frame without its cells.');
  const planetCellsText = planetCellsBlob.length > 0
    ? await inflate(planetCellsBlob, CompressionMethod.Deflate, { maxBytes: PLANET_CELLS_MAX_BYTES, maxRatio: ANNOTATION_MAX_INFLATE_RATIO })
    : new Uint8Array(0);
  const annotationBytes = annotationBlob.length > 0
    ? await inflate(annotationBlob, CompressionMethod.Deflate, { maxBytes: ANNOTATION_MAX_BYTES, maxRatio: ANNOTATION_MAX_INFLATE_RATIO })
    : new Uint8Array(0);
  return {
    canonicalVersion, templateId, templateHash: tHash, catalogHash: cHash, provenance, contentHash,
    hashes: version >= ANNOTATIONS_FRAME_VERSION ? 'records' : 'map',
    note, annotations: annotationBytes, notes: notesBlob, templateRecord: templateBlob, planetCells: planetCellsText,
    footprints: footprintsBlob, zoneCells: zoneCellsBlob,
    decodeMap: (template) => decodeMap(new RangeDecoder(residual), template, model),
  };
}

/** Frame 10, after the frame byte: the head, then the map from the same stream. */
function readMixFrame(stream: Uint8Array): FrameFields {
  const io = new MixIo(MIX_FRAME_SITES, stream);
  io.limit = mixWorkAllowance(stream.length, 0);
  let head: MixHead;
  let notes: Uint8Array;
  let hashed: Uint8Array;
  const provenance: ProvenanceInfo = { aiUsed: false, proceduralUsed: false, appVersion: '', saveVersion: 0 };
  try {
    head = codeMixHead(io);
    notes = head.notes ? notesBytes(head.notes) : new Uint8Array(0);
    Object.assign(provenance, { aiUsed: head.aiUsed, proceduralUsed: head.proceduralUsed, appVersion: head.appVersion, saveVersion: head.saveVersion });
    if (head.createdAt !== undefined) provenance.createdAt = new Date(head.createdAt * 1000).toISOString();
    const summary = { containsAi: head.aiUsed, containsProcedural: head.proceduralUsed } as MapProvenanceSummary;
    hashed = headRecord(encodeProvenanceRecord(summary, provenance), head.templateHash, head.catalogHash);
  } catch (e) {
    throw new ImportError('corrupt', `Malformed frame head: ${e instanceof Error ? e.message : String(e)}`);
  }
  return {
    canonicalVersion: head.canonicalVersion,
    templateId: head.templateRecord.length > 0 ? null : head.templateId,
    templateHash: head.templateHash, catalogHash: head.catalogHash, provenance, contentHash: head.contentHash,
    hashes: 'all',
    head: hashed,
    note: head.recipe, annotations: head.annotations, notes,
    templateRecord: head.templateRecord, planetCells: head.planetCells, footprints: head.footprints, zoneCells: head.zoneCells,
    decodeMap: (template) => {
      const mask = head.mask ? frozenTemplateMask(template, head.mask) : null;
      if (head.mask && !mask) throw new Error('template mask is unavailable');
      io.limit = mixWorkAllowance(stream.length, template.width * template.height);
      return codeMap(io, template, mask, { half: head.half });
    },
  };
}

/** The design notes among a payload's optional records; none where it carries none or its record does not read. */
async function designNotesOf(records: ReadonlyMap<number, Uint8Array>): Promise<DesignNotes | undefined> {
  const packed = records.get(EXTRA_DESIGN_NOTES);
  if (!packed || packed.length === 0) return undefined;
  try {
    const bounds = { maxBytes: DESIGN_NOTES_MAX_BYTES, maxRatio: DESIGN_NOTES_MAX_INFLATE_RATIO };
    return readDesignNotesRecord(await inflate(packed, CompressionMethod.DeflateRaw, bounds));
  } catch (e) {
    // The frame vouches for the map; a record that does not read takes nothing from it.
    if (e instanceof ImportError) return undefined;
    throw e;
  }
}

export async function decodeMapPayload(payload: Uint8Array): Promise<DecodedMapPayload> {
  const { frame: bytes, records: extras } = await splitExtras(payload);
  const r = new ByteReader(bytes);
  const m0 = r.u8(), m1 = r.u8();
  if (m0 !== MAGIC0 || m1 !== MAGIC1) throw new ImportError('corrupt', 'Not a PetitGlyph payload (bad magic).');

  const version = r.u8();
  const frame = version === MIX_FRAME_VERSION ? readMixFrame(r.rest()) : await readFrame(r, version);
  const { canonicalVersion, provenance, contentHash, note } = frame;
  const tHash = frame.templateHash, cHash = frame.catalogHash;
  const annotationBytes = frame.annotations, notesBlob = frame.notes, templateBlob = frame.templateRecord;
  const planetCellsText = frame.planetCells, footprintsBlob = frame.footprints, zoneCellsBlob = frame.zoneCells;

  const record = templateBlob.length > 0 ? decodeTemplateRecord(templateBlob) : undefined;
  const embedded = record && planetCellsText.length > 0 ? withPlanetTrims(record, new TextDecoder().decode(planetCellsText)) : record;
  const templateId = frame.templateId ?? embedded!.id;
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

  // Frame 9: each zone the annotation record names takes its cells from the zone cells record.
  let annotationRaw: unknown;
  let zoneCellsPlain: Uint8Array = new Uint8Array(0);
  if (zoneCellsBlob.length > 0) {
    annotationRaw = annotationBytes.length > 0 ? parseAnnotationJson(annotationBytes) : undefined;
    const zones = zonesOf(annotationRaw);
    if (zones.length === 0) throw new ImportError('corrupt', 'Zone cells without a zone.');
    const zoneCells = decodeZoneCells(zoneCellsBlob, zones.length);
    zones.forEach((zone, i) => { zone.cells = zoneCells[i]; });
    zoneCellsPlain = zoneCellsBytes(zoneCells);
  }

  let decoded: ReturnType<typeof decodeMap>;
  try {
    decoded = frame.decodeMap(template);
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

  const records = [notesBlob, templateBlob, planetCellsText, footprintsBlob, zoneCellsPlain];
  const gotHash = await sha256(frame.hashes === 'map'
    ? canonicalBytes(canonical)
    : contentBytes(canonical, annotationBytes, frame.hashes === 'records' ? laterRecords(...records) : [...records, note, frame.head!]));
  if (!bytesEqual(gotHash.subarray(0, contentHash.length), contentHash)) throw new ImportError('corrupt', 'Content hash mismatch.');

  const result: DecodedMapPayload = { canonical, provenance, templateHash: tHash, catalogHash: cHash };
  if (generation !== undefined) result.generation = generation;
  if (embedded) result.template = embedded;
  if (footprintsBlob.length > 0) result.footprints = readFootprints(footprintsBlob);
  const designNotes = await designNotesOf(extras);
  if (designNotes) result.designNotes = designNotes;
  if (notesBlob.length > 0) {
    const notes = readNotes(notesBlob);
    if (notes) result.notes = notes;
  }
  if (annotationBytes.length > 0) {
    const annotations = decodeAnnotations(annotationRaw ?? parseAnnotationJson(annotationBytes));
    if (!annotations) throw new ImportError('decode-failed', 'Malformed annotation record.');
    result.annotations = annotations;
  }
  return result;
}
