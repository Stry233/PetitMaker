/*
 * What a library is given: My Blueprints whenever it lacks it, which nothing removes, so a library gets
 * it once and again after a full local reset; and the first time this browser's library loads, the
 * app's own folders of its example blueprints, one for each set (`config/blueprints/names.ts`), each
 * smallest first and keeping the app's name, so the folders and the examples show in the interface
 * language until the player renames them; from then on the examples are ordinary blueprints, except that one still held takes the content
 * of a later edition, and an example the library neither holds nor was seen to remove arrives, after
 * everything it holds: one that joined since, or one whose record the browser lost. An example is the
 * app's own content under an id only the app gives, so a value stored under an example's id that
 * this build cannot read is replaced by this edition's example. The mark keeps the
 * ids the player removed, so a deleted example stays away and a lost one comes back; a mark from
 * before it kept them reads a folder showing none of its examples as lost whole, and any other
 * missing example it was given as removed. A full local reset forgets that they were given, so the
 * next load gives them again. They are the app's own content, so none of their texts waits for the
 * background review, and their pictures are drawn as an imported blueprint's are (`pictures.ts:watchBlankThumbs`).
 */
import { builtInFolderId, builtInFolderOf, decodeBlueprints, MY_FOLDER, sameBlueprintBody, type BlueprintRecord } from '../../../io/blueprint';
import { EXAMPLE_BLUEPRINT_NAMES, EXAMPLE_FOLDERS, exampleSetOf } from '../../../config/blueprints/names';
import type { BlueprintLibrary } from '../../../io/storage/blueprint-library';
import { prefStorageAvailable, readPref, writePref } from '../../../platform/storage/prefs';
import { edition as EXAMPLES_EDITION } from '../../../config/blueprints/edition.json';

/** Smallest area first, then by id, so the order never depends on when an example joined. */
const smallestFirst = (a: BlueprintRecord, b: BlueprintRecord): number =>
  a.body.w * a.body.h - b.body.w * b.body.h || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The folder of the examples of `set` that `library` holds, renamed or not; in a library holding
 *  none, the folder holding the most of the set's examples `ids` it holds, the earliest in its order
 *  on a tie, else a new folder of the set. */
function examplesFolderOf(library: BlueprintLibrary, set: string | null, ids: ReadonlySet<string>): string {
  const own = library.folders().find((f) => {
    const builtIn = builtInFolderOf(f);
    return builtIn?.role === 'examples' && builtIn.set === set;
  });
  if (own !== undefined) return own;
  const count = new Map<string, number>();
  for (const r of library.records()) if (ids.has(r.id) && r.folder !== null) count.set(r.folder, (count.get(r.folder) ?? 0) + 1);
  let best: string = builtInFolderId({ role: 'examples', set, name: null });
  let most = 0;
  for (const [folder, n] of count) if (n > most) { best = folder; most = n; }
  return best;
}

/** The example file's records by set, the first folder's set first and the rest in their table's
 *  order, each set smallest first. */
function bySet(records: readonly BlueprintRecord[]): [string | null, BlueprintRecord[]][] {
  const sets = new Map<string | null, BlueprintRecord[]>([null, ...Object.keys(EXAMPLE_FOLDERS)].map((set) => [set, []]));
  for (const r of records) sets.get(exampleSetOf(r.folder))!.push(r);
  return [...sets].filter(([, list]) => list.length > 0).map(([set, list]) => [set, list.sort(smallestFirst)]);
}

/** Every example's id, as the app's table of their names keys them. */
const EXAMPLE_IDS: readonly string[] = Object.keys(EXAMPLE_BLUEPRINT_NAMES);
const isExampleId = (id: string): boolean => Object.prototype.hasOwnProperty.call(EXAMPLE_BLUEPRINT_NAMES, id);

/** The libraries whose removals the mark already hears. */
const heard = new WeakSet<BlueprintLibrary>();

/** Keeps in the mark every example `library` removes from now on, whichever way it is removed. A mark
 *  from before removals were kept is left for the next load to read (`removedBefore`). */
function hearRemovals(library: BlueprintLibrary): void {
  if (heard.has(library)) return;
  heard.add(library);
  library.onRemoved((ids) => {
    const given = readPref('blueprintExamplesGiven');
    const gone = ids.filter(isExampleId);
    if (!given || given.removed === null || gone.length === 0) return;
    writePref('blueprintExamplesGiven', { ...given, removed: [...new Set([...given.removed, ...gone])] });
  });
}

/** The examples a library marked before removals were kept is taken to have removed: in each set it
 *  still shows an example of, those that joined by `since`, the latest it was given, and are not
 *  `stored`. A set it shows nothing of was lost whole, so none of it counts as removed. */
