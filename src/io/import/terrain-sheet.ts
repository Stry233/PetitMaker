/** Reads a terrain sheet (`save/terrain-sheet.ts`) back into a map: a fresh map of the planet the
 *  Info sheet names, each readable square of the grid laid on it as land or water at its layer, and
 *  the sheet's title and description as the map's notes. It reads only values, so a workbook a
 *  spreadsheet app saved again (shared strings, numbers typed over text) reads the same. */
import { unzipSync, strFromU8 } from 'fflate';
import { ELEVATION_MAX } from '../../core/game/profile';
import { isBuildableZone } from '../../core/game/zones';
import { createGridState } from '../../core/model/planet/template';
import { NOTE_LIMITS } from '../../core/model/notes';
import { TerrainType, type GridState, type MapNotes } from '../../core/model/types';
import { resolveTemplate, UnknownTemplateError } from '../../config/maps/resolve';
import { ImportError } from '../save/admission/import-error';
import { buildSaveFile } from '../save/json-codec';
import { parseSave } from '../save/parse';
import { INFO, readSquare, TERRAIN_SHEET_FORMAT, TERRAIN_SHEET_VERSION, type TerrainSquare } from '../save/terrain-sheet';
import { loadParsedSave, type LoadedSave } from '../save/open-save';
import { standFrame } from '../../tools/repair';

/** What a workbook's parts may hold unzipped, past which it is refused unread. */
const MAX_UNZIPPED_BYTES = 64 * 1024 * 1024;

/** The grid a terrain sheet holds, where it lies on its planet, and its words. */
interface TerrainSheet {
  planet: string;
  x: number;
  y: number;
  columns: number;
  rows: number;
  /** Row by row; null is a blank square, undefined one that reads as neither land nor water. */
  squares: (TerrainSquare | null | undefined)[];
  notes: MapNotes;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, name: string) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? '';
    const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

/** The text of every `<t>` in `xml`, joined: a shared string or an inline string, rich text runs included. */
function textRuns(xml: string): string {
  return [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1]!)).join('');
}

const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

/** A cell reference's zero-based column and row; null for anything else. */
function cellAt(ref: string): [number, number] | null {
  const m = /^([A-Z]{1,3})(\d{1,7})$/.exec(ref);
  if (!m) return null;
  let column = 0;
  for (const ch of m[1]!) column = column * 26 + ch.charCodeAt(0) - 64;
  return [column - 1, Number(m[2]) - 1];
}

