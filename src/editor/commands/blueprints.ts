/**
 * The commands over the blueprint library: its folders, names and order, and the Blueprint bar's
 * frame and save. Each calls the verb its control calls, so a notice the control raises is raised
 * here too; what deletes a blueprint or a folder is a `destroy` command. A file goes out only behind the export
 * notice its caller's context shows (`CommandContext.exportNotice`).
 */
import { BLUEPRINT_FILE_MAX_RECORDS, BLUEPRINT_NAME_MAX } from '../../io/blueprint';
import { regionOf } from '../../state/editing/region';
import { blueprintSavable } from '../../state/onboarding/tour-gates';
import { useEditorStore } from '../../state/store';
import {
  addBlueprintFolder, arrangeBlueprints, blueprintFolderName, blueprintFolders, blueprintNameTaken, blueprintFolderVerbs, blueprintsGoingOut,
  deleteBlueprintFolder, deleteBlueprints, exportBlueprints,
  fileBlueprints, renameBlueprint, renameBlueprintFolder, setAsideBlueprints, shownBlueprints, SHARES_BLUEPRINTS,
} from '../editing/blueprint';
import {
  BLUEPRINT_MAX_SIDE, armBlueprint, authorAllowed, beginBlueprintFrame, confirmBlueprintFrame,
  foldBlueprintLibraryForFrame, frameRefusal, knownAuthor, saveFramedFields, takeBlueprintFromLibrary, type CaptureRefusal,
} from '../editing/blueprint';
import { givenNameIssue } from '../review/text-review';
import { type Command, type CommandArg, type CommandRefusal, type CommandResult, type CommandValue, refuse, NAME_ISSUES } from './types';
import { LIST_CAP, NOT_SAVED, quoted, trimmed, withName } from './library';

const store = () => useEditorStore.getState();

/** The blueprints `ids` names, comma-separated, each once in the order given, or the first id the library does not show. */
function blueprintsNamed(ids: CommandValue | undefined): { ids: string[] } | { unknown: string } {
  const named = [...new Set(String(ids ?? '').split(',').map((id) => id.trim()).filter(Boolean))];
  const shown = new Set(shownBlueprints().map((r) => r.id));
  const unknown = named.find((id) => !shown.has(id));
  return unknown === undefined ? { ids: named } : { unknown };
}

/** The folder `value` names: by its id as blueprints.list gives it, else, since a built-in folder's id
 *  opens with a space a caller may drop, by its id trimmed or the name it shows; undefined for none. */
function folderNamed(value: CommandValue): string | undefined {
  const asked = String(value);
  const folders = blueprintFolders();
  return folders.find((f) => f === asked) ?? folders.find((f) => f.trim() === asked.trim()) ?? folders.find((f) => blueprintFolderName(f) === asked.trim());
}

const noBlueprint = (id: string): CommandRefusal => refuse(id ? `No blueprint has the id ${id}; blueprints.list gives the ids.` : 'ids must name at least one blueprint.');
const noFolder = (id: string): CommandRefusal => refuse(`No folder has the id ${id}; blueprints.list gives the ids.`);
export const counted = (n: number): string => (n === 1 ? '1 blueprint' : `${n} blueprints`);

/** The names the library shows for the blueprints `ids` names, comma-separated; an id it does not show stays as given. */
function blueprintNames(ids: string): string {
  const names = new Map(shownBlueprints().map((r) => [r.id, r.name]));
  return ids.split(',').map((id) => id.trim()).filter(Boolean).map((id) => names.get(id) ?? id).join(', ');
}

/** The name the library shows for the folder `value` names. */
export const folderShown = (value: string): string | undefined => {
  const folder = folderNamed(value);
  return folder === undefined ? undefined : blueprintFolderName(folder);
};

/** Why no command of the Blueprint bar runs now, or null: its controls stand only in Blueprint mode. */
const outsideBlueprintMode = (): CommandRefusal | null => (
  store().editMode.mode === 'blueprint' ? null : refuse('Blueprint mode is not open; mode.set opens it.')
);

