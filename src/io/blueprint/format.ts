/** The blueprint file's wire contract: one JSON shape for a library record and an exported file. */
import { clampText } from '../../core/base/text';
import type { BlueprintBody } from '../../tools/blueprint';
import type { CellFrame } from '../../view/map2d/capture/thumbnail';
import type { SeenView } from '../../view/map3d/camera/camera-pose';
import type { CameraAngle } from '../../state/view-camera';

export const BLUEPRINT_FILE_FORMAT = 'petitmaker.blueprint';
/** Append-only. Version 1 files each name one folder for every record they hold, or none; from
 *  version 2 each record's own `folder` names where it lands, and one naming none lands in its
 *  author's folder. Nothing else is read by this number: the reader takes every other field by the
 *  shape the file wrote it in (`codec.ts`), so writing a field in another shape raises no version. */
export const BLUEPRINT_FILE_VERSION = 2;

/** The longest blueprint, folder or author name a record keeps, in UTF-16 units. */
export const BLUEPRINT_NAME_MAX = 40;
/** The longest folder name a file's reader takes, in UTF-16 units. A file names an author's folder as
 *  it shows, the author's name of up to `BLUEPRINT_NAME_MAX` inside the interface language's words, so
 *  the reader takes that whole; a name that reads as no such folder is cut to `BLUEPRINT_NAME_MAX`
 *  where it is filed. */
export const BLUEPRINT_FOLDER_LABEL_MAX = BLUEPRINT_NAME_MAX * 3;
/** Records one file may hold. */
export const BLUEPRINT_FILE_MAX_RECORDS = 500;
/** Longest thumbnail data URL kept, in characters. */
export const BLUEPRINT_THUMB_MAX_CHARS = 200_000;

/** The app's own folders, each with a role: a folder of the app's examples, the first for a null
 *  `set` and a further one by its set's id, under the name the player gave it once renamed; the
 *  player's own; and the folder of an author's imported blueprints, an anonymous author's for null. */
export type BuiltInFolder =
  | { readonly role: 'examples'; readonly set: string | null; readonly name: string | null }
  | { readonly role: 'mine' }
  | { readonly role: 'author'; readonly author: string | null };

// Every stored id of a built-in folder starts with a space, and every typed or file-borne name is
// trimmed, so no name can equal one and no file can carry one.
export const EXAMPLES_FOLDER = ' examples';
export const MY_FOLDER = ' mine';
const ANONYMOUS_FOLDER = ' anonymous';
const RENAMED_EXAMPLES = ' examples:';
const EXAMPLE_SET = ' examples/';
const AUTHOR_FOLDER = ' author:';
/** A set's id as a stored folder id carries it: no colon, which starts the player's name for the folder. */
const SET_ID = /^[a-z0-9-]+$/;

/** A name as a record keeps it: trimmed and at most `BLUEPRINT_NAME_MAX` long, or null when nothing is left. */
const keptName = (name: string): string | null => clampText(name, BLUEPRINT_NAME_MAX);

/** The stored id of `folder`. */
export function builtInFolderId(folder: BuiltInFolder): string {
  if (folder.role === 'mine') return MY_FOLDER;
  if (folder.role === 'examples') {
    const name = folder.name === null ? null : keptName(folder.name);
    if (folder.set === null) return name === null ? EXAMPLES_FOLDER : RENAMED_EXAMPLES + name;
    return name === null ? EXAMPLE_SET + folder.set : `${EXAMPLE_SET}${folder.set}:${name}`;
  }
  const author = folder.author === null ? null : keptName(folder.author);
  return author === null ? ANONYMOUS_FOLDER : AUTHOR_FOLDER + author;
}

