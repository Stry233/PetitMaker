/**
 * The commands that move a map file or a blueprint file between the page and a caller outside it, the text crossing
 * beside the call (`live/handed-file.ts`) and never through its arguments or result. A file goes out only behind the
 * export notice its caller's context shows, and one that comes in passes the reader Import map or the blueprint
 * import reads with and lands in the library beside what is open, so nothing on screen is replaced.
 */
import { BLUEPRINT_FILE_MAX_RECORDS } from '../../io/blueprint';
import type { ImportErrorCode } from '../../io/save/admission/import-error';
import { MAX_IMPORT_BYTES } from '../../io/save/admission/limits';
import { inspectImportFile, type ImportWarning } from '../../io/import/file';
import { buildSaveFile } from '../../io/save/json-codec';
import { mapFacts } from '../../io/storage/maps/map-facts';
import { encodeRecord } from '../../io/storage/record-codec';
import { useEditorStore } from '../../state/store';
import { exportBlueprints, importBlueprints, readBlueprintFile } from '../editing/blueprint';
import { openingExportText, openingExportWords } from '../export/json-export';
import { handFileOut, takeFileIn } from '../live/handed-file';
import { liveMaps } from '../live/tab-map';
import { asksRepair } from '../opening/landmark-repair';
import { freeNewMapTitle, refreshMapsShown } from '../opening/map-library';
import { heldWords } from '../review/held-words';
import { TextReviewer } from '../review/text-review';
import { counted, folderShown, FOLDER_ID, IDS_ARG, scopeNamed } from './blueprints';
import type { GridState } from '../../core/model/types';
import type { ShareRange } from '../../state/slices/shell';
import { pictureRange } from '../export/picture/picture-range';
import { base64ToBytes, bytesToBase64 } from '../../core/base/bytes';
import { LEGAL } from '../../legal/config';
import { readBlob } from '../../io/save/admission/read-blob';
import { exportImage, openingExportOptions } from '../export/picture/image-export';
import { applyExportPreset, liveMapCheck } from '../review/edition-review';
import type { MapReview } from '../review/map-review';
import { type Command, type CommandArg, type CommandRefusal, type CommandValue, NO_MAP, refuse } from './types';

const NO_FILE = 'No file came with this call, so nothing was read.';
const NO_NOTICE = 'The export notice cannot be shown here, so no file was handed out.';
const DECLINED = 'The user did not accept the export notice, so no file was handed out.';

/** The text check of a handed-out map's title and description, made on the first export. */
let wordsCheck: TextReviewer | null = null;
const QUIET = { progress: () => {}, settled: () => {}, failed: () => {} };

const REFUSED: Readonly<Record<ImportErrorCode, string>> = {
  malformed: 'its structure or a value in it is not a map file\'s',
  'not-an-image': 'it is not a map file',
  'no-payload': 'it holds no map',
  'future-version': 'a newer version of the app wrote it',
  corrupt: 'its contents fail their check or pass a safety bound',
  'decode-failed': 'it could not be decoded',
  downscaled: 'its share picture was shrunk too small to decode',
  'incompatible-template': 'its planet is unknown, or its data was made for another planet',
  'missing-planet': 'it names a planet of a player\'s own that it does not carry and this browser does not have',
};

const NO_RANGE = 'Those labels name no range of load regions on this map, so nothing was asked of the user. A range is named by its first and last load region\'s labels as the map shows them, a row letter, then a column number, as A1 and C3.';

/** The share range, as Save and share, For a friend, names one: the whole map, or from one load region to another. */
const RANGE_ARGS: readonly CommandArg[] = [
  { name: 'from', kind: 'string', optional: true, description: 'The first load region\'s label of a range, as the map shows it (a row letter, then a column number); give it with to. Left out with to, the whole map.' },
  { name: 'to', kind: 'string', optional: true, description: 'The last load region\'s label of the range; give it with from.' },
];

