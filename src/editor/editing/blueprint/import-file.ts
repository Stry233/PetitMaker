/** Blueprints brought in, from a blueprint file or a share image, one or several at once: each record
 *  joins the library in the folder its file names for it, a blueprint the file files under no folder or
 *  someone's My Blueprints in its author's (an older file's in the folder open), with pictures drawn
 *  afresh, and the folder they landed in opens once the page shows it. */
import { BLUEPRINT_NAME_MAX, builtInFolderId, decodeBlueprints, MY_FOLDER, type BlueprintRecord } from '../../../io/blueprint';
import { blueprintThumbs, framingOn } from '../../../io/export/run/blueprint-thumbs';
import { clampText } from '../../../core/base/text';
import type { ReceivedBlueprints } from '../../../io/import/file';
import type { I18nKey } from '../../../i18n/keys';
import { LOCALES } from '../../../core/model/locale';
import { translate } from '../../../i18n/context';
import { loadLocale } from '../../../i18n/translations';
import { showToast } from '../../../platform/channels/toast-bus';
import { useEditorStore } from '../../../state/store';
import { lastBlueprintAuthor } from './authorship';
import { editorBlueprintLibrary, sayWriteFailed, shownOpenFolder } from './library';
import { blueprintFolderName, blueprintNamesHeld, builtInFolderCalled, freeBlueprintName } from './names';
import { thumbKindsNow, type BlueprintThumbs } from './pictures';

const store = () => useEditorStore.getState();

/** The folder of `author`'s blueprints in this library: My Blueprints for the author the player saves
 *  as, the anonymous folder for none. */
function authorFolder(author: string | null): string {
  return author !== null && author === lastBlueprintAuthor() ? MY_FOLDER : builtInFolderId({ role: 'author', author });
}

/** The folder a record whose file names folder `text` lands in: the author's own for My Blueprints, the
 *  author folder an author folder's name reads as, else the folder holding that name, else the one
 *  showing it, else a new one of that name. The text is read whole as one of the app's own names, which
 *  runs longer than a folder's name may, and only then cut to a name. */
function folderCalled(text: string, author: string | null): string {
  const builtIn = builtInFolderCalled(text);
  if (builtIn?.role === 'mine') return authorFolder(author);
  if (builtIn?.role === 'author') return authorFolder(builtIn.author);
  const name = clampText(text, BLUEPRINT_NAME_MAX) ?? text;
  const folders = editorBlueprintLibrary().folders();
  return folders.includes(name) ? name : (folders.find((f) => blueprintFolderName(f) === name) ?? name);
}

/** No pictures: what a record holds where none could be drawn, which a card shows as a blank face. */
const NO_THUMBS: BlueprintThumbs = { flat: '', lifted: '' };

/** Opens `folder`, which an import made, once its review approves it, unless another folder is chosen
 *  first or the review refuses it. */
function openOnceShown(folder: string): void {
  store().awaitBlueprintFolder(folder);
  const stops: (() => void)[] = [];
  const stop = (): void => { for (const s of stops.splice(0)) s(); };
  const check = (): void => {
    if (store().blueprint.awaitedFolder !== folder) { stop(); return; }
    // A refused folder leaves its records before it leaves the folder list.
    if (!editorBlueprintLibrary().records().some((r) => r.folder === folder)) { stop(); store().awaitBlueprintFolder(null); return; }
    if (editorBlueprintLibrary().folders().includes(folder)) { stop(); store().setBlueprintUi({ folder, selected: [] }); }
  };
  stops.push(editorBlueprintLibrary().subscribe(check), useEditorStore.subscribe((s) => { if (s.blueprint.awaitedFolder !== folder) stop(); }));
}

/** A blueprint file's text as the blueprints it holds, with the warning a map file edited after its
 *  export gives, or the Import message refusing it. */
export function readBlueprintFile(text: string): ReceivedBlueprints | { refusal: I18nKey } {
  const read = decodeBlueprints(text);
  if ('error' in read) return { refusal: read.error === 'too-new' ? 'blueprint.import_future' : 'blueprint.import_failed' };
  const { integrity, ...file } = read;
  return { file, unknownItems: 0, warnings: integrity === 'modified' ? [{ kind: 'modified-after-export' }] : [] };
}

/** Adds a blueprint file's records to the library, as `importBlueprints` adds one set. Whether the
 *  file was a blueprint file at all. */
export async function importBlueprintFile(text: string): Promise<boolean> {
  const read = readBlueprintFile(text);
  if ('refusal' in read) {
    showToast(translate(read.refusal), 'error');
    return false;
  }
  return importBlueprints([read]);
}

/** Adds the records of `sets`, in their order, to the library, each into the folder its file names for
 *  it, else its author's, or an older file's into the folder open as it was dropped while the library
 *  still holds it; says once for them all how many it added, how many it already held, how many
 *  objects were passed over as newer than this build and that a file among them was edited after its
 *  export, and opens the folder they all landed in once the
 *  page shows it, or once its review approves it, unless another folder was chosen since the drop. Their
 *  pictures are drawn afresh on the open map's template, never taken from the file, with the framing it
 *  carries where that fits (`framingOn`), and their texts wait for the background review. False when the library could not store them. */
export async function importBlueprints(sets: readonly ReceivedBlueprints[]): Promise<boolean> {
  const opened = store().blueprint.folder;
  const into = shownOpenFolder(opened);
  const template = store().gridState?.template;
  try {
    // A folder's name reads as the app's own in any language, so every table is read.
    if (sets.some((set) => set.file.records.some((r) => r.folder !== null))) await Promise.allSettled(LOCALES.map(loadLocale));
    const records: BlueprintRecord[] = [];
    // Each record takes a name no blueprint holds, those landing before it in this import included.
    const taken = blueprintNamesHeld(editorBlueprintLibrary().records());
    for (const { file } of sets) {
      for (const r of file.records) {
        const folder = r.folder !== null ? folderCalled(r.folder, r.author) : file.unfiled === 'author-folder' ? authorFolder(r.author) : null;
        const thumbs = template ? await blueprintThumbs(r.body, template, framingOn(r.framing, r.body, template), thumbKindsNow()) : NO_THUMBS;
        const name = freeBlueprintName(r.name, taken);
        taken.push(name);
        records.push({ ...r, name, folder, thumbs });
      }
    }
    const { added, skipped, folder } = await editorBlueprintLibrary().importRecords(records, into);
    const unknown = sets.reduce((n, set) => n + set.unknownItems, 0);
    if (added > 0) showToast(translate('blueprint.imported', { n: added }), 'info');
    if (skipped > 0) showToast(translate('blueprint.import_skipped', { n: skipped }), 'info');
    if (unknown > 0) showToast(translate('blueprint.import_unknown', { n: unknown }), 'info');
    if (sets.some((set) => set.warnings.some((w) => w.kind === 'catalog-drift'))) showToast(translate('import.warn_catalog'), 'info');
    // Last, as a map file's import says it.
    if (sets.some((set) => set.warnings.some((w) => w.kind === 'modified-after-export'))) showToast(translate('import.warn_modified'), 'error');
    if (store().blueprint.folder !== opened) return true;
    store().setBlueprintUi({ folder: shownOpenFolder(folder) });
    if (added > 0 && folder !== null && shownOpenFolder(folder) === null) openOnceShown(folder);
    return true;
  } catch (err) {
    sayWriteFailed(err, 'blueprint.import_storage_failed');
    return false;
  }
}
