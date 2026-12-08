/** Writes and reads blueprint files; reading treats the text as untrusted and admits every number. */
import { TerrainType, type Corners } from '../../core/model/types';
import { BLUEPRINT_MAX_SIDE, standingRises, type BlueprintBody, type BlueprintCell, type BlueprintObject } from '../../tools/blueprint';
import { MAX_IMPORT_BYTES, MAX_OBJECTS_PER_CELL, SPAN_MAX_LENGTH } from '../save/limits';
import { PLANET_MAX_CELLS } from '../../core/model/planet';
import { clampText } from '../../core/base/text';
import { ID_MAX_LENGTH, isRecord, isValidId } from '../../core/base/guards';
import { isValidCorners, isValidRotation } from '../save/admission';
import { isValidElevation } from '../../core/model/terrain-text';
import { currentCatalogId } from '../../config/catalog/retired-ids';
import { recordFootprints, standAtWrittenFootprint, writtenFootprints, type WrittenFootprints } from '../save/footprints';
import {
  BLUEPRINT_FILE_FORMAT, BLUEPRINT_FILE_MAX_RECORDS, BLUEPRINT_FILE_VERSION, BLUEPRINT_NAME_MAX,
  BLUEPRINT_THUMB_MAX_CHARS, builtInFolderOf, type BlueprintFileError, type BlueprintFraming, type BlueprintRecord, type BlueprintTextPart,
  type ThumbView,
} from './format';

type Json = Record<string, unknown>;

/** Thrown inside admission; the entry point turns it into `'malformed'`. */
class Malformed extends Error {}
const bad = (): never => { throw new Malformed(); };

const intIn = (v: unknown, lo: number, hi: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : bad());
const halfStepIn = (v: unknown, lo: number, hi: number): number => (typeof v === 'number' && Number.isInteger(v * 2) && v >= lo && v <= hi ? v : bad());

const clampName = (v: unknown): string | null => clampText(v, BLUEPRINT_NAME_MAX);

const PARTS: readonly BlueprintTextPart[] = ['name', 'author', 'folder'];

const admitCorners = (v: unknown): Corners => (isValidCorners(v) ? [...v] as Corners : bad());
const admitElevation = (v: unknown): number => (isValidElevation(v) ? v : bad());

function admitCell(v: unknown): BlueprintCell | null {
  if (v === null) return null;
  if (!isRecord(v)) return bad();
  const type = v.type === TerrainType.Mountain || v.type === TerrainType.Water ? (v.type as TerrainType) : bad();
  const cell: { -readonly [K in keyof BlueprintCell]: BlueprintCell[K] } = { type, rise: admitElevation(v.rise) };
  if (v.corners !== undefined) cell.corners = admitCorners(v.corners);
  if (v.patchOnly === true) cell.patchOnly = true;
  else if (v.patchOnly !== undefined && v.patchOnly !== false) bad();
  if (v.patchBase !== undefined) cell.patchBase = admitElevation(v.patchBase);
  return cell;
}

const inFrame = (v: number, side: number): boolean => v >= -1 && v <= side;

/** One body object; a retired catalog id reads as its replacement, and an item `written` names
 *  another footprint for stands where it stood at that one while that stays in the frame. */
function admitObject(v: unknown, w: number, h: number, written: WrittenFootprints): BlueprintObject {
  if (!isRecord(v) || typeof v.catalogId !== 'string' || v.catalogId.length === 0 || v.catalogId.length > ID_MAX_LENGTH) return bad();
  if (!isValidRotation(v.rotation)) return bad();
  const out: { -readonly [K in keyof BlueprintObject]: BlueprintObject[K] } = {
    catalogId: currentCatalogId(v.catalogId),
    x: halfStepIn(v.x, -1, w),
    y: halfStepIn(v.y, -1, h),
    rotation: v.rotation,
    rise: admitElevation(v.rise),
  };
  if (v.spanLength !== undefined) out.spanLength = intIn(v.spanLength, 1, SPAN_MAX_LENGTH);
  if (v.corners !== undefined) out.corners = admitCorners(v.corners);
  const at = standAtWrittenFootprint({ ...out, writtenId: v.catalogId, position: { x: out.x, y: out.y } }, written, (p) => inFrame(p.x, w) && inFrame(p.y, h));
  out.x = at.x;
  out.y = at.y;
  return out;
}

function admitBody(v: unknown): BlueprintBody {
  if (!isRecord(v)) return bad();
  const w = intIn(v.w, 1, BLUEPRINT_MAX_SIDE);
  const h = intIn(v.h, 1, BLUEPRINT_MAX_SIDE);
  // The frame rests on (w + 1) * (h + 1) terrain cells.
  if (!Array.isArray(v.cells) || v.cells.length !== (w + 1) * (h + 1)) return bad();
  if (!Array.isArray(v.objects) || v.objects.length > w * h * MAX_OBJECTS_PER_CELL) return bad();
  const written = writtenFootprints(v.footprints);
  return { w, h, cells: v.cells.map(admitCell), objects: v.objects.map((o) => admitObject(o, w, h, written)) };
}