function removedBefore(
  sets: readonly [string | null, BlueprintRecord[]][], since: number, shown: (id: string) => boolean, stored: (id: string) => boolean,
): string[] {
  return sets.flatMap(([, records]) => (records.some((r) => shown(r.id)) ? records.filter((r) => r.savedAt <= since && !stored(r.id)).map((r) => r.id) : []));
}

/** Gives the loaded `library` My Blueprints and the examples it lacks: the current edition's content
 *  for the examples it still holds, and every example it neither holds nor removed, in the folder its
 *  set's examples are in, after everything it holds. A value stored under an example's id that this
 *  build cannot read gives way to this edition's example, in that folder and in the place the order
 *  kept for it, and a library that could not be read is given nothing. Resolves once they are stored and
 *  only then moves the mark; rejects, to try again on the next load, when a write fails, each example
 *  stored before staying as it was. */
export async function giveBlueprintExamples(library: BlueprintLibrary): Promise<void> {
  library.holdFolder(MY_FOLDER);
  hearRemovals(library);
  const unread = library.unread();
  // Where the mark cannot be kept, examples given on every load would bring deleted ones back.
  if (unread.failed || !prefStorageAvailable()) return;
  const given = readPref('blueprintExamplesGiven');
  const held = new Map(library.records().map((r) => [r.id, r]));
  const refused = new Set(unread.ids);
  const shown = (id: string): boolean => held.has(id);
  const here = (id: string): boolean => held.has(id) || refused.has(id);
  if (given?.edition === EXAMPLES_EDITION && given.removed !== null) {
    // An example stored again, as a delete's Undo stores it, is no longer removed.
    const still = given.removed.filter((id) => !here(id));
    if (still.length !== given.removed.length) writePref('blueprintExamplesGiven', { ...given, removed: still });
    const gone = new Set(still);
    if (EXAMPLE_IDS.every((id) => shown(id) || gone.has(id))) return;
  }
  const { EXAMPLE_BLUEPRINTS_FILE, EXAMPLES_FIRST_JOINED } = await import('../../../config/blueprints');
  const read = decodeBlueprints(EXAMPLE_BLUEPRINTS_FILE);
  if ('error' in read) throw new Error(`the example blueprints do not read: ${read.error}`);
  const joined = Math.max(...read.records.map((r) => r.savedAt));
  const sets = bySet(read.records);
  const removed = new Set(given === null ? [] : given.removed ?? removedBefore(sets, given.joined ?? EXAMPLES_FIRST_JOINED, shown, here));
  for (const [set, records] of sets) {
    let folder: string | undefined;
    for (const r of records) {
      const h = held.get(r.id);
      // A record holds an example's id only as the app gave it: a saved blueprint takes a new id and
      // no body is edited in place. One holding other content takes this edition's, keeping the
      // name, folder and place the player gave it, its pictures drawn again.
      if (h) {
        if (!sameBlueprintBody(h.body, r.body)) await library.save({ ...h, body: r.body, thumbs: r.thumbs });
      } else if (refused.has(r.id)) {
        folder ??= examplesFolderOf(library, set, new Set(records.map((x) => x.id)));
        await library.replace({ ...r, folder, appName: true });
      } else if (!removed.has(r.id)) {
        folder ??= examplesFolderOf(library, set, new Set(records.map((x) => x.id)));
        await library.save({ ...r, folder, appName: true }, 'last');
      }
    }
  }
  writePref('blueprintExamplesGiven', { edition: EXAMPLES_EDITION, joined, removed: [...removed].filter((id) => !here(id)) });
}

/** The examples Help's picture of the share window shares: six of the app's own, one image's worth at
 *  the opening count per image, by their ids in the example file. */
export const HELP_SHARE_EXAMPLES: readonly string[] = [
  'example-flower-garden', 'example-pond-bridge', 'example-orchard', 'example-lotus-pond', 'example-hot-spring', 'example-campfire-circle',
];

/** The app's example blueprints `ids`, in that order, as a library is given them (in their set's
 *  folder, under the app's names), read from the app's example file whatever the library holds. */
export async function shippedExamples(ids: readonly string[]): Promise<BlueprintRecord[]> {
  const { EXAMPLE_BLUEPRINTS_FILE } = await import('../../../config/blueprints');
  const read = decodeBlueprints(EXAMPLE_BLUEPRINTS_FILE);
  if ('error' in read) throw new Error(`the example blueprints do not read: ${read.error}`);
  const byId = new Map(read.records.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    return r ? [{ ...r, folder: builtInFolderId({ role: 'examples', set: exampleSetOf(r.folder), name: null }), appName: true }] : [];
  });
}