/** A worksheet's cells by reference, each as the text its value reads as. */
function sheetCells(xml: string, shared: readonly string[]): Map<string, string> {
  const cells = new Map<string, string>();
  for (const m of xml.matchAll(/<c(\s[^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const [, tag = '', body = ''] = m;
    const ref = attr(tag, 'r');
    if (!ref) continue;
    const type = attr(tag, 't');
    const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
    const text = type === 'inlineStr' ? textRuns(body)
      : type === 's' ? shared[Number(v)] ?? ''
      : v === undefined ? '' : decodeXml(v);
    cells.set(ref, text.trim());
  }
  return cells;
}

const fail = (why: string): never => { throw new ImportError('malformed', `Invalid terrain sheet: ${why}.`); };

/** The parts of a workbook a terrain sheet is read from, unzipped; a bomb is refused unread. */
function workbookParts(bytes: Uint8Array): Record<string, string> {
  let total = 0;
  const parts = unzipSync(bytes, {
    filter: (file) => {
      if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(file.name)) return false;
      total += file.originalSize;
      if (total > MAX_UNZIPPED_BYTES) fail('too large unzipped');
      return true;
    },
  });
  return Object.fromEntries(Object.entries(parts).map(([name, data]) => [name, strFromU8(data)]));
}

/** Reads the terrain sheet `bytes` holds. Throws `ImportError`: `malformed` for a workbook that is no
 *  terrain sheet, `future-version` for one a newer build wrote. */
export function readTerrainSheet(bytes: Uint8Array): TerrainSheet {
  let parts: Record<string, string>;
  try {
    parts = workbookParts(bytes);
  } catch (e) {
    if (e instanceof ImportError) throw e;
    return fail('not a workbook');
  }
  const workbook = parts['xl/workbook.xml'] ?? fail('no workbook part');
  const rels = parts['xl/_rels/workbook.xml.rels'] ?? '';
  const targets = new Map([...rels.matchAll(/<Relationship\s[^>]*>/g)].map((m) => [attr(m[0], 'Id') ?? '', attr(m[0], 'Target') ?? '']));
  const shared = [...(parts['xl/sharedStrings.xml'] ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textRuns(m[1]!));
  const sheets = [...workbook.matchAll(/<sheet\s[^>]*>/g)].map((m) => {
    const target = targets.get(attr(m[0], 'r:id') ?? '') ?? '';
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    return { name: decodeXml(attr(m[0], 'name') ?? ''), cells: sheetCells(parts[path] ?? '', shared) };
  });

  const infoSheet = sheets.find(({ cells }) => [...cells].some(([ref, text]) =>
    text === INFO.format && cells.get(ref.replace(/^A/, 'B')) === TERRAIN_SHEET_FORMAT));
  if (!infoSheet) return fail('no Info sheet');
  const info = new Map<string, string>();
  for (const [ref, key] of infoSheet.cells) if (ref.startsWith('A')) info.set(key, infoSheet.cells.get(`B${ref.slice(1)}`) ?? '');
  const whole = (key: string, least: number, most: number): number => {
    const n = Number(info.get(key));
    return Number.isInteger(n) && n >= least && n <= most ? n : fail(`${key} is not a whole number`);
  };
  const version = whole(INFO.version, 1, Number.MAX_SAFE_INTEGER);
  if (version > TERRAIN_SHEET_VERSION) throw new ImportError('future-version', `Terrain sheet version ${version} is newer than this build reads.`);
  const planet = info.get(INFO.planet) || fail('no planet');
  const x = whole(INFO.x, -4096, 4096), y = whole(INFO.y, -4096, 4096);
  const columns = whole(INFO.columns, 1, 4096), rows = whole(INFO.rows, 1, 4096);
  const grid = sheets.find((s) => s.name === info.get(INFO.sheet)) ?? sheets.find((s) => s !== infoSheet) ?? fail('no grid sheet');
  const [left, top] = cellAt(info.get(INFO.grid) ?? '') ?? fail('no grid reference');
  const squares: TerrainSheet['squares'] = [];
  for (let dy = 0; dy < rows; dy++) for (let dx = 0; dx < columns; dx++) {
    squares.push(readSquare(grid.cells.get(refOf(left + dx, top + dy)) ?? ''));
  }
  const title = info.get(INFO.title)?.slice(0, NOTE_LIMITS.title);
  const description = info.get(INFO.description)?.slice(0, NOTE_LIMITS.description);
  return { planet, x, y, columns, rows, squares, notes: { ...(title ? { title } : {}), ...(description ? { description } : {}) } };
}

function refOf(column: number, row: number): string {
  let name = '';
  for (let i = column; i >= 0; i = Math.floor(i / 26) - 1) name = String.fromCharCode(65 + (i % 26)) + name;
  return `${name}${row + 1}`;
}

/** A fresh map of the sheet's planet with its grid laid on and, for a range, the least base outside it,
 *  loaded as a save is (landmarks cleared, objects admitted). A square off the buildable ground, blank or unreadable leaves its cell as the
 *  planet opens it. Throws `ImportError` `incompatible-template` for a planet this build does not have. */
export function terrainSheetMap(sheet: TerrainSheet): LoadedSave {
  let template;
  try {
    template = resolveTemplate(sheet.planet);
  } catch (e) {
    if (e instanceof UnknownTemplateError) throw new ImportError('incompatible-template', e.message);
    throw e;
  }
  const state: GridState = createGridState(template);
  sheet.squares.forEach((square, i) => {
    const cell = state.cells[sheet.y + Math.floor(i / sheet.columns)]?.[sheet.x + (i % sheet.columns)];
    if (!square || !cell || !isBuildableZone(cell.zone) || square.layer < 1 || square.layer > ELEVATION_MAX + 1) return;
    const elevation = square.layer - 1;
    if (square.water) cell.terrain = { type: TerrainType.Water, elevation };
    else if (elevation > 0) cell.terrain = { type: TerrainType.Mountain, elevation };
    else cell.terrain = null;
  });
  // A range's grid stands on the least base outside it, as a shared picture of a range opens.
  standFrame(state, { x: sheet.x, y: sheet.y, width: sheet.columns, height: sheet.rows });
  if (sheet.notes.title || sheet.notes.description) state.notes = sheet.notes;
  return loadParsedSave(parseSave(JSON.parse(JSON.stringify(buildSaveFile(state)))));
}