/** A body as files and stores write it: the body, and the footprints its items were written at
 *  (`save/footprints.ts`) when any differs from the baseline. */
export function blueprintBodyJson(body: BlueprintBody): Json {
  const footprints = recordFootprints(body.objects.map((o) => o.catalogId));
  return footprints ? { ...body, footprints } : { ...body };
}

/** A body as a blueprint file holds it, admitted by the file's rules, or null when it fails them. */
export function admitBlueprintBody(v: unknown): BlueprintBody | null {
  try {
    return admitBody(v);
  } catch (e) {
    if (e instanceof Malformed) return null;
    throw e;
  }
}

/** A missing or invalid thumbnail reads as empty so the record still opens; an import replaces an
 *  older file's thumbnails with the app's own drawing (`editor/editing/blueprint/import-file.ts:importBlueprintFile`). */
const admitThumb = (v: unknown): string => (typeof v === 'string' && v.length <= BLUEPRINT_THUMB_MAX_CHARS && /^data:image\/[a-z0-9.+-]+[;,]/i.test(v) ? v : '');

const numberIn = (v: unknown, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : bad());
/** A length or place in map cells or scene units, which no planet reaches past. */
const reach = (v: unknown): number => numberIn(v, -PLANET_MAX_CELLS, PLANET_MAX_CELLS);
const point = (v: unknown): { x: number; y: number; z: number } => (isRecord(v) ? { x: reach(v.x), y: reach(v.y), z: reach(v.z) } : bad());
/** The farthest orbit a lifted picture may be drawn from, in the scene's resting distance. */
const LIFT_DIST_MAX = 2;

function admitLifted(v: unknown): NonNullable<ThumbView['lifted']> {
  if (!isRecord(v)) return bad();
  if (v.eye !== undefined || v.target !== undefined) {
    const part = isRecord(v.part) ? v.part : bad();
    const x = numberIn(part.x, 0, 1), y = numberIn(part.y, 0, 1);
    const w = numberIn(part.w, 0, 1 - x), h = numberIn(part.h, 0, 1 - y);
    if (w === 0 || h === 0) bad();
    return { eye: point(v.eye), target: point(v.target), aspect: numberIn(v.aspect, 0.05, 20), part: { x, y, w, h } };
  }
  const dist = numberIn(v.dist, 0, LIFT_DIST_MAX);
  if (dist === 0) bad();
  return {
    az: numberIn(v.az, -720, 720), el: numberIn(v.el, -90, 90), dist,
    ...(v.tx !== undefined ? { tx: reach(v.tx) } : {}), ...(v.tz !== undefined ? { tz: reach(v.tz) } : {}),
  };
}

function admitFlat(v: unknown): NonNullable<ThumbView['flat']> {
  if (!isRecord(v)) return bad();
  const width = numberIn(v.width, 0, PLANET_MAX_CELLS), height = numberIn(v.height, 0, PLANET_MAX_CELLS);
  if (width === 0 || height === 0) bad();
  return { x: reach(v.x), y: reach(v.y), width, height, ...(v.turn !== undefined ? { turn: numberIn(v.turn, -2 * Math.PI, 2 * Math.PI) } : {}) };
}

/** A record's framing, or undefined when it has none or any part of it is malformed: its pictures
 *  then frame the body by themselves. Where it fits is decided where it is drawn (`thumbs.ts:framingOn`). */
function admitFraming(v: unknown): BlueprintFraming | undefined {
  if (v === undefined) return undefined;
  try {
    if (!isRecord(v) || !isValidId(v.template) || !isRecord(v.at)) return bad();
    const at = { x: intIn(v.at.x, 0, PLANET_MAX_CELLS), y: intIn(v.at.y, 0, PLANET_MAX_CELLS) };
    return {
      template: v.template, at,
      ...(v.flat !== undefined ? { flat: admitFlat(v.flat) } : {}),
      ...(v.lifted !== undefined ? { lifted: admitLifted(v.lifted) } : {}),
    };
  } catch (e) {
    if (e instanceof Malformed) return undefined;
    throw e;
  }
}

function admitRecord(v: unknown): BlueprintRecord {
  if (!isRecord(v)) return bad();
  if (!isValidId(v.id)) return bad();
  const name = clampName(v.name) ?? bad();
  if (typeof v.savedAt !== 'number' || !Number.isFinite(v.savedAt) || v.savedAt < 0) return bad();
  const thumbs = isRecord(v.thumbs) ? v.thumbs : {};
  const framing = admitFraming(v.framing);
  return {
    id: v.id,
    name,
    folder: clampName(v.folder),
    author: clampName(v.author),
    origin: clampName(v.origin),
    savedAt: v.savedAt,
    appVersion: typeof v.appVersion === 'string' ? v.appVersion.slice(0, 40) : '',
    body: standingRises(admitBody(v.body)),
    thumbs: { flat: admitThumb(thumbs.flat), lifted: admitThumb(thumbs.lifted) },
    ...(framing ? { framing } : {}),
  };
}

