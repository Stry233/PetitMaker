/** Writes and reads blueprint files; reading treats the text as untrusted and admits every number.
 *  A file writes what it shares with a map file as the map writes it (`fileBodyJson`, `recordJson`);
 *  the reader takes each field by the shape it finds, a file's own or the library's, never by the
 *  file's version, so a file written in the earlier shapes opens as it did. */
import type { Corners, TerrainCell } from '../../core/model/types';
import { isIsletCell } from '../../core/model/blueprint';
import { isEmptyCorners, isSquareCorners } from '../../core/model/corners';
import { BLUEPRINT_MAX_SIDE, standingRises, type BlueprintBody, type BlueprintCell, type BlueprintObject } from '../../tools/blueprint';
import { MAX_IMPORT_BYTES, MAX_OBJECTS_PER_CELL, SPAN_MAX_LENGTH } from '../save/admission/limits';
import { PLANET_MAX_CELLS } from '../../core/model/planet/planet';
import { clampText } from '../../core/base/text';
import { ID_MAX_LENGTH, isRecord, isValidId } from '../../core/base/guards';
import { isValidCorners, isValidRotation, standingKey } from '../save/admission/admission';
import { decodeCorners, decodePlanetTerrain, encodePlanetTerrain, isValidElevation, isValidTerrainType } from '../../core/model/terrain-text';
import { RunLengthError } from '../../core/base/rle';
import { objectRecord } from '../save/records/object-record';
import { currentCatalogId } from '../../config/catalog/retired-ids';
import { recordFootprints, standAtWrittenFootprint, writtenFootprints, type WrittenFootprints } from '../save/admission/footprints';
import { costSection, type CostSection } from '../save/records/cost-section';
import { exportManifest, sealFile, verifyIntegrity, type FileIntegrity } from '../save/records/manifest';
import { costOf } from '../../state/map/map-cost';
import {
  BLUEPRINT_FILE_FORMAT, BLUEPRINT_FILE_MAX_RECORDS, BLUEPRINT_FILE_VERSION, BLUEPRINT_FOLDER_LABEL_MAX, BLUEPRINT_NAME_MAX,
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

/** A body's cell read from a list of cells. */
function admitCell(v: unknown): BlueprintCell | null {
  if (v === null) return null;
  if (!isRecord(v)) return bad();
  const type = isValidTerrainType(v.type) ? v.type : bad();
  const cell: { -readonly [K in keyof BlueprintCell]: BlueprintCell[K] } = { type, rise: admitElevation(v.rise) };
  if (v.corners !== undefined) cell.corners = admitCorners(v.corners);
  if (v.patchOnly === true) cell.patchOnly = true;
  else if (v.patchOnly !== undefined && v.patchOnly !== false) bad();
  if (v.patchBase !== undefined) cell.patchBase = admitElevation(v.patchBase);
  return admitIslet(cell);
}

/** `c`, refused when it is land in water off the water's own height, or a cut on the water that rounds
 *  nothing or leaves none of it. */
function admitIslet(c: BlueprintCell): BlueprintCell {
  if (!isIsletCell(c)) return c;
  const rounds = !!c.corners && !isSquareCorners(c.corners) && !isEmptyCorners(c.corners);
  return c.rise !== 0 || c.patchBase !== undefined || (c.patchOnly && !rounds) ? bad() : c;
}

/** Whether two bodies are one as a file tells them. A file writes no cut for a corner that has none,
 *  so a body holding four square corners on a cell or an object is the one holding none, which is
 *  what the file of either reads back as. */
export function sameBlueprintBody(a: BlueprintBody, b: BlueprintBody): boolean {
  return JSON.stringify(fileBodyJson(a)) === JSON.stringify(fileBodyJson(b));
}

/** A body's cell as a map's terrain, its rises standing as elevations, and back. */
function terrainOf(c: BlueprintCell): TerrainCell {
  return {
    type: c.type, elevation: c.rise,
    ...(c.corners ? { corners: [...c.corners] as Corners } : {}),
    ...(c.patchOnly ? { patchOnly: true } : {}),
    ...(c.patchBase !== undefined ? { patchBase: c.patchBase } : {}),
  };
}
function cellOf(t: TerrainCell): BlueprintCell {
  return admitIslet({
    type: t.type, rise: t.elevation,
    ...(t.corners ? { corners: t.corners } : {}),
    ...(t.patchOnly ? { patchOnly: true } : {}),
    ...(t.patchBase !== undefined ? { patchBase: t.patchBase } : {}),
  });
}

/** The `count` cells of a body, from the map's cell text a file writes or the list the library and
 *  earlier files hold. */
function admitCells(v: unknown, count: number): (BlueprintCell | null)[] {
  if (typeof v !== 'string') return Array.isArray(v) && v.length === count ? v.map(admitCell) : bad();
  try {
    return decodePlanetTerrain(v, count).map((t) => (t ? cellOf(t) : null));
  } catch (e) {
    if (e instanceof RunLengthError || e instanceof RangeError) return bad();
    throw e;
  }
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
  // Cut corners as a map's object writes them, or as a list.
  if (v.corners !== undefined) out.corners = typeof v.corners === 'string' ? decodeCorners(v.corners) : admitCorners(v.corners);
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
  const cells = admitCells(v.cells, (w + 1) * (h + 1));
  if (!Array.isArray(v.objects) || v.objects.length > w * h * MAX_OBJECTS_PER_CELL) return bad();
  const written = writtenFootprints(v.footprints);
  // A record standing exactly as an earlier one is read once, as a map reads it.
  const standing = new Set<string>();
  const objects = v.objects.map((o) => admitObject(o, w, h, written)).filter((o) => {
    const key = standingKey({ ...o, elevation: o.rise });
    if (standing.has(key)) return false;
    standing.add(key);
    return true;
  });
  return { w, h, cells, objects };
}

/** A body as the library stores it and a map's group keeps what it skipped: the body as held, and the
 *  footprints its items were written at (`save/admission/footprints.ts`) when any differs from the baseline.
 *  Stored records are read back in this shape for good, so it never changes. */
export function blueprintBodyJson(body: BlueprintBody): Json {
  const footprints = recordFootprints(body.objects.map((o) => o.catalogId));
  return footprints ? { ...body, footprints } : { ...body };
}

/** A body as a file writes it, in a map file's shapes: its cells as the map's cell text and each
 *  object as the map's record of one, with the two things a body holds apart from any map: heights
 *  are rises, and an object has no placement id. */
function fileBodyJson(body: BlueprintBody): Json {
  const footprints = recordFootprints(body.objects.map((o) => o.catalogId));
  return {
    w: body.w, h: body.h,
    cells: encodePlanetTerrain(body.cells.map((c) => (c ? terrainOf(c) : null))),
    objects: body.objects.map((o) => objectRecord(o, 'rise', o.rise)),
    ...(footprints ? { footprints } : {}),
  };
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
 *  then frame the body by themselves. Where it fits is decided where it is drawn (`export/run/blueprint-thumbs.ts:framingOn`). */
function admitFraming(v: unknown): BlueprintFraming | undefined {
  if (v === undefined) return undefined;
  try {
    if (!isRecord(v) || !isRecord(v.at)) return bad();
    // The planet's id under a map file's name for it, or the name the library keeps.
    const template = v.templateId ?? v.template;
    if (!isValidId(template)) return bad();
    const at = { x: intIn(v.at.x, 0, PLANET_MAX_CELLS), y: intIn(v.at.y, 0, PLANET_MAX_CELLS) };
    return {
      template, at,
      ...(v.flat !== undefined ? { flat: admitFlat(v.flat) } : {}),
      ...(v.lifted !== undefined ? { lifted: admitLifted(v.lifted) } : {}),
    };
  } catch (e) {
    if (e instanceof Malformed) return undefined;
    throw e;
  }
}

/** The latest time a text can state, in milliseconds. */
const TIME_MAX = 8.64e15;

/** A record's save time in milliseconds, from the ISO 8601 text a file writes or the number the
 *  library and earlier files hold. */
function admitTime(v: unknown): number {
  const ms = typeof v === 'string' && v.length <= 40 ? Date.parse(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(ms) && ms >= 0 ? ms : bad();
}

/** A save time as a file writes it: as a map file writes its times, or the number itself where no
 *  text states it exactly (a part of a millisecond, or past the last date). */
function writtenTime(ms: number): string | number {
  return Number.isInteger(ms) && ms <= TIME_MAX ? new Date(ms).toISOString() : ms;
}

/** One record; its folder is kept up to `folderMax` units: a stored record's a name, a received
 *  record's the text its file wrote, which may be an author's folder as shown. */
function admitRecord(v: unknown, folderMax = BLUEPRINT_NAME_MAX): BlueprintRecord {
  if (!isRecord(v)) return bad();
  if (!isValidId(v.id)) return bad();
  const name = clampName(v.name) ?? bad();
  const savedAt = admitTime(v.savedAt);
  const thumbs = isRecord(v.thumbs) ? v.thumbs : {};
  const framing = admitFraming(v.framing);
  return {
    id: v.id,
    name,
    folder: clampText(v.folder, folderMax),
    author: clampName(v.author),
    origin: clampName(v.origin),
    savedAt,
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

/** What a body's objects cost at the game's shops, counted from the body itself. */
function bodyCost(body: BlueprintBody): CostSection {
  const counts = new Map<string, number>();
  for (const o of body.objects) counts.set(o.catalogId, (counts.get(o.catalogId) ?? 0) + 1);
  return costSection(costOf(counts));
}

/** A framing as a file writes it: the planet it stands on under a map file's name for a planet. */
function framingJson({ template, ...view }: BlueprintFraming): Json {
  return { templateId: template, ...view };
}

/** A record as a file writes it: its save time as text, its framing in place of its pictures, which an
 *  import draws afresh, and what it costs at the game's shops, which no reader takes back. `body` and
 *  `cost` are what stands under those two keys, which a measurement gives a stand-in for. */
function recordJson(r: BlueprintRecord, body: unknown = fileBodyJson(r.body), cost: unknown = bodyCost(r.body)): Json {
  return {
    id: r.id, name: r.name, folder: r.folder, author: r.author, origin: r.origin, savedAt: writtenTime(r.savedAt),
    appVersion: r.appVersion, body, ...(r.framing ? { framing: framingJson(r.framing) } : {}),
    cost,
  };
}

/** The text of a file of `records`, each as `recordJson` gives it. A file `handedOut` ends with the
 *  manifest of an export made now, as a map file does (`save/records/manifest.ts`): a field beside the three
 *  every version 2 reader takes, so it changes no reading and needs no new version. */
function fileText(records: readonly Json[], pretty: boolean, handedOut = false): string {
  const file = { format: BLUEPRINT_FILE_FORMAT, version: BLUEPRINT_FILE_VERSION, records };
  if (!handedOut) return JSON.stringify(file, null, pretty ? 2 : undefined);
  const signed = { ...file, manifest: exportManifest() };
  sealFile(signed);
  return JSON.stringify(signed, null, pretty ? 2 : undefined);
}

const utf8Bytes = (text: string): number => new TextEncoder().encode(text).length;

/** A record as the library stores it: every field as held, the library's own marks included, its body
 *  with the footprints it was written at. */
export function storedBlueprintRecord(r: BlueprintRecord): Json {
  return { ...r, body: blueprintBodyJson(r.body) };
}

/** What a blueprint file carries besides each blueprint's name, size and body, and how it is laid out:
 *  a part left out is written as a record with none (no author, no folder, no thumbnail framing), which
 *  every reader already takes, so leaving one out never changes the format. What each leaves out is
 *  `carried`'s to say. */
export interface BlueprintFileChoices {
  readonly authors: boolean;
  readonly folders: boolean;
  readonly pictures: boolean;
  readonly pretty: boolean;
}

/** A part a blueprint file may leave out. */
export type BlueprintFilePart = 'authors' | 'folders' | 'pictures';

/** A file as Export always wrote one: every part, compact. */
export const WHOLE_BLUEPRINT_FILE: BlueprintFileChoices = { authors: true, folders: true, pictures: true, pretty: false };

/** A record on its way into a file: `folder` is the name the file gives its folder, and
 *  `folderNamesAuthor` says that name is made from an author's name, as an author's folder shows it. */
export type OutgoingBlueprint = BlueprintRecord & { readonly folderNamesAuthor?: boolean };

/** `r` with what a file under `choices` carries of it. A file without authors names none: no record's
 *  author and no folder named after one, though a name someone typed is kept as typed. Adapted from
 *  stays, the credit a blueprint never loses. */
function carried(r: OutgoingBlueprint, choices: BlueprintFileChoices): BlueprintRecord {
  const { folderNamesAuthor, ...record } = r;
  return {
    ...record,
    ...(choices.authors ? {} : { author: null }),
    ...(choices.folders && (choices.authors || !folderNamesAuthor) ? {} : { folder: null }),
    ...(choices.pictures ? {} : { framing: undefined }),
  };
}

/** The records of a file alone, each naming the folder it lands in, carrying what `choices` keeps:
 *  what the app's own example file is built as. A file handed out is `writeBlueprintFile`'s. */
export function encodeBlueprints(records: readonly OutgoingBlueprint[], choices: BlueprintFileChoices = WHOLE_BLUEPRINT_FILE): string {
  return fileText(records.map((r) => recordJson(carried(r, choices))), choices.pretty);
}

/** What a file of the measured records would weigh and carry under any choices. */
interface BlueprintFileMeasure {
  /** The file's size in bytes, as `writeBlueprintFile` reports it for the same choices. */
  bytes(choices: BlueprintFileChoices): number;
  /** Whether the records have anything of `part` for a file under `choices` to carry: for the authors,
   *  an author or a folder named after one. */
  holds(part: BlueprintFilePart, choices: BlueprintFileChoices): boolean;
}

/** Measures a file of `records` without writing it. A body and its cost read the same under every
 *  choice, and JSON writes a value the same wherever it stands at one depth, so each record's are
 *  weighed once per layout, on that layout's first measure, and a choice writes only the records'
 *  short fields around a stand-in for them. */
export function measureBlueprintFile(records: readonly OutgoingBlueprint[]): BlueprintFileMeasure {
  const STAND_IN = 0;
  // A manifest is as long whatever it seals, so the one written here stands for the file's.
  const around = (choices: BlueprintFileChoices): number =>
    utf8Bytes(fileText(records.map((r) => recordJson(carried(r, choices), STAND_IN, STAND_IN)), choices.pretty, true));
  const weighed = new Map<boolean, number>();
  const fixed = (pretty: boolean): number => {
    let bytes = weighed.get(pretty);
    if (bytes === undefined) {
      const alone = (body: unknown, cost: unknown): number => utf8Bytes(fileText([{ body, cost }], pretty));
      const empty = alone(STAND_IN, STAND_IN);
      bytes = records.reduce((sum, r) => sum + alone(fileBodyJson(r.body), bodyCost(r.body)) - empty, 0);
      weighed.set(pretty, bytes);
    }
    return bytes;
  };
  return {
    bytes: (choices) => fixed(choices.pretty) + around(choices),
    holds: (part, choices) => records.some((r) => {
      const kept = carried(r, { ...choices, [part]: true });
      if (part === 'authors') return kept.author !== null || (r.folder !== null && r.folderNamesAuthor === true);
      return part === 'folders' ? kept.folder !== null : kept.framing !== undefined;
    }),
  };
}

/** Why a file of blueprints is not written: it would hold more blueprints than a reader admits, or
 *  more bytes than an import reads. */
export type BlueprintFileRefusal = 'too-many' | 'too-large';

/** The file of `records` under `choices`, ending with its manifest, with its size in bytes, or why no
 *  import would open it. Every file the app hands out is written here, so none leaves that
 *  `decodeBlueprints` or the file import's size bound refuses, and each carries its integrity code. */
export function writeBlueprintFile(
  records: readonly OutgoingBlueprint[], choices: BlueprintFileChoices = WHOLE_BLUEPRINT_FILE,
): { text: string; bytes: number } | { refused: BlueprintFileRefusal } {
  if (records.length > BLUEPRINT_FILE_MAX_RECORDS) return { refused: 'too-many' };
  const text = fileText(records.map((r) => recordJson(carried(r, choices))), choices.pretty, true);
  // UTF-8 never takes fewer bytes than the text has UTF-16 units, so this bounds both of the readers' measures.
  const bytes = utf8Bytes(text);
  return bytes > MAX_IMPORT_BYTES ? { refused: 'too-large' } : { text, bytes };
}

/** What a blueprint file holds: its records, each `folder` the folder the file names for it, which a
 *  version 1 file names once for all its records, as written up to `BLUEPRINT_FOLDER_LABEL_MAX`, so
 *  whoever files a record reads the name before cutting it to a folder's; and where one naming none
 *  lands, the folder open as a version 1 file was dropped, else its author's folder. */
export interface BlueprintFile { readonly records: BlueprintRecord[]; readonly unfiled: 'open-folder' | 'author-folder' }

/** Records received from outside, a version 2 file's or a share code's, admitted by the file's
 *  rules (each body through `admitBlueprintBody`'s admission), or null when one fails them. */
export function admitBlueprintFile(records: readonly unknown[]): BlueprintFile | null {
  if (records.length > BLUEPRINT_FILE_MAX_RECORDS) return null;
  try {
    return { records: records.map((r) => admitRecord(r, BLUEPRINT_FOLDER_LABEL_MAX)), unfiled: 'author-folder' };
  } catch (e) {
    if (e instanceof Malformed) return null;
    throw e;
  }
}

/** A file as read: what it holds, and whether it still reads as it was exported, which a file without
 *  an integrity code (every file written before the manifest, and one made by hand) never answers. */
type ReadBlueprintFile = BlueprintFile & { readonly integrity: FileIntegrity };

/** Reads a blueprint file; never throws. Records naming unknown catalog items are kept, since
 *  placement skips what it does not know. The manifest decides nothing of what is read. */
export function decodeBlueprints(text: string): ReadBlueprintFile | { error: BlueprintFileError } {
  if (text.length > MAX_IMPORT_BYTES) return { error: 'malformed' };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { error: 'not-blueprint' }; }
  if (!isRecord(raw) || raw.format !== BLUEPRINT_FILE_FORMAT) return { error: 'not-blueprint' };
  if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) return { error: 'malformed' };
  if (raw.version > BLUEPRINT_FILE_VERSION) return { error: 'too-new' };
  if (!Array.isArray(raw.records)) return { error: 'malformed' };
  const file = admitBlueprintFile(raw.records);
  if (!file) return { error: 'malformed' };
  const integrity = verifyIntegrity(raw);
  if (raw.version > 1) return { ...file, integrity };
  const folder = clampText(raw.folder, BLUEPRINT_FOLDER_LABEL_MAX);
  return { records: file.records.map((r) => ({ ...r, folder })), unfiled: 'open-folder', integrity };
}