/** The built-in folder stored as `id`, or null for a folder named as typed. */
export function builtInFolderOf(id: string): BuiltInFolder | null {
  if (id === EXAMPLES_FOLDER) return { role: 'examples', set: null, name: null };
  if (id === MY_FOLDER) return { role: 'mine' };
  if (id === ANONYMOUS_FOLDER) return { role: 'author', author: null };
  const named = (prefix: string): string | null => {
    if (!id.startsWith(prefix)) return null;
    const name = id.slice(prefix.length);
    return keptName(name) === name ? name : null;
  };
  const examples = named(RENAMED_EXAMPLES);
  if (examples !== null) return { role: 'examples', set: null, name: examples };
  if (id.startsWith(EXAMPLE_SET)) {
    const rest = id.slice(EXAMPLE_SET.length);
    const colon = rest.indexOf(':');
    const set = colon < 0 ? rest : rest.slice(0, colon);
    if (!SET_ID.test(set)) return null;
    if (colon < 0) return { role: 'examples', set, name: null };
    const name = rest.slice(colon + 1);
    return keptName(name) === name ? { role: 'examples', set, name } : null;
  }
  const author = named(AUTHOR_FOLDER);
  return author !== null ? { role: 'author', author } : null;
}

/** The text of folder `folder` that came from outside and the review reads: an author folder's
 *  author, a typed folder's name, nothing for the app's own names. */
export function folderReviewText(folder: string | null): string {
  if (folder === null) return '';
  const builtIn = builtInFolderOf(folder);
  if (builtIn === null) return folder;
  return builtIn.role === 'author' ? builtIn.author ?? '' : '';
}

/** The texts of a record that arrive from outside: its name, its author with the original author it
 *  adapts, and its folder. */
export type BlueprintTextPart = 'name' | 'author' | 'folder';

/** How the pictures look at the body, as framed on the live map: `at` is the body's frame top-left
 *  there, where it is laid on the empty map so the crop and camera keep their aim. */
export interface ThumbView {
  at: { x: number; y: number };
  /** The flat picture's crop in map cells, at `THUMB_ASPECT`, turned by `turn` radians about its
   *  centre as a turned 2D view showed it; the body's own frame where absent. */
  flat?: CellFrame & { turn?: number };
  /** The lifted picture's camera: the part of the live 3D view the person framed it in, or an angle
   *  in the scene's terms; the default aim at the body where absent. */
  lifted?: CameraAngle | SeenView;
}

/** The framing a blueprint was saved with, on the template named by its id, which pictures drawn on
 *  another template leave for the default framing. */
export interface BlueprintFraming extends ThumbView { readonly template: string }

export interface BlueprintRecord {
  readonly id: string;
  readonly name: string;
  readonly folder: string | null;
  /** The saver's name; null reads as anonymous. */
  readonly author: string | null;
  /** The original author when this blueprint adapts someone else's, else null; never a chain. */
  readonly origin: string | null;
  readonly savedAt: number;
  readonly appVersion: string;
  readonly body: BlueprintBody;
  /** Data URLs of the flat (2D) and lifted (3D) views; empty strings until rendered. Kept in the
   *  library only: a file carries `framing` instead. */
  readonly thumbs: { readonly flat: string; readonly lifted: string };
  /** How the save step framed the two pictures; absent for a blueprint saved before framings were
   *  kept, an example, or one whose file carried none, whose pictures frame the body by themselves. */
  readonly framing?: BlueprintFraming;
  /** The texts still waiting for the background text review; absent once none is. Kept in the
   *  library only: a file neither carries nor can claim it. */
  readonly unreviewed?: readonly BlueprintTextPart[];
  /** Set while the name is the app's own, which shows in the interface language; a rename drops it.
   *  Kept in the library only: a file neither carries nor can claim it. */
  readonly appName?: true;
}

/** The text the review reads for `part` of `r`: an author's text includes the original author. */
export function blueprintPartText(r: Pick<BlueprintRecord, 'name' | 'author' | 'origin' | 'folder'>, part: BlueprintTextPart): string {
  if (part === 'name') return r.name;
  if (part === 'folder') return folderReviewText(r.folder);
  return [r.author, r.origin].filter((t): t is string => t !== null).join('\n');
}

export type BlueprintFileError = 'not-blueprint' | 'too-new' | 'malformed';