const FRAME_REFUSALS: Readonly<Record<CaptureRefusal, string>> = {
  'too-big': `A blueprint can be at most ${BLUEPRINT_MAX_SIDE} by ${BLUEPRINT_MAX_SIDE} cells.`,
  'too-small': 'The frame must hold at least one whole cell; draw a rectangle around what to save.',
  landmark: 'The frame includes a fixed building, which a blueprint cannot hold.',
  empty: 'There is nothing to save inside the frame.',
};

/** The blueprints exactly one of `ids` and `folder` names, or why they name none. */
export function scopeNamed(
  ids: CommandValue | undefined, folder: CommandValue | undefined,
): { scope: readonly string[] | { folder: string } } | { refusal: CommandRefusal } {
  if ((ids === undefined) === (folder === undefined)) return { refusal: refuse('Give exactly one of ids and folder.') };
  if (folder !== undefined) {
    const from = folderNamed(folder);
    return from === undefined ? { refusal: noFolder(String(folder)) } : { scope: { folder: from } };
  }
  const named = blueprintsNamed(ids);
  if ('unknown' in named) return { refusal: noBlueprint(named.unknown) };
  return named.ids.length === 0 ? { refusal: noBlueprint('') } : { scope: named.ids };
}

export const IDS_ARG: CommandArg = { name: 'ids', kind: 'string', shown: blueprintNames, description: 'One blueprint id from blueprints.list, or several separated by commas.' };
export const FOLDER_ID = 'A folder id from blueprints.list.';

