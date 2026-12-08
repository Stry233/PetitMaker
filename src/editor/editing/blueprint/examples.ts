/*
 * What a library is given: My Blueprints whenever it lacks it, which nothing removes, so a library gets
 * it once and again after a full local reset; and the first time this browser's library loads, the
 * app's own folder (`EXAMPLES_FOLDER`) of the app's example blueprints, smallest first, each keeping the
 * app's name, so the folder and the examples show in the interface language until the player renames
 * them; from then on the examples are ordinary blueprints, except that one still held takes the content
 * of a later edition, and an example that joined after the latest one a library was given arrives once,
 * after everything it holds. A full local reset forgets that they were given, so the next load gives
 * them again. They are the app's own content, so none of their texts waits for the background review,
 * and their pictures are drawn as an imported blueprint's are (`pictures.ts:watchBlankThumbs`).
 */
import { builtInFolderOf, decodeBlueprints, EXAMPLES_FOLDER, MY_FOLDER, type BlueprintRecord } from '../../../io/blueprint';
import type { BlueprintLibrary } from '../../../io/storage/blueprint-library';
import { prefStorageAvailable, readPref, writePref } from '../../../platform/storage/prefs';
import { edition as EXAMPLES_EDITION } from '../../../config/blueprints/edition.json';

/** Smallest area first, then by id, so the order never depends on when an example joined. */
const smallestFirst = (a: BlueprintRecord, b: BlueprintRecord): number =>
  a.body.w * a.body.h - b.body.w * b.body.h || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The Examples folder `library` holds, renamed or not; in a library holding none, the folder holding
 *  the most of the examples `ids` it holds, the earliest in its order on a tie, else a new Examples folder. */
function examplesFolderOf(library: BlueprintLibrary, ids: ReadonlySet<string>): string {
  const own = library.folders().find((f) => builtInFolderOf(f)?.role === 'examples');
  if (own !== undefined) return own;
  const count = new Map<string, number>();
  for (const r of library.records()) if (ids.has(r.id) && r.folder !== null) count.set(r.folder, (count.get(r.folder) ?? 0) + 1);
  let best: string = EXAMPLES_FOLDER;
  let most = 0;
  for (const [folder, n] of count) if (n > most) { best = folder; most = n; }
  return best;
}

/** Gives the loaded `library` My Blueprints, and the examples unless this browser's library already
 *  had them: the current edition's content for the examples it still holds where it was given an
 *  earlier one, and every example that joined after the latest it was given and it does not hold, in
 *  the folder its examples are in, after everything it holds; resolves once they are stored, and
 *  rejects, to try again on the next load, when a write fails. */
export async function giveBlueprintExamples(library: BlueprintLibrary): Promise<void> {
  library.holdFolder(MY_FOLDER);
  const given = readPref('blueprintExamplesGiven');
  // Where the mark cannot be kept, examples given on every load would bring deleted ones back.
  if (given?.edition === EXAMPLES_EDITION || !prefStorageAvailable()) return;
  const { EXAMPLE_BLUEPRINTS_FILE, EXAMPLES_FIRST_JOINED } = await import('../../../config/blueprints');
  const read = decodeBlueprints(EXAMPLE_BLUEPRINTS_FILE);
  if ('error' in read) throw new Error(`the example blueprints do not read: ${read.error}`);
  const joined = Math.max(...read.records.map((r) => r.savedAt));
  if (!given) {
    for (const r of [...read.records].sort(smallestFirst)) await library.save({ ...r, folder: EXAMPLES_FOLDER, appName: true }, 'last');
  } else {
    // A record holds an example's id only as the app gave it: a saved blueprint takes a new id and no
    // body is edited in place. One holding an earlier edition's content takes this edition's, keeping
    // the name, folder and place the player gave it, its pictures drawn again.
    const held = new Map(library.records().map((r) => [r.id, r]));
    for (const r of read.records) {
      const h = held.get(r.id);
      if (h && JSON.stringify(h.body) !== JSON.stringify(r.body)) await library.save({ ...h, body: r.body, thumbs: r.thumbs });
    }
    // An example joined at its `savedAt`, which never changes once shipped
    // (`scripts/internal/blueprints/build-examples.mts`), so one that joined by the latest the library
    // was given and is not held was deleted, and stays away.
    const since = given.joined ?? EXAMPLES_FIRST_JOINED;
    const arriving = read.records.filter((r) => r.savedAt > since && !held.has(r.id)).sort(smallestFirst);
    const folder = examplesFolderOf(library, new Set(read.records.map((r) => r.id)));
    for (const r of arriving) await library.save({ ...r, folder, appName: true }, 'last');
  }
  writePref('blueprintExamplesGiven', { edition: EXAMPLES_EDITION, joined });
}

/** The examples Help's picture of the share window shares: six of the app's own, one image's worth at
 *  the opening count per image, by their ids in the example file. */
export const HELP_SHARE_EXAMPLES: readonly string[] = [
  'example-flower-garden', 'example-pond-bridge', 'example-orchard', 'example-lotus-pond', 'example-hot-spring', 'example-campfire-circle',
];

/** The app's example blueprints `ids`, in that order, as a library is given them (in Examples, under
 *  the app's names), read from the app's example file whatever the library holds. */
export async function shippedExamples(ids: readonly string[]): Promise<BlueprintRecord[]> {
  const { EXAMPLE_BLUEPRINTS_FILE } = await import('../../../config/blueprints');
  const read = decodeBlueprints(EXAMPLE_BLUEPRINTS_FILE);
  if ('error' in read) throw new Error(`the example blueprints do not read: ${read.error}`);
  const byId = new Map(read.records.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    return r ? [{ ...r, folder: EXAMPLES_FOLDER, appName: true }] : [];
  });
}