/** One stored or received record admitted by the same rules as a file's, or null when it fails them;
 *  it keeps the marks only the library writes: the texts waiting for review, the app's own name and
 *  the app's own folders. */
export function admitBlueprintRecord(v: unknown): BlueprintRecord | null {
  try {
    const r = admitRecord(v);
    const json = v as Json;
    const held = Array.isArray(json.unreviewed) ? PARTS.filter((p) => (json.unreviewed as unknown[]).includes(p)) : [];
    return {
      ...r,
      ...(typeof json.folder === 'string' && builtInFolderOf(json.folder) ? { folder: json.folder } : {}),
      ...(held.length > 0 ? { unreviewed: held } : {}),
      ...(json.appName === true ? { appName: true as const } : {}),
    };
  } catch (e) {
    if (e instanceof Malformed) return null;
    throw e;
  }
}

/** A record as a file writes it: its framing in place of its pictures, which an import draws afresh. */
function recordJson(r: BlueprintRecord): Json {
  return {
    id: r.id, name: r.name, folder: r.folder, author: r.author, origin: r.origin, savedAt: r.savedAt,
    appVersion: r.appVersion, body: blueprintBodyJson(r.body), ...(r.framing ? { framing: r.framing } : {}),
  };
}

/** A record as the library stores it: every field, the library's own marks included, with its body
 *  as a file writes one. */
export function storedBlueprintRecord(r: BlueprintRecord): Json {
  return { ...r, body: blueprintBodyJson(r.body) };
}

/** What a blueprint file carries besides each blueprint's name, size and body, and how it is laid out:
 *  a part left out is written as a record with none (no author, no folder, no thumbnail framing), which
 *  every reader already takes, so leaving one out never changes the format. */
export interface BlueprintFileChoices {
  readonly authors: boolean;
  readonly folders: boolean;
  readonly pictures: boolean;
  readonly pretty: boolean;
}

/** A file as Export always wrote one: every part, compact. */
export const WHOLE_BLUEPRINT_FILE: BlueprintFileChoices = { authors: true, folders: true, pictures: true, pretty: false };

/** A file of `records`, each naming the folder it lands in, carrying what `choices` keeps. */
export function encodeBlueprints(records: readonly BlueprintRecord[], choices: BlueprintFileChoices = WHOLE_BLUEPRINT_FILE): string {
  const kept = records.map((r) => recordJson({
    ...r,
    ...(choices.authors ? {} : { author: null }),
    ...(choices.folders ? {} : { folder: null }),
    ...(choices.pictures ? {} : { framing: undefined }),
  }));
  return JSON.stringify({ format: BLUEPRINT_FILE_FORMAT, version: BLUEPRINT_FILE_VERSION, records: kept }, null, choices.pretty ? 2 : undefined);
}

/** What a blueprint file holds: its records, each `folder` the folder the file names for it, which a
 *  version 1 file names once for all its records; and where one naming none lands, the folder open as a
 *  version 1 file was dropped, else its author's folder. */
export interface BlueprintFile { readonly records: BlueprintRecord[]; readonly unfiled: 'open-folder' | 'author-folder' }

/** Records received from outside, a version 2 file's or a share code's, admitted by the file's
 *  rules (each body through `admitBlueprintBody`'s admission), or null when one fails them. */
export function admitBlueprintFile(records: readonly unknown[]): BlueprintFile | null {
  if (records.length > BLUEPRINT_FILE_MAX_RECORDS) return null;
  try {
    return { records: records.map(admitRecord), unfiled: 'author-folder' };
  } catch (e) {
    if (e instanceof Malformed) return null;
    throw e;
  }
}

/** Reads a blueprint file; never throws. Records naming unknown catalog items are kept, since
 *  placement skips what it does not know. */
export function decodeBlueprints(text: string): BlueprintFile | { error: BlueprintFileError } {
  if (text.length > MAX_IMPORT_BYTES) return { error: 'malformed' };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { error: 'not-blueprint' }; }
  if (!isRecord(raw) || raw.format !== BLUEPRINT_FILE_FORMAT) return { error: 'not-blueprint' };
  if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) return { error: 'malformed' };
  if (raw.version > BLUEPRINT_FILE_VERSION) return { error: 'too-new' };
  if (!Array.isArray(raw.records)) return { error: 'malformed' };
  const file = admitBlueprintFile(raw.records);
  if (!file) return { error: 'malformed' };
  if (raw.version > 1) return file;
  const folder = clampName(raw.folder);
  return { records: file.records.map((r) => ({ ...r, folder })), unfiled: 'open-folder' };
}
