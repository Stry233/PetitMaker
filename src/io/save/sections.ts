/** Assembles additive JSON sections from explicit map, history and session inputs. Older readers ignore unknown sections. */

import { attributedNotes } from '../../state/map/notes-attribution';
import { TerrainType, type GridState, type MapNotes } from '../../core/model/types';
import type { HistoryEntry } from '../../core/commands/command-apply';
import { buildSaveFile } from './json-codec';
import { encodeHistory } from './sections/history-codec';
import { getCatalogItem } from '../../state/catalog/catalog';
import { getMapStats, placedLoad } from '../../state/map/map-stats';
import { costSection, writtenShopPrice, type CostSection } from './records/cost-section';
import { mapCost } from '../../state/map/map-cost';
import { templateHash } from './canonical';
import { exportManifest, sealFile, type FileManifest } from './records/manifest';
import { CURRENT_VERSION, MAP_FILE_FORMAT, type PersistedCamera, type SaveFile } from './format';
import { roundLoad } from '../../core/model/load';
import type { ExportableState } from './exportable-state';
import { MAX_IMPORT_BYTES } from './admission/limits';
import { conversationFitsFile, packConversation, type CarriedConversation } from './sections/conversation';

export type { MapNotes };

/** What a section cannot be written without: map data, or the conversation the assistant keeps with the map. */
export type SectionNeed = 'generation' | 'provenance' | 'conversation';

interface SectionSpec {
  /** The export's choice. */
  readonly key: string;
  /** The save-file fields it writes; the section's size is theirs. */
  readonly fields: readonly (keyof SaveFile)[];
  readonly needs?: SectionNeed;
  /** Whether a new export carries it: always (`true`), or where the map holds what the section
   *  writes (`'written'`); a section with `needs` is carried when the map has that data, unless it
   *  is carried only by choice (`false`). */
  readonly byDefault?: boolean | 'written';
  /** Writes or removes the section's fields on the file `buildSaveFile` began. */
  readonly write: (file: SaveFile, state: GridState, opts: ExportJsonOptions) => void;
}

/**
 * The optional sections of a sectioned export, in the order the file writes them. Every other
 * field is the core, which travels with the manifest whatever is chosen. The export's options, the
 * size of each section and the window's estimate all read this table.
 */
export const SECTIONS = [
  { key: 'annotations', fields: ['annotations'], byDefault: true, write: (file, _state, opts) => { if (!opts.carry.annotations) delete file.annotations; } },
  // Attributed notes travel whatever is chosen. A map with a title or a description carries them by
  // default, so its file opens again under the map's title.
  { key: 'notes', fields: ['notes'], byDefault: 'written', write: (file, state, opts) => { file.notes = attributedNotes(state, chosenNotes(opts, file.notes)); } },
  { key: 'generation', fields: ['generation'], needs: 'generation', write: (file, state, opts) => { if (opts.carry.generation && state.generation) file.generation = state.generation; } },
  { key: 'provenance', fields: ['provenance'], needs: 'provenance', write: (file, _state, opts) => { if (!opts.carry.provenance) delete file.provenance; } },
  { key: 'history', fields: ['history'], write: (file, _state, opts) => { const history = historySection(opts); if (history) file.history = history; } },
  // The camera is begun with the file, where autosave writes it too (`save/sections/camera.ts`).
  { key: 'session', fields: ['session', 'camera'], write: (file, _state, opts) => {
    if (opts.carry.session && opts.session) file.session = { v: 1, lockedLayers: [...opts.session.lockedLayers] } satisfies SessionSection;
  } },
  { key: 'stats', fields: ['stats'], write: (file, state, opts) => { if (opts.carry.stats) file.stats = buildStats(state); } },
  { key: 'catalog', fields: ['catalogInfo'], write: (file, state, opts) => { if (opts.carry.catalog) file.catalogInfo = buildCatalogInfo(state); } },
  // Every word the player gave the assistant leaves with it, so it is carried only where it was chosen.
  { key: 'conversation', fields: ['conversation'], needs: 'conversation', byDefault: false, write: (file, _state, opts) => {
    if (opts.carry.conversation && opts.conversation !== undefined) file.conversation = packConversation(opts.conversation);
  } },
] as const satisfies readonly SectionSpec[];