export const BLUEPRINT_COMMANDS: readonly Command[] = [
  {
    id: 'blueprints.list', effect: 'answer', target: 'app', labelKey: 'mode.blueprint',
    description: `Lists the blueprint library as JSON: its folders (id, name, count) and its blueprints (id, name, folder id, size in cells), at most ${LIST_CAP} blueprints.`,
    args: [{ name: 'folder', kind: 'string', optional: true, description: `${FOLDER_ID} Lists only the blueprints in it.` }],
    invoke({ folder }) {
      const folders = blueprintFolders();
      const only = folder === undefined ? undefined : folderNamed(folder);
      if (folder !== undefined && only === undefined) return noFolder(String(folder));
      const all = shownBlueprints();
      const listed = only === undefined ? all : all.filter((r) => r.folder === only);
      return JSON.stringify({
        folders: folders.map((id) => ({ id, name: blueprintFolderName(id), count: all.filter((r) => r.folder === id).length })),
        blueprints: listed.slice(0, LIST_CAP).map((r) => ({ id: r.id, name: r.name, folder: r.folder, size: `${r.body.w}x${r.body.h}` })),
        ...(listed.length > LIST_CAP ? { omitted: listed.length - LIST_CAP } : {}),
      });
    },
  },
  {
    id: 'blueprints.rename', effect: 'change', target: 'app', labelKey: 'blueprint.rename_title',
    description: 'Renames one blueprint of the library. A name another blueprint already shows is refused.',
    args: [
      { name: 'blueprint', kind: 'string', shown: blueprintNames, description: 'The blueprint id from blueprints.list.' },
      { name: 'name', kind: 'string', description: `The new name, at most ${BLUEPRINT_NAME_MAX} characters.` },
    ],
    invoke({ blueprint, name }) {
      const record = shownBlueprints().find((r) => r.id === blueprint);
      if (!record) return noBlueprint(String(blueprint));
      const next = trimmed(name);
      if (next !== record.name && blueprintNameTaken(record.id, next)) return refuse(`Another blueprint is already named ${quoted(next)}; choose another name.`);
      return withName(next, record.name, 'blueprint-name', BLUEPRINT_NAME_MAX, async () => (
        await renameBlueprint(record.id, next) ? `Blueprint ${quoted(record.name)} is now named ${quoted(next)}.` : refuse(NOT_SAVED)
      ));
    },
  },
  {
    id: 'blueprints.move', effect: 'change', target: 'app', labelKey: 'blueprint.move',
    description: 'Files blueprints under a folder of the library, or under none.',
    args: [IDS_ARG, { name: 'folder', kind: 'string', optional: true, shown: folderShown, description: `${FOLDER_ID} Left out, the blueprints are taken out of every folder.` }],
    async invoke({ ids, folder }) {
      const named = blueprintsNamed(ids);
      if ('unknown' in named) return noBlueprint(named.unknown);
      if (named.ids.length === 0) return noBlueprint('');
      const to = folder === undefined ? null : folderNamed(folder);
      if (to === undefined) return noFolder(String(folder));
      if (!(await fileBlueprints(named.ids, to))) return refuse(NOT_SAVED);
      return to === null
        ? `${counted(named.ids.length)} taken out of every folder.`
        : `${counted(named.ids.length)} moved to the folder ${quoted(blueprintFolderName(to))}.`;
    },
  },
  {
    id: 'blueprints.set_aside', effect: 'change', target: 'app', labelKey: 'blueprint.pending_delete_folder',
    description: 'Files blueprints under the folder for pending deletion, made when the library has none. Nothing is deleted: the user deletes that folder, or moves a blueprint back out of it.',
    args: [IDS_ARG],
    async invoke({ ids }) {
      const named = blueprintsNamed(ids);
      if ('unknown' in named) return noBlueprint(named.unknown);
      if (named.ids.length === 0) return noBlueprint('');
      const folder = await setAsideBlueprints(named.ids);
      return folder === null ? refuse(NOT_SAVED)
        : `${counted(named.ids.length)} moved to the folder ${quoted(blueprintFolderName(folder))} (id ${folder}); nothing was deleted, the user deletes that folder themselves.`;
    },
  },
  {
    id: 'blueprints.remove', effect: 'destroy', target: 'app', labelKey: 'blueprint.delete',
    description: 'Deletes blueprints from the library, as Delete in the explorer does once confirmed; its notice offers an Undo that stores them back.',
    args: [IDS_ARG],
    async invoke({ ids }) {
      const named = blueprintsNamed(ids);
      if ('unknown' in named) return noBlueprint(named.unknown);
      if (named.ids.length === 0) return noBlueprint('');
      return (await deleteBlueprints(named.ids)) ? `${counted(named.ids.length)} deleted.` : refuse(NOT_SAVED);
    },
  },
  {
    id: 'blueprints.reorder', effect: 'change', target: 'app', labelKey: 'blueprint.reorder',
    description: 'Moves blueprints together to a place in the library\'s own order, which the library shows while no column sorts it. Give exactly one of before and after.',
    args: [
      IDS_ARG,
      { name: 'before', kind: 'string', optional: true, description: 'The id of the blueprint they are set down just before.' },
      { name: 'after', kind: 'string', optional: true, description: 'The id of the blueprint they are set down just after.' },
    ],
    async invoke({ ids, before, after }) {
      const named = blueprintsNamed(ids);
      if ('unknown' in named) return noBlueprint(named.unknown);
      if (named.ids.length === 0) return noBlueprint('');
      if ((before === undefined) === (after === undefined)) return refuse('Give exactly one of before and after.');
      const beside = String(before ?? after);
      const anchor = shownBlueprints().find((r) => r.id === beside);
      if (!anchor) return noBlueprint(beside);
      if (named.ids.includes(beside)) return refuse('The blueprint to set them down beside must not be one of those moved.');
      if (!(await arrangeBlueprints(named.ids, before !== undefined ? { before: beside } : { after: beside }))) return refuse(NOT_SAVED);
      const sorted = store().blueprint.sort !== null ? ' The library is sorted by a column now, so this order shows once that sorting is off.' : '';
      return `${counted(named.ids.length)} set down just ${before !== undefined ? 'before' : 'after'} ${quoted(anchor.name)}.${sorted}`;
    },
  },
  {
    id: 'blueprints.folder_create', effect: 'change', target: 'app', labelKey: 'blueprint.new_folder',
    description: 'Creates a folder in the blueprint library and opens it there. A name a folder already shows gets a number appended.',
    args: [{ name: 'name', kind: 'string', description: `The folder name, at most ${BLUEPRINT_NAME_MAX} characters.` }],
    invoke({ name }) {
      const asked = trimmed(name);
      return withName(asked, '', 'blueprint-folder', BLUEPRINT_NAME_MAX, () => {
        const used = addBlueprintFolder(asked);
        if (!used) return refuse('The library did not take this folder name.');
        store().setBlueprintUi({ folder: used, selected: [] });
        return `The folder ${quoted(blueprintFolderName(used))} (id ${used}) was created and is open in the library.`;
      });
    },
  },
  {
    id: 'blueprints.folder_rename', effect: 'change', target: 'app', labelKey: 'blueprint.folder_rename',
    description: 'Renames a folder of the blueprint library, with the blueprints in it. The folder of the user\'s own blueprints keeps its name.',
    args: [
      { name: 'folder', kind: 'string', shown: folderShown, description: FOLDER_ID },
      { name: 'name', kind: 'string', description: `The new name, at most ${BLUEPRINT_NAME_MAX} characters.` },
    ],
    invoke({ folder, name }) {
      const from = folderNamed(folder!);
      if (from === undefined) return noFolder(String(folder));
      const was = blueprintFolderName(from);
      const next = trimmed(name);
      return withName(next, was, 'blueprint-folder', BLUEPRINT_NAME_MAX, async () => {
        const outcome = await renameBlueprintFolder(from, next);
        if (outcome === 'fixed') return refuse(`The folder ${quoted(was)} keeps its name.`);
        if (outcome === 'taken') return refuse(`A folder already shows the name ${quoted(next)}.`);
        return outcome === 'failed' ? refuse(NOT_SAVED) : `The folder ${quoted(was)} is now named ${quoted(next)}.`;
      });
    },
  },
  {
    id: 'blueprints.folder_remove', effect: 'destroy', target: 'app', labelKey: 'blueprint.delete',
    description: 'Deletes a folder of the blueprint library with every blueprint in it, as Delete in the folder\'s menu does once confirmed. A folder whose menu has no Delete stays.',
    args: [{ name: 'folder', kind: 'string', shown: folderShown, description: FOLDER_ID }],
    async invoke({ folder }) {
      const named = folderNamed(folder!);
      if (named === undefined) return noFolder(String(folder));
      const shown = blueprintFolderName(named);
      if (!blueprintFolderVerbs(named).includes('delete')) return refuse(`The folder ${quoted(shown)} cannot be deleted.`);
      return (await deleteBlueprintFolder(named)) ? `The folder ${quoted(shown)} is deleted with its blueprints.` : refuse(NOT_SAVED);
    },
  },
  {
    id: 'blueprints.export', effect: 'outward', target: 'app', labelKey: 'blueprint.export',
    description: 'Downloads blueprints as one file: the ones ids names, or every blueprint of a folder. Give exactly one of ids and folder. The export notice opens first, and the file is written only once the user has read and accepted it there. A file larger than an import accepts is refused.',
    args: [
      { ...IDS_ARG, optional: true },
      { name: 'folder', kind: 'string', optional: true, shown: folderShown, description: `${FOLDER_ID} Exports every blueprint in it.` },
      { name: 'authors', kind: 'boolean', optional: true, description: 'Whether the file names each blueprint\'s author; left out, it does. Without them the file names no folder that is named after an author either.' },
      { name: 'folders', kind: 'boolean', optional: true, description: 'Whether the file names each blueprint\'s folder, so importing it recreates them; left out, it does.' },
      { name: 'pictures', kind: 'boolean', optional: true, description: 'Whether the file carries the library\'s pictures, which an import draws again; left out, it does.' },
      { name: 'pretty', kind: 'boolean', optional: true, description: 'Whether the file is indented for reading; left out, it is compact.' },
    ],
    async invoke({ ids, folder, authors, folders, pictures, pretty }, ctx) {
      const which = scopeNamed(ids, folder);
      if ('refusal' in which) return which.refusal;
      if (!ctx.exportNotice) return refuse('The export notice cannot be shown here, so no file is written.');
      const outcome = await exportBlueprints(which.scope, { confirmNotice: ctx.exportNotice }, {
        authors: authors !== false, folders: folders !== false, pictures: pictures !== false, pretty: pretty === true,
      });
      if (outcome === 'no-files') return refuse('This edition writes no files.');
      if (outcome === 'none') return refuse('That folder holds no blueprint.');
      if (outcome === 'declined') return refuse('The user did not accept the export notice, so no file was written.');
      if ('refused' in outcome) {
        return refuse(outcome.refused === 'too-many'
          ? `One file holds at most ${BLUEPRINT_FILE_MAX_RECORDS} blueprints, so no file was written; export fewer at a time.`
          : 'The file would be larger than an import accepts, so no file was written; export fewer blueprints at a time.');
      }
      return `${counted(outcome.exported)} written to one file, which the browser downloaded.`;
    },
  },
  {
    id: 'blueprints.share', effect: 'change', target: 'app', labelKey: 'blueprint.share',
    description: 'Opens the blueprint share window on blueprints, as Share in the library does: the ones ids names, in that order, or every blueprint of a folder. Give exactly one of ids and folder. The window offers the file, the share images and the checklist; nothing is saved until the user exports there and accepts the export notice.',
    args: [
      { ...IDS_ARG, optional: true },
      { name: 'folder', kind: 'string', optional: true, shown: folderShown, description: `${FOLDER_ID} Shares every blueprint in it.` },
    ],
    invoke({ ids, folder }) {
      if (!SHARES_BLUEPRINTS) return refuse('This edition writes no files, so it shares no blueprints.');
      const which = scopeNamed(ids, folder);
      if ('refusal' in which) return which.refusal;
      const { scope } = which;
      if (blueprintsGoingOut(scope).records.length === 0) return refuse('That folder holds no blueprint.');
      store().openBlueprintShare({ which: scope });
      return 'The blueprint share window is open; nothing was saved.';
    },
  },
  {
    id: 'blueprints.arm', effect: 'change', target: 'map', labelKey: 'mode.blueprint',
    description: 'Arms a blueprint of the library, as a press on its card does, so the next press on the map places it once; an open library explorer folds first. With no blueprint named, puts down the armed blueprint.',
    args: [{ name: 'blueprint', kind: 'string', optional: true, shown: blueprintNames, description: 'The blueprint id from blueprints.list. Left out, nothing is armed.' }],
    current: () => store().blueprint.armed ?? '',
    invoke({ blueprint }) {
      const outside = outsideBlueprintMode();
      if (outside) return outside;
      const { at } = store().blueprintStep;
      if (at === 'frame' || at === 'save') return refuse('A frame is being drawn or saved; finish or cancel it first.');
      if (blueprint === undefined) {
        armBlueprint(null);
        return 'No blueprint is armed.';
      }
      const record = shownBlueprints().find((r) => r.id === blueprint);
      if (!record) return noBlueprint(String(blueprint));
      takeBlueprintFromLibrary(record.id);
      return store().blueprint.armed === record.id ? `Blueprint ${quoted(record.name)} is armed; a press on the map places it.` : refuse('The blueprint could not be armed.');
    },
  },
  {
    id: 'blueprints.frame', effect: 'change', target: 'map', labelKey: 'blueprint.new',
    description: 'Opens the frame step for a new blueprint, as New blueprint does: the region brush frames one rectangle, and blueprints.frame_done confirms it. An open library explorer folds first.',
    args: [{
      name: 'from', kind: 'enum', values: ['strip', 'explorer'], optional: true,
      description: 'Where Cancel returns to: the strip, or the library explorer, which unfolds again. Left out, the explorer when it is open, else the strip.',
    }],
    invoke({ from }) {
      const outside = outsideBlueprintMode();
      if (outside) return outside;
      const { at } = store().blueprintStep;
      if (at === 'frame' || at === 'save') return refuse('A frame is already being drawn or saved.');
      if (at === 'explorer') foldBlueprintLibraryForFrame();
      const start = from === undefined ? (at === 'explorer' ? 'explorer' : 'strip') : from === 'explorer' ? 'explorer' : 'strip';
      return beginBlueprintFrame(null, start) ? 'The frame step is open; draw a rectangle around what to save.' : refuse('The frame step did not open.');
    },
  },
  {
    id: 'blueprints.frame_done', effect: 'change', target: 'map', labelKey: 'generate.scope_done',
    description: 'Confirms the frame drawn in the frame step, as its Done does, and opens the save step on it. A frame that cannot be saved is refused with the reason.',
    args: [],
    invoke() {
      if (store().blueprintStep.at !== 'frame') return refuse('No frame step is open; blueprints.frame opens it.');
      if (confirmBlueprintFrame()) return 'The save step is open on the frame.';
      return refuse(FRAME_REFUSALS[frameRefusal(regionOf(store(), 'blueprint')) ?? 'too-small']);
    },
  },
  {
    id: 'blueprints.save', effect: 'change', target: 'app', labelKey: 'blueprint.save',
    description: 'Saves the frame the save step stands on as a blueprint of the library, as its Save does, and arms it. It runs only while the save step is open, which the user opens by framing a rectangle in Blueprint mode.',
    args: [
      { name: 'name', kind: 'string', optional: true, description: `The blueprint's name, at most ${BLUEPRINT_NAME_MAX} characters. Left out, it takes a numbered default.` },
      { name: 'author', kind: 'string', optional: true, description: `The author it names, at most ${BLUEPRINT_NAME_MAX} characters. Left out, it is saved anonymously.` },
      { name: 'folder', kind: 'string', optional: true, shown: folderShown, description: `${FOLDER_ID} Left out, it is filed under no folder.` },
    ],
    invoke({ name, author, folder }) {
      const step = store().blueprintStep;
      if (step.at !== 'save') return refuse('No frame is waiting to be saved; the save step opens once a frame is drawn and confirmed in Blueprint mode.');
      if (step.pending) return refuse('This frame is already being saved.');
      if (!blueprintSavable(store())) return refuse('Nothing is saved while a guided step is showing.');
      const named = trimmed(name);
      if (named.length > BLUEPRINT_NAME_MAX) return refuse(`name must be at most ${BLUEPRINT_NAME_MAX} characters.`);
      const by = author === undefined ? null : trimmed(author);
      if (by === '') return refuse('author must not be blank; leave it out to save anonymously.');
      if (by !== null && by.length > BLUEPRINT_NAME_MAX) return refuse(`author must be at most ${BLUEPRINT_NAME_MAX} characters.`);
      if (!authorAllowed(by)) return refuse('Here the author can only be the name the platform gives the user; leave author out to save anonymously.');
      const to = folder === undefined ? null : folderNamed(folder);
      if (to === undefined) return noFolder(String(folder));
      const save = async (): Promise<CommandResult> => {
        if (!(await saveFramedFields({ name: named, author: by ?? '', anonymous: by === null, folder: to }))) return refuse('The blueprint was not saved.');
        const saved = shownBlueprints().find((r) => r.id === store().blueprint.armed);
        return `The frame was saved as the blueprint ${quoted(saved?.name ?? named)}${to === null ? '' : ` in the folder ${quoted(blueprintFolderName(to))}`}, which is now armed.`;
      };
      // A text its field's check approved is saved within the press, as the save step's Save saves it.
      const checks = [
        named ? givenNameIssue(named, '', 'blueprint-name') : null,
        by ? givenNameIssue(by, knownAuthor(by), 'blueprint-author') : null,
      ];
      if (checks.every((check) => check === null)) return save();
      return Promise.all(checks).then(([nameIssue, authorIssue]) => {
        if (nameIssue) return refuse(NAME_ISSUES[nameIssue]);
        return authorIssue ? refuse(`author: ${NAME_ISSUES[authorIssue]}`) : save();
      });
    },
  },
];
