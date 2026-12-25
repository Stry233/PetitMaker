/**
 * The live mode's file tools: a map file, a Share Image or a blueprint file moved between the connected tab and the
 * agent, as text in the call (a picture as base64) or as a file inside the directories named at launch. Each runs one of the page's file commands
 * (`src/editor/commands/files.ts`) through the assistant's app action, so it is a step of the agent's job, asked of the
 * user as that command's effect asks, and the file crosses beside the call. A path is followed through its links before
 * it is judged, and one outside the directories is refused.
 */
import { existsSync, lstatSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { MAX_IMPORT_BYTES } from '../../src/io/save/admission/limits';
import type { HostAnswer } from '../../src/agent/exec/tool-host';
import type { OwnTool } from './server-core.mts';

/** Runs `run_app_action` with `input` in the tab, a file crossing beside it as `file` says: what the tab answered and
 *  the file it handed out, where it handed one. */
export type FileCall = (input: Record<string, unknown>, file: { text: string } | 'out') => Promise<{ answer: HostAnswer; file?: string }>;

const said = (content: string): HostAnswer => ({ content, isError: false });
const refused = (content: string): HostAnswer => ({ content, isError: true });

const PATH_OUT = { type: 'string', description: 'Where to write the file, a new .json file inside a directory this server was started with (--dir); relative to the first. Left out, the file is the answer\'s text.' };
const PATH_IN = { type: 'string', description: 'The file to read, inside a directory this server was started with (--dir); relative to the first. Give exactly one of path and text.' };
const PICTURE_OUT = { type: 'string', description: 'Where to write the picture, a new .png file inside a directory this server was started with (--dir); relative to the first. Left out, the picture comes in the answer.' };
const PICTURE_IN = { type: 'string', description: 'The PNG picture to read, inside a directory this server was started with (--dir); relative to the first. Give exactly one of path and image.' };

const RANGE = {
  type: 'object', additionalProperties: false, required: ['from', 'to'],
  description: 'Part of the map, as Save and share, For a friend, Part of the map names it: its first and last load region by the labels the map shows (a row letter, then a column number, as A1 and C3). Left out, the whole map.',
  properties: { from: { type: 'string', description: 'The first load region\'s label.' }, to: { type: 'string', description: 'The last load region\'s label.' } },
};

/** The range a call names, as the page command's arguments: none for the whole map. */
function ranged(args: Record<string, unknown>): { pass: { from?: string; to?: string } } | { refusal: string } {
  const { range } = args;
  if (range === undefined) return { pass: {} };
  const { from, to } = (typeof range === 'object' && range !== null ? range : {}) as Record<string, unknown>;
  if (typeof from !== 'string' || typeof to !== 'string') return { refusal: 'A range names both its first and its last load region, as from and to.' };
  return { pass: { from, to } };
}

/** The real paths of `dirs`, each an existing directory; throws for one that is none. */
export function liveDirs(dirs: readonly string[]): string[] {
  return dirs.map((dir) => {
    const real = statSync(resolve(dir), { throwIfNoEntry: false })?.isDirectory() ? realpathSync(resolve(dir)) : undefined;
    if (real === undefined) throw new Error(`not a directory: ${dir}`);
    return real;
  });
}

export function liveFileTools(dirs: readonly string[], call: FileCall): OwnTool[] {
  const within = (path: string): boolean => dirs.some((dir) => path === dir || path.startsWith(dir + sep));
  const outside = dirs.length > 0
    ? `That path is outside the directories this server was started with: ${dirs.join(', ')}.`
    : 'This server was started with no --dir, so it reads and writes no file: leave path out and pass the file as text.';
  const absolute = (path: string): string => (isAbsolute(path) || dirs.length === 0 ? resolve(path) : resolve(dirs[0]!, path));

  /** The text of the file `path` names inside the directories, base64 for `binary`, or why it is not read. */
  function readIn(path: string, binary = false): { text: string } | { refusal: string } {
    let real: string;
    try { real = realpathSync(absolute(path)); } catch { return { refusal: within(absolute(path)) ? 'There is no file at that path.' : outside }; }
    if (!within(real)) return { refusal: outside };
    const stat = statSync(real);
    if (!stat.isFile()) return { refusal: 'That path is not a file.' };
    if (stat.size > MAX_IMPORT_BYTES) return { refusal: `That file is over the ${MAX_IMPORT_BYTES / (1024 * 1024)} MB an import reads.` };
    return { text: binary ? readFileSync(real).toString('base64') : readFileSync(real, 'utf8') };
  }

  /** A new file of `ext` to write inside the directories: its folder by its real path, never through a link, never over a file. */
  function writable(path: string, ext: '.json' | '.png'): { path: string } | { refusal: string } {
    const target = absolute(path);
    let folder: string;
    try { folder = realpathSync(dirname(target)); } catch { return { refusal: within(dirname(target)) ? 'The folder of that path does not exist.' : outside }; }
    const file = join(folder, basename(target));
    if (!within(folder) || !within(file)) return { refusal: outside };
    if (extname(file).toLowerCase() !== ext) return { refusal: `The file is written as ${ext}.` };
    if (existsSync(file) || lstatSync(file, { throwIfNoEntry: false })) return { refusal: 'A file already stands at that path; choose a new name.' };
    return { path: file };
  }

  /** The text a call passes in, from `text` or the file `path` names: exactly one. */
  function given(args: Record<string, unknown>): { text: string } | { refusal: string } {
    const { path, text } = args;
    if ((typeof path === 'string' && path !== '') === (typeof text === 'string')) return { refusal: 'Give exactly one of path and text.' };
    if (typeof text === 'string') return { text };
    return dirs.length === 0 ? { refusal: outside } : readIn(path as string);
  }

  /** The base64 of a picture a call passes in, from `image` or the file `path` names: exactly one. */
  function givenPicture(args: Record<string, unknown>): { text: string } | { refusal: string } {
    const { path, image } = args;
    if ((typeof path === 'string' && path !== '') === (typeof image === 'string')) return { refusal: 'Give exactly one of path and image.' };
    if (typeof image === 'string') {
      const data = image.replace(/^data:image\/png;base64,/, '').replace(/\s+/g, '');
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return { refusal: 'The image is not base64.' };
      if (data.length * 0.75 > MAX_IMPORT_BYTES) return { refusal: `That picture is over the ${MAX_IMPORT_BYTES / (1024 * 1024)} MB an import reads.` };
      return { text: data };
    }
    return dirs.length === 0 ? { refusal: outside } : readIn(path as string, true);
  }

  /** Runs an export in the tab and puts the file it handed out where `path` says, or in the answer; a `picture` comes
   *  from the tab as base64 and is written as its bytes, or answered as an image. */
  async function exported(args: Record<string, unknown>, input: Record<string, unknown>, picture = false): Promise<HostAnswer> {
    const path = typeof args.path === 'string' && args.path !== '' ? args.path : undefined;
    const target = path === undefined ? undefined : dirs.length === 0 ? { refusal: outside } : writable(path, picture ? '.png' : '.json');
    if (target && 'refusal' in target) return refused(`Nothing was asked of the user. ${target.refusal}`);
    const { answer, file } = await call(input, 'out');
    if (answer.isError || file === undefined) return answer.isError ? answer : refused(`${answer.content} No file came back with the answer.`);
    if (!target) return picture ? { ...said(answer.content), image: `data:image/png;base64,${file}` } : said(file);
    try {
      writeFileSync(target.path, picture ? Buffer.from(file, 'base64') : file, { flag: 'wx' });
    } catch (err) {
      return refused(`${answer.content} It could not be written to ${target.path} (${(err as NodeJS.ErrnoException).code ?? 'failed'}); export again to another path.`);
    }
    return said(`${answer.content} It was written to ${target.path}.`);
  }

  return [
    {
      name: 'export_map',
      description: 'Get the map open in the tab as the same map file the user\'s own Export in Save and share writes (JSON, with its title, description and annotations, without its history or the assistant\'s conversation). With range, the file is of the map holding only that range of load regions, as Save and share, For a friend, Part of the map makes it, without the history and the generator settings. The user is shown the export notice in the tab and the file comes back only once they accept it and its title and description pass the app\'s text check. With path, it is written there; without, it is the answer\'s text. It changes nothing on the map.',
      parameters: { type: 'object', properties: { range: RANGE, path: PATH_OUT }, additionalProperties: false },
      readOnly: false,
      run: (args) => {
        const range = ranged(args);
        return 'refusal' in range ? Promise.resolve(refused(`Nothing was asked of the user. ${range.refusal}`)) : exported(args, { id: 'files.export_map', ...range.pass });
      },
    },
    {
      name: 'import_map',
      description: 'Store a map file in the browser\'s map library as a new map, beside the open map, which stays as it is; the user opens it from the library. The file is read as the app\'s Import map reads one, and refused as it would refuse it. The user may be asked to approve it in the tab. Refused where the browser keeps only one map.',
      parameters: {
        type: 'object', additionalProperties: false,
        properties: { path: PATH_IN, text: { type: 'string', description: 'The map file\'s text. Give exactly one of path and text.' } },
      },
      readOnly: false,
      run: async (args) => {
        const file = given(args);
        if ('refusal' in file) return refused(`Nothing was stored. ${file.refusal}`);
        const name = typeof args.path === 'string' && args.path !== '' ? basename(args.path) : 'map.json';
        return (await call({ id: 'files.import_map', name }, file)).answer;
      },
    },
    {
      name: 'export_share_image',
      description: 'Get the map open in the tab as the Share Image Save and share, For a friend, writes (PNG): a picture of the map with the code the app\'s Import map reads back as the same map. With range, it is a picture of that range of load regions, as Part of the map makes it. The app runs its map check and text check as that export does, then the user is shown the export notice in the tab, and the picture comes back only once they accept it. With path, it is written there; without, it is the answer\'s image. It changes nothing on the map.',
      parameters: { type: 'object', properties: { range: RANGE, path: PICTURE_OUT }, additionalProperties: false },
      readOnly: false,
      run: (args) => {
        const range = ranged(args);
        return 'refusal' in range ? Promise.resolve(refused(`Nothing was asked of the user. ${range.refusal}`)) : exported(args, { id: 'files.export_share_image', ...range.pass }, true);
      },
    },
    {
      name: 'import_share_image',
      description: 'Store the map a Share Image carries in the browser\'s map library as a new map, beside the open map, which stays as it is; the user opens it from the library. The picture is read as the app\'s Import map reads one, and refused as it would refuse it. The user may be asked to approve it in the tab. Refused where the browser keeps only one map.',
      parameters: {
        type: 'object', additionalProperties: false,
        properties: { path: PICTURE_IN, image: { type: 'string', description: 'The PNG picture\'s bytes in base64. Give exactly one of path and image.' } },
      },
      readOnly: false,
      run: async (args) => {
        const picture = givenPicture(args);
        if ('refusal' in picture) return refused(`Nothing was stored. ${picture.refusal}`);
        const name = typeof args.path === 'string' && args.path !== '' ? basename(args.path) : 'map.png';
        return (await call({ id: 'files.import_share_image', name }, picture)).answer;
      },
    },
    {
      name: 'export_blueprints',
      description: 'Get blueprints of the library as the blueprint file the app\'s Export writes (JSON): the ones ids names, or every blueprint of a folder, as run_app_action\'s blueprints.list gives them. Give exactly one of ids and folder. The user is shown the export notice in the tab and the file comes back only once they accept it. With path, it is written there; without, it is the answer\'s text.',
      parameters: {
        type: 'object', additionalProperties: false,
        properties: {
          ids: { type: 'string', description: 'One blueprint id, or several separated by commas.' },
          folder: { type: 'string', description: 'A folder id; the file holds every blueprint in it.' },
          authors: { type: 'boolean', description: 'Whether the file names each blueprint\'s author; left out, it does.' },
          folders: { type: 'boolean', description: 'Whether the file names each blueprint\'s folder; left out, it does.' },
          pictures: { type: 'boolean', description: 'Whether the file carries the library\'s pictures of them; left out, it does not.' },
          path: PATH_OUT,
        },
      },
      readOnly: false,
      run: (args) => {
        const pass = Object.fromEntries(['ids', 'folder', 'authors', 'folders', 'pictures'].filter((key) => args[key] !== undefined).map((key) => [key, args[key]]));
        return exported(args, { id: 'files.export_blueprints', ...pass });
      },
    },
    {
      name: 'import_blueprints',
      description: 'Add the blueprints of a blueprint file to the library, each into the folder the file names for it, as the app\'s blueprint import reads and refuses one; a blueprint the library already holds is passed over. The user may be asked to approve it in the tab.',
      parameters: {
        type: 'object', additionalProperties: false,
        properties: { path: PATH_IN, text: { type: 'string', description: 'The blueprint file\'s text. Give exactly one of path and text.' } },
      },
      readOnly: false,
      run: async (args) => {
        const file = given(args);
        if ('refusal' in file) return refused(`Nothing was added. ${file.refusal}`);
        return (await call({ id: 'files.import_blueprints' }, file)).answer;
      },
    },
  ];
}