export type SectionKey = (typeof SECTIONS)[number]['key'];

/** A carry record with exactly `keys` on. */
export function carrying(...keys: SectionKey[]): Record<SectionKey, boolean> {
  return Object.fromEntries(SECTIONS.map(({ key }) => [key, keys.includes(key)])) as Record<SectionKey, boolean>;
}

/** The session section's wire shape. Files written before the camera moved to `camera` carry a 2D
 *  `camera: { x, y, zoom }` here too, which import still reads. */
interface SessionSection {
  v: 1;
  lockedLayers: number[];
}

interface StatsSection {
  cells: { byType: Record<string, number>; byElevation: number[] };
  objects: { total: number; byCategory: Record<string, number> };
  load: { total: number };
  cost: CostSection;
}

interface CatalogInfoEntry {
  name: string;
  w: number;
  h: number;
  category: string;
  loadValue: number;
  /** What a shop of the game sells one for; absent on an item no shop prices. */
  shopPrice?: ReturnType<typeof writtenShopPrice>;
}

/** A map file's manifest: what every exported file states (`records/manifest.ts`), with the save format's
 *  version and the signature of the planet the map stands on. */
interface ManifestSection extends FileManifest {
  saveVersion: number;
  templateHash: number;
}

export interface ExportJsonOptions {
  /** The optional sections the file carries; one the map has no data for is left out. */
  carry: Readonly<Record<SectionKey, boolean>>;
  /** The title and description written when notes are carried; the map's own when absent. Pure:
   *  never written back to the map. */
  notes?: MapNotes;
  /** The undo entries written when history is carried. */
  history?: { entries: HistoryEntry[]; depth: 'all' | number };
  /** The locked layers and camera poses written when the session is carried. */
  session?: { lockedLayers: Iterable<number>; camera?: PersistedCamera };
  /** The assistant's conversation written when it is carried (`save/sections/conversation.ts`). */
  conversation?: CarriedConversation;
  pretty: boolean;
}

/** Each section's size in bytes, the core's and the manifest's. */
export type SectionSizes = Record<'core' | SectionKey | 'manifest', number>;

/* ── Section builders ────────────────────────────────────── */

/** Each terrain type's name in the statistics section. */
const TYPE_NAMES: Record<TerrainType, string> = { [TerrainType.None]: 'ground', [TerrainType.Mountain]: 'mountain', [TerrainType.Water]: 'water' };

/** Derived map statistics (never imported). Cells with no terrain count as 'ground'
 *  at elevation 0; locked structures (the plaza) are excluded like in serialize. */
function buildStats(state: GridState): StatsSection {
  const stats = getMapStats(state);
  const byType: Record<string, number> = {};
  for (const [type, name] of Object.entries(TYPE_NAMES)) byType[name] = stats.cellsByTerrain[Number(type) as TerrainType];
  const byElevation = [...stats.cellsAtElevation];

  const byCategory: Record<string, number> = {};
  let total = 0;
  let load = 0;
  for (const obj of state.objects.values()) {
    if (obj.locked) continue;
    total++;
    const item = getCatalogItem(obj.catalogId);
    const cat = item?.category ?? 'unknown';
    byCategory[cat] = (byCategory[cat] ?? 0) + 1;
    load = roundLoad(load + placedLoad(obj));
  }

  return { cells: { byType, byElevation }, objects: { total, byCategory }, load: { total: load }, cost: costSection(mapCost(state)) };
}

/** Self-describing reference for only the catalog ids actually used on the map. */
function buildCatalogInfo(state: GridState): Record<string, CatalogInfoEntry> {
  const info: Record<string, CatalogInfoEntry> = {};
  for (const obj of state.objects.values()) {
    if (obj.locked || info[obj.catalogId]) continue;
    const item = getCatalogItem(obj.catalogId);
    if (!item) continue;
    info[obj.catalogId] = {
      name: item.name.en,
      w: item.width,
      h: item.height,
      category: item.category,
      loadValue: item.loadValue,
      ...(item.shopPrice === undefined ? {} : { shopPrice: writtenShopPrice(item.shopPrice) }),
    };
  }
  return info;
}

/** Diagnostics-only manifest (always written by serializeWithSections). */
function buildManifest(state: GridState): ManifestSection {
  const { appVersion, catalogHash, exportedAt } = exportManifest();
  return { appVersion, saveVersion: CURRENT_VERSION, templateHash: templateHash(state.template), catalogHash, exportedAt };
}

