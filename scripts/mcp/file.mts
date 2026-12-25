/**
 * The file mode of the local MCP program: one map held in memory and map files read and written
 * inside the directories named at launch, through the app's own import and save. It opens no
 * socket. It runs the editor's engine, so it runs from the source code and is not in the npm
 * package, which carries the live mode alone (`live.mts`).
 */
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { GAME_NAME } from '../../src/core/game/profile';
import { APP_NAME } from '../../src/i18n/terms/brand';
import type { ImportErrorCode } from '../../src/io/save/admission/import-error';
import { MAX_IMPORT_BYTES } from '../../src/io/save/admission/limits';
import type { ImportRefusal, ImportWarning } from '../../src/io/import/file';
import { DEFAULT_FILE_PLANET, FILE_PLANETS, newFileMap, openFileMap, type FileMap } from '../../src/agent/exec/file-host';
import type { HostAnswer, ToolHost } from '../../src/agent/exec/tool-host';
import type { OwnTool, SessionHandle } from './server-core.mts';

interface FileSessionOptions {
  /** The directories files are read and written in, each an existing directory. */
  dirs: readonly string[];
  /** Whether a save may replace the file the map was opened from. */
  inPlace: boolean;
}

const REFUSED: Record<ImportErrorCode, string> = {
  malformed: 'its structure or a value in it is not a map file\'s',
  'not-an-image': 'it is not a map file',
  'no-payload': 'it holds no map',
  'future-version': 'a newer version of the app wrote it',
  corrupt: 'its contents fail their check or pass a safety bound',
  'decode-failed': 'it could not be decoded',
  downscaled: 'its share picture was shrunk too small to decode; the original picture or the map file is needed',
  'incompatible-template': 'its planet is unknown, or its data was made for another planet',
  'missing-planet': 'it names a planet of a player\'s own that it does not carry and this device does not have',
};

function refusalWords(refusal: ImportRefusal): string {
  if (refusal.status === 'too-large') return `Not opened: the file is over the ${MAX_IMPORT_BYTES / (1024 * 1024)} MB a map file may be.`;
  if (refusal.status === 'unsupported') return 'Not opened: the file is not a map file. A map file is the JSON the app exports.';
  return `Not opened: the app's import refuses this file${refusal.code ? ` (${refusal.code}: ${REFUSED[refusal.code]})` : ''}.`;
}

function warningWords(warning: ImportWarning): string {
  if (warning.kind === 'dropped-section') return `The file's ${warning.section} section was not loaded.`;
  if (warning.kind === 'landmark-cleared') return `${warning.objects} object(s) and ${warning.cells} cell(s) of terrain stood where a landmark now stands and were moved or taken off.`;
  if (warning.kind === 'modified-after-export') return 'The file was changed after the app exported it.';
  return warning.kind === 'template-drift' ? 'The planet changed since the file was written.' : 'The catalogue changed since the file was written.';
}

/** Whether two paths name one file, whatever the case or the link either was written with. A path with no file at it
 *  is no file's twin. */
function sameFile(a: string, b: string): boolean {
  const one = statSync(a, { throwIfNoEntry: false }), other = statSync(b, { throwIfNoEntry: false });
  return one !== undefined && other !== undefined && one.ino === other.ino && one.dev === other.dev;
}

const said = (content: string): HostAnswer => ({ content, isError: false });
const refused = (content: string): HostAnswer => ({ content, isError: true });

/** A file tool's work with the file system's own refusals (a file gone, no permission, no room) answered as the
 *  tool's refusal in `words` with the system's code, where they would else reach the client as a protocol failure.
 *  Anything thrown that is no file-system error is a fault of the program and is left to be one. */
function withFileErrors(words: string, run: OwnTool['run']): OwnTool['run'] {
  return async (args) => {
    try {
      return await run(args);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (typeof code !== 'string' || (err as NodeJS.ErrnoException).syscall === undefined) throw err;
      return refused(`${words} (${code}).`);
    }
  };
}

/**
 * The file mode: one map in memory, begun on the default planet, and four tools of the session's own
 * that open a map file, begin a new map, save and say where the file is. A path is followed through
 * its links before it is judged, and one outside `dirs` is refused whatever it is asked for.
 */