/** The range `from` and `to` name on `state`, undefined for the whole map, or why they name none. */
function rangeNamed(state: GridState, from: CommandValue | undefined, to: CommandValue | undefined): ShareRange | undefined | string {
  if (from === undefined && to === undefined) return undefined;
  if (typeof from !== 'string' || typeof to !== 'string' || !from.trim() || !to.trim()) return 'A range needs both its first and its last load region\'s label, so nothing was asked of the user.';
  const range = { part: true, from: from.trim(), to: to.trim() };
  return pictureRange(state, range).kind === 'invalid' ? NO_RANGE : range;
}

function warningWords(warning: ImportWarning): string {
  if (warning.kind === 'dropped-section') return `Its ${warning.section} section was not loaded.`;
  if (warning.kind === 'landmark-cleared') return `${warning.objects} object(s) and ${warning.cells} cell(s) of terrain stood where a landmark now stands and were moved or taken off.`;
  if (warning.kind === 'modified-after-export') return 'The file was changed after the app exported it.';
  return warning.kind === 'template-drift' ? 'The planet changed since the file was written.' : 'The catalogue changed since the file was written.';
}

/** Reads `file` as Import map reads one and stores its map as a new map of the library, beside the open map. */
async function storeMap(file: Blob, name: string): Promise<string | CommandRefusal> {
  if (liveMaps().kind === 'one') return refuse('This browser keeps one map, which a new one would replace, so the file was not stored. The user can open it with Import map.');
  const inspection = await inspectImportFile(file, name);
  if (inspection.status === 'blueprints') return refuse('That file holds blueprints, not a map; files.import_blueprints takes it.');
  if (inspection.status === 'unsupported') return refuse('Not stored: the file is not a map file. A map file is the JSON the app exports or a Share Image.');
  if (inspection.status === 'too-large') return refuse(`Not stored: the file is over the ${MAX_IMPORT_BYTES / (1024 * 1024)} MB a map file may be.`);
  if (inspection.status === 'failed') return refuse(`Not stored: the app's import refuses this file${inspection.code ? ` (${inspection.code}: ${REFUSED[inspection.code]})` : ''}.`);
  const { state, report, warnings } = inspection.preview;
  if (asksRepair(report)) return refuse('Not stored: this map stands differently around a landmark of its planet, which Import map asks the user about. The user can open the file with Import map.');
  await freeNewMapTitle(state);
  const made = await liveMaps().create(encodeRecord(JSON.stringify({ ...buildSaveFile(state), autosave: 1 })), mapFacts(state));
  if (made.how !== 'stored') return refuse('The browser did not store the map.');
  void refreshMapsShown();
  return [`Stored as map ${made.id} in the browser's map library, beside the open map, which is unchanged. The user opens it from the library.`, ...warnings.map(warningWords)].join(' ');
}