/* ── Assembly ────────────────────────────────────────────── */

function hasNotes(n: MapNotes | undefined | null): n is MapNotes {
  return !!n && !!(n.title || n.description);
}

/** The notes an export carries before attribution: none unless carried, the given ones when there
 *  are some, otherwise the map's own. */
function chosenNotes(opts: ExportJsonOptions, own: MapNotes | undefined): MapNotes | null {
  if (!opts.carry.notes) return null;
  if (opts.notes !== undefined) return hasNotes(opts.notes) ? opts.notes : null;
  return own ?? null;
}

/** The history section an export carries. Taint deltas require provenance; ordinary undo entries
 *  remain valid without them. */
function historySection(opts: ExportJsonOptions): ReturnType<typeof encodeHistory> | undefined {
  if (!opts.carry.history || !opts.history) return undefined;
  const entries = opts.carry.provenance
    ? opts.history.entries
    : opts.history.entries.map((e) => ({ ...e, taint: undefined }));
  return encodeHistory(entries, opts.history.depth);
}

/** The sectioned save object: the one decision of which sections an export carries, which the
 *  serializer writes and the size estimate measures. */
function assemble(state: GridState, opts: ExportJsonOptions): SaveFile & { manifest: ManifestSection } {
  const out: SaveFile = { format: MAP_FILE_FORMAT, ...buildSaveFile(state, opts.carry.session ? opts.session?.camera : undefined) };
  // The design notes a map was opened with stay on this device: autosave keeps them, a file never carries them.
  delete out.designNotes;
  for (const section of SECTIONS) section.write(out, state, opts);
  return Object.assign(out, { manifest: buildManifest(state) });
}

const enc = new TextEncoder();

/** The sealed file `opts` make of `state`, as text. */
function fileText(state: GridState, opts: ExportJsonOptions): string {
  const obj = assemble(state, opts);
  sealFile(obj);
  return JSON.stringify(obj, null, opts.pretty ? 2 : undefined);
}

/** Whether `opts` write a conversation into the file. */
const carriesConversation = (opts: ExportJsonOptions): boolean => opts.carry.conversation && opts.conversation !== undefined;

/** The file `opts` make of `state`, or `too-large` where it passes `MAX_IMPORT_BYTES`, the one size
 *  every reader of a map file reads, whatever the file carries. */
function withinImport(state: GridState, opts: ExportJsonOptions): { text: string } | { refused: 'too-large' } {
  const text = fileText(state, opts);
  return enc.encode(text).length <= MAX_IMPORT_BYTES ? { text } : { refused: 'too-large' };
}

/** Whether the conversation `opts` carry is past the size an import unpacks one to. */
function conversationPastImport(opts: ExportJsonOptions): boolean {
  return carriesConversation(opts) && !conversationFitsFile(opts.conversation!);
}

export function serializeWithSections(state: ExportableState, opts: ExportJsonOptions): string {
  return fileText(state, opts);
}

/** The save file `opts` make of `state`, or a refusal where it would pass the size an import reads
 *  (`too-large`) or carry a conversation past the size one may have in a file
 *  (`conversation-too-long`). Every save file the app hands out is written here, so none leaves that
 *  the file import refuses unread or whose conversation it would leave out. */
export function writeSaveFile(state: ExportableState, opts: ExportJsonOptions): { text: string } | { refused: 'too-large' | 'conversation-too-long' } {
  return conversationPastImport(opts) ? { refused: 'conversation-too-long' } : withinImport(state, opts);
}

/**
 * The save file of a map whose every text was read from a map file and none written since, with those
 * texts as they were read: its custom tags, the notes that use them and its planet's name, whether a
 * text check approved them or not. Such a file hands on no text its source did not hold, and an import
 * of it checks each text again before a surface shows one. A map a surface of the app edited leaves
 * through `writeSaveFile`, never here.
 */
export function writeSaveFileAsRead(state: GridState, opts: ExportJsonOptions): { text: string } | { refused: 'too-large' } {
  return conversationPastImport(opts) ? { refused: 'too-large' } : withinImport(state, opts);
}

/* ── Size estimation ─────────────────────────────────────── */