export function createFileSession(opts: FileSessionOptions): {
  host(): ToolHost; tools: OwnTool[]; instructions: string; handle: SessionHandle;
  /** The map in hand as the map file session_save_map writes, under the name of its file, or why there is none. */
  mapFile(): { text: string; name: string } | { refusal: string };
} {
  const dirs = opts.dirs.map((dir) => {
    const real = statSync(resolve(dir), { throwIfNoEntry: false })?.isDirectory() ? realpathSync(resolve(dir)) : undefined;
    if (real === undefined) throw new Error(`not a directory: ${dir}`);
    return real;
  });
  const within = (path: string): boolean => dirs.some((dir) => path === dir || path.startsWith(dir + sep));
  const outside = `That path is outside the directories this server was started with: ${dirs.join(', ')}.`;
  const absolute = (path: string): string => (isAbsolute(path) ? resolve(path) : resolve(dirs[0]!, path));

  let map: FileMap = newFileMap(DEFAULT_FILE_PLANET)!;
  /** The map in hand by a name a stateless client carries, new with each map opened or begun. */
  const mint = (): string => `map-${randomBytes(8).toString('hex')}`;
  let named = mint();
  /** The file the map in hand was opened from, and where it was last saved. */
  let opened: string | undefined;
  let savedTo: string | undefined;
  const wrote = new Set<string>();

  /** An existing file inside the directories, by its real path. */
  function readable(path: unknown): { path: string } | { refusal: string } {
    if (typeof path !== 'string' || !path) return { refusal: 'Give path, the map file to open.' };
    let real: string;
    try { real = realpathSync(absolute(path)); } catch { return { refusal: within(absolute(path)) ? 'There is no file at that path.' : outside }; }
    if (!within(real)) return { refusal: outside };
    return statSync(real).isFile() ? { path: real } : { refusal: 'That path is not a file.' };
  }

  /** A `.json` file to write inside the directories: its folder by its real path, and never through a link. */
  function writable(path: string): { path: string } | { refusal: string } {
    const target = absolute(path);
    let folder: string;
    try { folder = realpathSync(dirname(target)); } catch { return { refusal: within(dirname(target)) ? 'The folder of that path does not exist.' : outside }; }
    const file = join(folder, basename(target));
    if (!within(folder) || !within(file)) return { refusal: outside };
    if (extname(file).toLowerCase() !== '.json') return { refusal: 'A map file is saved as .json.' };
    if (existsSync(file) && !lstatSync(file).isFile()) return { refusal: 'That path is not a plain file.' };
    return { path: file };
  }

  const beside = (file: string): string => join(dirname(file), `${basename(file, extname(file))}.edited.json`);
  /** Where a save without a path goes: where the map was last saved, else the opened file itself when started in place, else beside it. */
  const saveTarget = (): string | undefined => savedTo ?? (opened ? (opts.inPlace ? opened : beside(opened)) : undefined);
  const unsaved = 'The map in hand has edits that are not saved. Save it with session_save_map first, or pass discard: true to drop them.';
  const standing = (): string => `Planet ${map.planet.id}, ${map.planet.width} by ${map.planet.height} cells.`;

  const tools: OwnTool[] = [
    {
      name: 'session_where',
      description: 'Say which map this session holds: its planet and size, the file it was opened from, where a save goes, whether it has unsaved edits, and the directories files may be read and written in. This is about the session\'s file, not the map\'s contents.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      readOnly: true,
      run: async () => said([
        standing(),
        opened ? `Opened from ${opened}.` : 'A new map, opened from no file.',
        saveTarget() ? `A save without a path goes to ${saveTarget()}.` : 'It has no file yet: session_save_map needs a path.',
        map.changed() ? 'It has edits that are not saved.' : 'It has no unsaved edits.',
        `Files are read and written only inside: ${dirs.join(', ')}.`,
        opts.inPlace ? 'A save may replace the opened file.' : 'A save never replaces the opened file.',
      ].join('\n')),
    },
    {
      name: 'session_open_map',
      description: 'Open a map file (the JSON the app exports) as the map this session edits, in place of the map in hand. The file is checked as the app\'s import checks one and is refused if it is not a valid map. This opens a file; it does not edit a map.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'The map file, inside the directories this server was started with.' },
          discard: { type: 'boolean', description: 'Drop the unsaved edits of the map in hand.' },
        },
        required: ['path'], additionalProperties: false,
      },
      readOnly: false,
      run: withFileErrors('Not opened: the file could not be read', async (args) => {
        if (map.changed() && args.discard !== true) return refused(unsaved);
        const file = readable(args.path);
        if ('refusal' in file) return refused(file.refusal);
        if (statSync(file.path).size > MAX_IMPORT_BYTES) return refused(refusalWords({ status: 'too-large' }));
        const read = await openFileMap(readFileSync(file.path, 'utf8'), basename(file.path));
        if ('status' in read) return refused(refusalWords(read));
        map = read.map;
        named = mint();
        opened = file.path;
        savedTo = undefined;
        return said([`Opened ${file.path}. ${standing()}`, ...read.warnings.map(warningWords), `A save goes to ${saveTarget()}.`].join('\n'));
      }),
    },
    {
      name: 'session_new_map',
      description: `Begin a new, empty map on one of the game's planets as the map this session edits, in place of the map in hand. Planets: ${FILE_PLANETS.map((planet) => `${planet.id} (${planet.width}x${planet.height})`).join(', ')}.`,
      parameters: {
        type: 'object',
        properties: {
          planet: { type: 'string', enum: FILE_PLANETS.map((planet) => planet.id) },
          start: { type: 'string', enum: ['flat', 'original'], description: 'flat (default): the planet levelled, as the app begins a new map. original: with the planet\'s own terrain.' },
          discard: { type: 'boolean', description: 'Drop the unsaved edits of the map in hand.' },
        },
        required: ['planet'], additionalProperties: false,
      },
      readOnly: false,
      async run(args) {
        if (map.changed() && args.discard !== true) return refused(unsaved);
        const next = typeof args.planet === 'string' ? newFileMap(args.planet, args.start === 'original' ? 'original' : 'flat') : undefined;
        if (!next) return refused(`No such planet. Planets: ${FILE_PLANETS.map((planet) => planet.id).join(', ')}.`);
        map = next;
        named = mint();
        opened = undefined;
        savedTo = undefined;
        return said(`A new map. ${standing()} It has no file yet: session_save_map needs a path.`);
      },
    },
    {
      name: 'session_save_map',
      description: 'Write the map in hand to a map file the app\'s import opens. Without a path it goes where this session last saved it, else beside the file it was opened from. The file the map was opened from is never replaced unless the server was started to allow it. This writes a file; it does not edit the map.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'A .json file inside the directories this server was started with.' },
          overwrite: { type: 'boolean', description: 'Replace a file that is already there and that this session did not write.' },
        },
        additionalProperties: false,
      },
      readOnly: false,
      run: withFileErrors('Not saved: the file could not be written', async (args) => {
        if (args.path !== undefined && (typeof args.path !== 'string' || !args.path)) return refused('Give path as text: the .json file to save to. Leave it out to save where this map was last saved.');
        const asked = args.path ?? saveTarget();
        if (!asked) return refused(`This map has no file yet. Give path, a .json file inside: ${dirs.join(', ')}.`);
        const target = writable(asked);
        if ('refusal' in target) return refused(target.refusal);
        const present = existsSync(target.path);
        const isOpened = opened !== undefined && present && sameFile(target.path, opened);
        if (isOpened && !opts.inPlace) return refused('That is the file this map was opened from, which this server never replaces. Give another path.');
        if (present && !isOpened && !wrote.has(target.path) && args.overwrite !== true) return refused('A file is already there. Give another path, or pass overwrite: true to replace it.');
        const file = map.save();
        if ('refused' in file) return refused(`Not saved: the map file would be over the ${MAX_IMPORT_BYTES / (1024 * 1024)} MB the app's import reads.`);
        // Written whole beside the target, then moved over it, so a failed write leaves the target as it was. The draft
        // is a new file or nothing: a name already there, a link among them, is never written through.
        const draft = `${target.path}.${process.pid}.part`;
        let drafted = false;
        try {
          writeFileSync(draft, file.text, { flag: 'wx' });
          drafted = true;
          renameSync(draft, target.path);
        } catch (err) {
          // The draft is this save's unless the name was taken before it: a write that failed part way leaves none behind.
          if (drafted || (err as NodeJS.ErrnoException).code !== 'EEXIST') rmSync(draft, { force: true });
          throw err;
        }
        wrote.add(target.path);
        savedTo = target.path;
        return said(`Saved to ${target.path}.`);
      }),
    },
  ];

  const instructions = [
    `${APP_NAME} plans maps for the game ${GAME_NAME}. This server holds one map in memory and edits it with the ${APP_NAME} assistant's own tools: every edit is judged by the game's building rules, and one they refuse comes back as an error that says why.`,
    `The session starts on a new map of planet ${DEFAULT_FILE_PLANET}. The session_ tools are about the map's file: session_open_map opens a map file, session_new_map begins a map, session_save_map writes it and session_where says where it is. Nothing is written to disk until session_save_map.`,
    'The resources this server lists are what the assistant itself reads: the map in hand, the catalogue with every item id, the rules and the traits, the skills, and the script kit, which to read before the first run_script.',
    'Calls are worked one at a time, in the order sent, and each runs to its end: a cancellation of a call under way is not acted on.',
  ].join('\n');

  const handle: SessionHandle = {
    current: () => named,
    description: 'The handle of the map in hand, as the session_ tools give it.',
    says: (current) => `This map's handle is ${current}: pass it as "handle" to every tool but the session_ ones.`,
    stale: 'Not run: no map in hand has that handle. Another map was opened or begun since, or none was named. Call session_where for the handle that stands.',
    rule: 'Every tool but the session_ ones takes "handle", which names the map in hand: session_where gives it, and opening or beginning a map makes a new one. The map\'s reading is listed under it.',
  };
  const mapFile = (): { text: string; name: string } | { refusal: string } => {
    const file = map.save();
    if ('refused' in file) return { refusal: `The map file would be over the ${MAX_IMPORT_BYTES / (1024 * 1024)} MB the app's import reads.` };
    const from = savedTo ?? opened;
    return { text: file.text, name: from ? basename(from) : 'map.json' };
  };
  return { host: () => map.host, tools, instructions, handle, mapFile };
}