export const FILE_COMMANDS: readonly Command[] = [
  {
    id: 'files.export_map', effect: 'outward', target: 'app', labelKey: 'files.export_map', handsFile: 'out',
    description: 'Hands the open map out as the map file Export in Save and share writes with the choices its window opens with: the map with its title, description, annotations, recipe and provenance, and neither its history nor the assistant\'s conversation. With from and to, the file is of the map holding only that range of load regions, as a Share Image of the range in Save and share, For a friend, carries it, without the history and the recipe. The export notice opens first, and the file is handed out only once the user has read and accepted it there and the title and description have passed the text check Export runs. A map larger than an import accepts is refused.',
    args: RANGE_ARGS,
    async invoke({ from, to }, ctx) {
      const { gridState } = useEditorStore.getState();
      if (!gridState) return refuse(NO_MAP);
      const range = rangeNamed(gridState, from, to);
      if (typeof range === 'string') return refuse(range);
      if (!ctx.exportNotice) return refuse(NO_NOTICE);
      if (!await ctx.exportNotice()) return refuse(DECLINED);
      // Read after the notice, so the file holds the map as it stood when the user accepted it.
      const current = useEditorStore.getState().gridState;
      if (!current) return refuse(NO_MAP);
      const reviewer = wordsCheck ??= new TextReviewer();
      const issue = await heldWords(openingExportWords(current), (parts) => reviewer.check(parts, QUIET));
      if (issue === 'unavailable' || issue === 'too-long') return refuse('The text check of the map\'s title and description could not run, so no file was handed out.');
      if (issue) return refuse('The map\'s title or description did not pass the text check, so no file was handed out. The user can change them in Save and share.');
      const file = openingExportText(range);
      if (!file) return refuse(NO_MAP);
      if (file === 'invalid') return refuse(NO_RANGE);
      if ('refused' in file) return refuse(`The map file would be over the ${MAX_IMPORT_BYTES / (1024 * 1024)} MB an import accepts, so none was handed out.`);
      handFileOut(file.text);
      return `${range ? `The range from ${range.from} to ${range.to} of the open map` : 'The open map'} was handed out as a map file of ${file.text.length} characters.`;
    },
  },
  {
    id: 'files.import_map', effect: 'change', target: 'app', labelKey: 'files.import_map', handsFile: 'in',
    description: 'Reads the map file that came with the call as Import map reads one and stores it in the browser\'s map library as a new map, beside the open map, which stays as it is, its title numbered where a stored map holds it; the user opens it from the library. Refused where the browser keeps one map, and for a map whose planet\'s landmarks would make Import map ask the user how to repair it.',
    args: [{ name: 'name', kind: 'string', optional: true, description: 'The file\'s name, which says how its contents are read; left out, map.json.' }],
    async invoke({ name }) {
      const text = takeFileIn();
      if (text === null) return refuse(NO_FILE);
      return storeMap(new Blob([text], { type: 'application/json' }), typeof name === 'string' && name.trim() ? name.trim() : 'map.json');
    },
  },
  {
    id: 'files.export_share_image', effect: 'outward', target: 'app', labelKey: 'files.export_share_image', handsFile: 'out',
    description: 'Hands the open map out as the Share Image Save and share, For a friend, writes with the choices its window opens with: a PNG picture of the map whose code Import map reads back as the map. With from and to, the picture is of that range of load regions, as Part of the map makes it. The map check and the text check of its words run as that export runs them, then the export notice opens, and the picture is handed out only once the user has read and accepted it there.',
    args: RANGE_ARGS,
    async invoke({ from, to }, ctx) {
      const { gridState } = useEditorStore.getState();
      if (!gridState) return refuse(NO_MAP);
      const range = rangeNamed(gridState, from, to);
      if (typeof range === 'string') return refuse(range);
      if (!ctx.exportNotice) return refuse(NO_NOTICE);
      const reviewer = wordsCheck ??= new TextReviewer();
      let picture: Blob | null = null;
      let declined = false, blocked = false;
      const notice = ctx.exportNotice;
      const outcome = await exportImage({
        options: applyExportPreset(openingExportOptions(), 'share'), withoutText: false, previewCode: null, site: LEGAL.canonicalOrigin,
        ...(range ? { range } : {}),
      }, {
        signal: new AbortController().signal,
        checkMap: async () => {
          const verdict: MapReview = liveMapCheck ? await liveMapCheck.review({ illustration: true, annotations: true }, new AbortController().signal) : { status: 'clear' };
          blocked = verdict.status === 'blocked';
          return verdict;
        },
        checkText: (parts) => reviewer.check(parts, QUIET),
        begin: async () => {}, reviewing: () => {}, progress: () => {},
        confirmNotice: async () => (await notice()) || (declined = true, false),
        deliver: async (image) => { picture = image; },
        // The picture went to the agent, which may not keep it, so the map is not marked as exported.
        volatile: true,
      });
      if (outcome.status === 'held') {
        return refuse(outcome.issue === 'unavailable' || outcome.issue === 'too-long'
          ? 'The text check of the picture\'s words could not run, so no picture was handed out.'
          : 'The map\'s title, description or footer did not pass the text check, so no picture was handed out. The user can change them in Save and share.');
      }
      if (blocked) return refuse('The map check did not pass the picture, so none was handed out.');
      if (declined) return refuse(DECLINED);
      if (outcome.status !== 'done' || picture === null) return refuse('The Share Image could not be made, so none was handed out. The user can export it from Save and share.');
      const bytes = new Uint8Array(await readBlob(picture, 'bytes'));
      if (bytes.length > MAX_IMPORT_BYTES) return refuse(`The Share Image would be over the ${MAX_IMPORT_BYTES / (1024 * 1024)} MB an import accepts, so none was handed out.`);
      handFileOut(bytesToBase64(bytes));
      return `${range ? `A Share Image of the range from ${range.from} to ${range.to} of the open map` : 'A Share Image of the open map'} was handed out, a PNG picture of ${bytes.length} bytes.`;
    },
  },
  {
    id: 'files.import_share_image', effect: 'change', target: 'app', labelKey: 'files.import_share_image', handsFile: 'in',
    description: 'Reads the PNG picture that came with the call as Import map reads a picture, the map its Share Image code carries, and stores that map in the browser\'s map library as a new map, beside the open map, which stays as it is; the user opens it from the library. Refused where the browser keeps one map, for a picture with no code Import map reads, and for a map whose planet\'s landmarks would make Import map ask the user how to repair it.',
    args: [{ name: 'name', kind: 'string', optional: true, description: 'The picture\'s file name; left out, map.png.' }],
    async invoke({ name }) {
      const text = takeFileIn();
      if (text === null) return refuse(NO_FILE);
      let bytes: Uint8Array<ArrayBuffer>;
      try { bytes = base64ToBytes(text.trim()); } catch { return refuse('Not stored: the picture did not come as base64.'); }
      const given = typeof name === 'string' && name.trim() ? name.trim() : 'map.png';
      return storeMap(new Blob([bytes], { type: 'image/png' }), given);
    },
  },
  {
    id: 'files.export_blueprints', effect: 'outward', target: 'app', labelKey: 'blueprint.export', handsFile: 'out',
    description: 'Hands blueprints out as the blueprint file Export writes: the ones ids names, or every blueprint of a folder. Give exactly one of ids and folder. The export notice opens first, and the file is handed out only once the user has read and accepted it there.',
    args: [
      { ...IDS_ARG, optional: true },
      { name: 'folder', kind: 'string', optional: true, shown: folderShown, description: `${FOLDER_ID} Hands out every blueprint in it.` },
      { name: 'authors', kind: 'boolean', optional: true, description: 'Whether the file names each blueprint\'s author; left out, it does.' },
      { name: 'folders', kind: 'boolean', optional: true, description: 'Whether the file names each blueprint\'s folder; left out, it does.' },
      { name: 'pictures', kind: 'boolean', optional: true, description: 'Whether the file carries the library\'s pictures; left out, it does not.' },
    ],
    async invoke({ ids, folder, authors, folders, pictures }, ctx) {
      const which = scopeNamed(ids, folder);
      if ('refusal' in which) return which.refusal;
      if (!ctx.exportNotice) return refuse(NO_NOTICE);
      const outcome = await exportBlueprints(which.scope, { confirmNotice: ctx.exportNotice, deliver: handFileOut }, {
        authors: authors !== false, folders: folders !== false, pictures: pictures === true, pretty: false,
      });
      if (outcome === 'no-files' || outcome === 'none') return refuse('That folder holds no blueprint.');
      if (outcome === 'declined') return refuse(DECLINED);
      if ('refused' in outcome) {
        return refuse(outcome.refused === 'too-many'
          ? `One file holds at most ${BLUEPRINT_FILE_MAX_RECORDS} blueprints, so none was handed out.`
          : 'The file would be larger than an import accepts, so none was handed out.');
      }
      return `${counted(outcome.exported)} handed out as one blueprint file.`;
    },
  },
  {
    id: 'files.import_blueprints', effect: 'change', target: 'app', labelKey: 'blueprint.import', handsFile: 'in',
    description: 'Reads the blueprint file that came with the call as the blueprint import reads one and adds its blueprints to the library, each into the folder the file names for it; a blueprint the library already holds is passed over.',
    args: [],
    async invoke() {
      const text = takeFileIn();
      if (text === null) return refuse(NO_FILE);
      const read = readBlueprintFile(text);
      if ('refusal' in read) return refuse('Not added: the blueprint import refuses this file.');
      if (!await importBlueprints([read])) return refuse('The browser did not store the blueprints.');
      return `The file's ${counted(read.file.records.length)} went to the library; any it already held were passed over.`;
    },
  },
];