/** How deep a measure goes into arrays and objects before it writes a value whole: deep enough that one
 *  undo step is written at a time, so no text of a whole history is ever built. */
const WHOLE_FROM_DEPTH = 3;

/** Whether JSON leaves `value` out of an object, or writes it as null in an array. */
const unwritten = (value: unknown): boolean => value === undefined || typeof value === 'function' || typeof value === 'symbol';

/** The line breaks in `text`. */
function lineBreaks(text: string): number {
  let count = 0;
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) count++;
  return count;
}

/** The bytes `value` takes written at `depth` (pretty: two spaces a level), exactly as `JSON.stringify`
 *  writes it there, an array element or a field at a time down to `WHOLE_FROM_DEPTH`. */
function jsonBytes(value: unknown, pretty: boolean, depth: number): number {
  const nested = depth < WHOLE_FROM_DEPTH && value !== null && typeof value === 'object' && typeof (value as { toJSON?: unknown }).toJSON !== 'function';
  if (!nested) {
    const text = JSON.stringify(value, null, pretty ? 2 : undefined);
    return enc.encode(text).length + (pretty ? 2 * depth * lineBreaks(text) : 0);
  }
  const parts = Array.isArray(value)
    ? value.map((item: unknown) => jsonBytes(unwritten(item) ? null : item, pretty, depth + 1))
    : Object.entries(value).filter(([, item]) => !unwritten(item))
      .map(([key, item]) => enc.encode(JSON.stringify(key)).length + (pretty ? 2 : 1) + jsonBytes(item, pretty, depth + 1));
  if (parts.length === 0) return 2;
  // Brackets and commas; pretty, a line break and an indent before each part and before the closing bracket.
  const framing = 2 + parts.length - 1 + (pretty ? parts.length * (1 + 2 * (depth + 1)) + 1 + 2 * depth : 0);
  return parts.reduce((sum, part) => sum + part, framing);
}

/** A field's bytes as the file writes it: its name, its value one level in and the separator beside
 *  it, so a core's bytes and its fields' add up to the file's; nothing for a field left out. */
export function fieldByteLength(field: string, value: unknown, pretty: boolean): number {
  if (unwritten(value)) return 0;
  // `"f":v` and a comma; pretty, `  "f": v` and `,\n`.
  return enc.encode(JSON.stringify(field)).length + jsonBytes(value, pretty, 1) + (pretty ? 6 : 2);
}

type Measured = Record<keyof SectionSizes, [field: string, value: unknown][]>;

/** The assembled export split into its core, each section's fields and the manifest; the UI sums
 *  their sizes to avoid serializing large histories on each toggle. */
function sectionValues(state: GridState, opts: ExportJsonOptions): { core: Partial<SaveFile>; fields: Measured } {
  const core: Partial<SaveFile> = assemble(state, opts);
  const fields = {} as Measured;
  for (const { key, fields: own } of SECTIONS) {
    fields[key] = own.map((field) => [field, core[field]]);
    for (const field of own) delete core[field];
  }
  fields.manifest = [['manifest', core.manifest]];
  delete core.manifest;
  fields.core = [];
  return { core, fields };
}

function measureSections({ core, fields }: ReturnType<typeof sectionValues>, pretty: boolean): SectionSizes {
  const sizes = {} as SectionSizes;
  for (const key of Object.keys(fields) as (keyof SectionSizes)[]) {
    sizes[key] = fields[key].reduce<number>((sum, [field, value]) => sum + fieldByteLength(field, value, pretty), 0);
  }
  sizes.core = jsonBytes(core, pretty, 0);
  return sizes;
}

/** The history section's bytes in both formats as `opts` choose it, at its depth, for a window that
 *  offers each depth; nothing where `opts` carry none. */
export function historySizeFormats(opts: ExportJsonOptions): { compact: number; pretty: number } {
  const history = historySection(opts);
  return { compact: fieldByteLength('history', history, false), pretty: fieldByteLength('history', history, true) };
}

/** Both display formats share one snapshot of the map, history and optional sections. */
export function sectionSizeFormats(state: ExportableState, opts: ExportJsonOptions): { compact: SectionSizes; pretty: SectionSizes } {
  const values = sectionValues(state, opts);
  return { compact: measureSections(values, false), pretty: measureSections(values, true) };
}
