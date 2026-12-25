// @vitest-environment jsdom
/** The examples a new library starts with: given once on the first load, a folder for each set and
 *  smallest first in each, the folders' and their names following the interface language until the player gives them their own,
 *  ordinary blueprints otherwise, given again after a full reset, and never held for the text review;
 *  an example a later release adds reaching every library once, while a deleted one never comes back.
 *  Earlier releases' files are cut from the shipped one by each example's joining time, its `savedAt`;
 *  how the examples lay on the ground: `examples.test.ts`. */
import { beforeEach, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { createBlueprintLibrary, memoryBlueprintBackend, type BlueprintBackend, type BlueprintLibrary } from '../../../io/storage/blueprint-library';
import { readStoredBlueprints } from '../../../io/storage/blueprint-backend';
import {
  __setBlueprintLibrary, addBlueprintFolder, arrangeBlueprints, armBlueprint, blueprintFolderName, blueprintFolders, deleteBlueprintFolder, deleteBlueprints,
  exportBlueprints, importBlueprintFile, moveBlueprints, placeArmedAt, renameBlueprint, renameBlueprintFolder, selectedGroupName, shownBlueprints,
} from '../../../editor/editing/blueprint';
import { giveBlueprintExamples } from '../../../editor/editing/blueprint/examples';
import { reviewBlueprintText } from '../../../editor/review/background';
import { builtInFolderId, builtInFolderOf, EXAMPLES_FOLDER, MY_FOLDER, decodeBlueprints, type BlueprintRecord } from '../../../io/blueprint';
import { EXAMPLE_BLUEPRINTS_FILE, EXAMPLES_FIRST_JOINED } from '../../../config/blueprints';
import { EXAMPLE_BLUEPRINT_NAMES } from '../../../config/blueprints/names';
import { edition as EXAMPLES_EDITION } from '../../../config/blueprints/edition.json';
import type { Rng } from '../../../core/base/rng';
import fc from 'fast-check';
import { draws, runs, tapeRng } from '../../_support/property';
import { translations } from '../../_support/locale-tables';
import { wipeLocalData } from '../../../io/storage/local-reset';
import { __resetStorageGate } from '../../../platform/storage/storage-gate';
import { autosave } from '../../../editor/live/autosave';
import { loadLocale } from '../../../i18n/translations';
import { useEditorStore } from '../../../state/store';
import { setToastPresenter } from '../../../platform/channels/toast-bus';
import { resetStore, setStoreState } from '../../_support/store';
import { world } from '../_world';
import { open } from './_blueprints';

const mem = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
  key: (i: number) => [...mem.keys()][i] ?? null,
  get length() { return mem.size; },
});
vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {}, key: () => null, length: 0 });

const reviewed = vi.hoisted(() => ({ texts: [] as string[] }));
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (original) => ({
  ...(await original<typeof import('../../../pipelines/moderation/text/run/reviewer')>()),
  reviewText: vi.fn(async (parts: readonly { text: string }[]) => { reviewed.texts.push(...parts.map((p) => p.text)); return { allowed: true }; }),
}));

const download = vi.hoisted(() => ({ downloadJSON: vi.fn() }));
vi.mock('../../../io/export/download', async (original) => ({
  ...(await original<typeof import('../../../io/export/download')>()),
  downloadJSON: download.downloadJSON,
}));

// What the app ships as its examples file and edition: the shipped ones, or an earlier or later
// release's, cut from them by id with records it no longer or not yet ships added.
const shipping = vi.hoisted(() => ({ ids: null as readonly string[] | null, extra: [] as object[], edition: null as string | null }));
vi.mock('../../../config/blueprints', async (original) => {
  const real = await original<typeof import('../../../config/blueprints')>();
  return {
    ...real,
    get EXAMPLE_BLUEPRINTS_FILE() {
      if (shipping.ids === null) return real.EXAMPLE_BLUEPRINTS_FILE;
      const file = JSON.parse(real.EXAMPLE_BLUEPRINTS_FILE) as { records: { id: string }[] };
      return JSON.stringify({ ...file, records: [...file.records.filter((r) => shipping.ids!.includes(r.id)), ...shipping.extra] });
    },
  };
});
vi.mock('../../../config/blueprints/edition.json', async (original) => {
  const real = await original<{ edition: string }>();
  const edition = () => shipping.edition ?? real.edition;
  return { get edition() { return edition(); }, get default() { return { edition: edition() }; } };
});

/** The examples the app ships, as their file holds them. */
const shipped: readonly BlueprintRecord[] = (() => {
  const read = decodeBlueprints(EXAMPLE_BLUEPRINTS_FILE);
  if ('error' in read) throw new Error(read.error);
  return read.records;
})();
/** The folder each shipped example names in the file, by its id. */
const homes = new Map(shipped.map((r) => [r.id, r.folder]));
/** The folders of examples in a new library's order: the folder each one's records name in the
 *  example file, the set and designer they are, and the name the folder shows. */
const FOLDERS = [
  { file: null, set: null, author: 'PetitMaker', en: 'Examples', zh: '示例' },
  { file: 'Utility', set: 'practical', author: '鱼松', en: 'Utility', zh: '实用地形' },
] as const;
type ExampleFolder = typeof FOLDERS[number];
/** The folder of examples the shipped example `r` belongs to. */
const folderOf = (r: { id: string }): ExampleFolder => FOLDERS.find((f) => f.file === homes.get(r.id)) ?? FOLDERS[0];
/** `records` as a library shows examples it is given together: folder by folder, each smallest area
 *  first, then by id. */
const bySize = (records: readonly BlueprintRecord[]): BlueprintRecord[] => FOLDERS.flatMap((f) => records
  .filter((r) => folderOf(r) === f)
  .sort((a, b) => a.body.w * a.body.h - b.body.w * b.body.h || (a.id < b.id ? -1 : 1)));
const ids = (records: readonly { id: string }[]): string[] => records.map((r) => r.id);
/** The examples a release before the app kept their joining times gave; the ones added since. */
const FIRST = shipped.filter((r) => r.savedAt <= EXAMPLES_FIRST_JOINED).sort((a, b) => b.savedAt - a.savedAt);
const ADDED = shipped.filter((r) => r.savedAt > EXAMPLES_FIRST_JOINED);
const LATEST = Math.max(...shipped.map((r) => r.savedAt));
const MARK = 'petit-planet-blueprint-examples-given';
// Read while the shipped edition is in force; `EXAMPLES_EDITION` follows whatever `ship` set.
const CURRENT = EXAMPLES_EDITION;

/** Ships the examples `ids` as edition `edition`, with `extra` records the shipped file lacks. */
function ship(edition: string, shown: readonly string[], extra: readonly BlueprintRecord[] = []): void {
  shipping.ids = shown;
  shipping.extra = [...extra];
  shipping.edition = edition;
}
const shipCurrent = (): void => { shipping.ids = null; shipping.extra = []; shipping.edition = null; };
/** An example the shipped file lacks, built from one it holds: one a later release adds to `folder`, or an earlier one's that was retired. */
const another = (id: string, savedAt: number, folder: ExampleFolder = FOLDERS[0]): BlueprintRecord => {
  homes.set(id, folder.file);
  return { ...shipped.find((r) => folderOf(r) === folder)!, id, name: id, savedAt };
};

/** The examples' names in `locale`, smallest first. */
const namesIn = (locale: 'en' | 'zh', records: readonly BlueprintRecord[] = shipped): string[] =>
  bySize(records).map((r) => translations[locale][EXAMPLE_BLUEPRINT_NAMES[r.id]!]!);
const EN_NAMES = namesIn('en');
const ZH_NAMES = namesIn('zh');

/** The browser's blueprint database as the page reads it: every record written as JSON and admitted
 *  by the codec's record rules on read. */
function storedBackend(): BlueprintBackend {
  const held = new Map<string, string>();
  return {
    all: async () => readStoredBlueprints([...held].map(([id, json]) => [id, JSON.parse(json) as unknown] as const)),
    put: async (r) => { held.set(r.id, JSON.stringify(r)); },
    putAll: async (records) => { for (const r of records) held.set(r.id, JSON.stringify(r)); },
    remove: async (ids) => { for (const id of ids) held.delete(id); },
    clear: async () => { held.clear(); },
  };
}

/** Switches the interface language, its table loaded. */
async function speak(locale: 'en' | 'zh'): Promise<void> {
  await loadLocale(locale);
  setStoreState({ locale });
}

const shownNames = (): string[] => shownBlueprints().map((r) => r.name);
const folderNames = (): string[] => blueprintFolders().map(blueprintFolderName);
/** Each blueprint shown: its name, author and the name of its folder. */
const shownFiled = (): string[][] => shownBlueprints().map((r) => [r.name, r.author ?? '', r.folder === null ? '' : blueprintFolderName(r.folder)]);
/** The examples `records` as a library given them shows them in `locale`: name, designer and folder. */
const filedIn = (locale: 'en' | 'zh', records: readonly BlueprintRecord[] = shipped): string[][] =>
  bySize(records).map((r) => [translations[locale][EXAMPLE_BLUEPRINT_NAMES[r.id]!]!, folderOf(r).author, folderOf(r)[locale]]);

/** The file the last export downloaded. */
function exported(): { records: Record<string, unknown>[] } {
  const [json] = download.downloadJSON.mock.calls.at(-1) as [string, string];
  return JSON.parse(json) as { records: Record<string, unknown>[] };
}

/** A page load over `backend`, the browser's blueprint database: the library read afresh, then its
 *  examples given, as `editor/session/install.ts:prepareEditor` does. */
async function load(backend: BlueprintBackend): Promise<BlueprintLibrary> {
  const lib = createBlueprintLibrary(backend);
  restore?.();
  restore = __setBlueprintLibrary(lib);
  loaded = lib;
  await lib.load();
  await giveBlueprintExamples(lib);
  return lib;
}
let restore: (() => void) | undefined;
/** The library of the last page load, whether or not its read succeeded. */
let loaded: BlueprintLibrary;
const editorLibrary = (): BlueprintLibrary => loaded;
/** Whether a write landed, as the editor's verbs answer it. */
const written = (write: Promise<void>): Promise<boolean> => write.then(() => true, () => false);

beforeEach(() => {
  mem.clear();
  shipCurrent();
  resetStore();
  reviewed.texts = [];
  download.downloadJSON.mockReset();
  setToastPresenter(() => {});
  return () => { restore?.(); restore = undefined; };
});

spec('BLUE-13', 'the first load gives the Examples folder by PetitMaker and the Utility folder by its designer once, their names following the interface language', async () => {
  await speak('zh');
  const db = storedBackend();
  await load(db);
  expect(folderNames()).toEqual(['我的蓝图', '示例', '实用地形']);
  expect(shownFiled()).toEqual(filedIn('zh'));
  expect(shownBlueprints().every((r) => r.origin === null)).toBe(true);
  expect(new Set(shownFiled().filter(([, , folder]) => folder === '实用地形').map(([, author]) => author))).toEqual(new Set(['鱼松']));

  // A switch of language renames the folders and every example at once.
  await speak('en');
  expect(folderNames()).toEqual(['My Blueprints', 'Examples', 'Utility']);
  expect(shownFiled()).toEqual(filedIn('en'));

  // A later load gives nothing more, and the names keep following the language.
  const again = await load(db);
  expect(again.records()).toHaveLength(EN_NAMES.length);
  expect(folderNames()).toEqual(['My Blueprints', 'Examples', 'Utility']);
  await speak('zh');
  expect(folderNames()).toEqual(['我的蓝图', '示例', '实用地形']);
  expect(shownNames()).toEqual(ZH_NAMES);
});

spec('BLUE-13', 'a renamed example or Examples folder keeps the name as typed in every language, and moves keep the names following it', async () => {
  await speak('en');
  const db = storedBackend();
  await load(db);
  const [first, , , fourth] = shownBlueprints();
  await renameBlueprint(first!.id, 'My garden');
  await moveBlueprints([fourth!.id], null);
  expect(await renameBlueprintFolder(blueprintFolders()[1]!, 'Starters')).toBe('renamed');

  await speak('zh');
  await load(db);
  expect(folderNames()).toEqual(['我的蓝图', 'Starters', '实用地形']);
  expect(shownNames()).toEqual(['My garden', ...ZH_NAMES.slice(1)]);
  expect(shownBlueprints().find((r) => r.id === fourth!.id)?.folder).toBeNull();
});

spec('BLUE-13', 'the Utility folder renamed keeps the name as typed in every language, cannot be deleted, and receives the examples its set gains later', async () => {
  await speak('en');
  const db = storedBackend();
  await load(db);
  expect(await renameBlueprintFolder(blueprintFolders()[2]!, 'Flower beds')).toBe('renamed');
  expect(await deleteBlueprintFolder(blueprintFolders()[2]!)).toBe(false);
  // Emptied, it is the set's folder all the same.
  await deleteBlueprints(ids(shownBlueprints().filter((r) => r.folder === blueprintFolders()[2])));

  // A later release adds one example to each folder.
  const later = [another('example-later', LATEST + 86_400_000), another('practical-later', LATEST + 86_400_000, FOLDERS[1])];
  ship('later', ids(shipped), later);
  await load(db);
  await speak('zh');
  expect(folderNames()).toEqual(['我的蓝图', '示例', 'Flower beds']);
  expect(shownFiled().slice(-2).map(([, , folder]) => folder)).toEqual(['示例', 'Flower beds']);
  expect(ids(shownBlueprints()).slice(-2)).toEqual(ids(later));
});

spec('BLUE-13', 'an example the library still holds takes the app\'s current content after an update, keeping the name, folder and place the player gave it', async () => {
  await speak('en');
  // The browser's database as `storedBackend` keeps it, its raw records within reach.
  const held = new Map<string, string>();
  const db: BlueprintBackend = {
    ...storedBackend(),
    all: async () => readStoredBlueprints([...held].map(([id, json]) => [id, JSON.parse(json) as unknown] as const)),
    put: async (r) => { held.set(r.id, JSON.stringify(r)); },
    putAll: async (records) => { for (const r of records) held.set(r.id, JSON.stringify(r)); },
    remove: async (ids) => { for (const id of ids) held.delete(id); },
  };
  await load(db);
  const [first, second, third] = shownBlueprints().filter((r) => FIRST.some((f) => f.id === r.id));
  await renameBlueprint(first!.id, 'My garden');
  await moveBlueprints([second!.id], null);
  await deleteBlueprints([third!.id]);
  const order = shownBlueprints().map((r) => r.id);
  // As a library given an earlier release's examples holds them: a body the app no longer ships under
  // the example's id, and the flag that release kept.
  const stale = JSON.parse(held.get(first!.id)!) as { body: { objects: unknown[] } };
  stale.body.objects = stale.body.objects.slice(1);
  held.set(first!.id, JSON.stringify(stale));
  mem.set('petit-planet-blueprint-examples-given', '1');

  await load(db);
  const current = decodeBlueprints(EXAMPLE_BLUEPRINTS_FILE);
  if ('error' in current) throw new Error(current.error);
  const shipped = (id: string) => current.records.find((r) => r.id === id)!.body;
  const now = (id: string) => shownBlueprints().find((r) => r.id === id)!;
  expect(now(first!.id).body).toEqual(shipped(first!.id));
  expect(now(first!.id).name).toBe('My garden');
  expect(now(second!.id).folder).toBeNull();
  expect(shownBlueprints().map((r) => r.id)).toEqual(order);
  expect(shownBlueprints().some((r) => r.id === third!.id)).toBe(false);
  // Once given the current examples, a later load reads nothing and changes nothing.
  const kept = held.get(first!.id);
  await load(db);
  expect(held.get(first!.id)).toBe(kept);
});

spec('BLUE-13', 'a folder of the name the Examples folder shows is taken, so no two folders read alike', async () => {
  await speak('en');
  await load(storedBackend());
  expect(addBlueprintFolder('Examples')).toBe('Examples 2');
  expect(await renameBlueprintFolder('Examples 2', 'Examples')).toBe('taken');
});

spec('BLUE-11', 'an export of the examples writes their names and folder as the interface language shows them', async () => {
  await speak('zh');
  await load(storedBackend());
  for (const [at, folder] of FOLDERS.entries()) {
    await exportBlueprints({ folder: blueprintFolders()[at + 1]! }, { confirmNotice: async () => true });
    const file = exported();
    expect(file.records.map((r) => r.name).sort()).toEqual(namesIn('zh', shipped.filter((r) => folderOf(r) === folder)).sort());
    expect(file.records.every((r) => r.folder === folder.zh && r.author === folder.author && !('appName' in r))).toBe(true);
    expect(String(download.downloadJSON.mock.calls.at(-1)![1])).toContain(folder.zh);

    // Brought back in the same language it lands in the folder it left, which holds them already.
    await importBlueprintFile(download.downloadJSON.mock.calls.at(-1)![0] as string);
    expect(folderNames()).toEqual(['我的蓝图', '示例', '实用地形']);
    expect(shownBlueprints()).toHaveLength(EN_NAMES.length);
  }
});

spec('BLUE-13', 'an imported file can never make its names or folder the app\'s own', async () => {
  await speak('en');
  const db = storedBackend();
  await load(db);
  await deleteBlueprints(shownBlueprints().map((r) => r.id));
  const read = decodeBlueprints(EXAMPLE_BLUEPRINTS_FILE);
  if ('error' in read) throw new Error(read.error);
  // Files copying what the library stores for its own: a folder's stored name and the mark.
  const practical = builtInFolderId({ role: 'examples', set: 'practical', name: null });
  const forged = (folder: string, record: BlueprintRecord, name: string): string => JSON.stringify({
    format: 'petitmaker.blueprint', version: 1, folder, records: [{ ...record, name, folder, appName: true }],
  });
  expect(await importBlueprintFile(forged(EXAMPLES_FOLDER, read.records[0]!, 'Not yours'))).toBe(true);
  expect(await importBlueprintFile(forged(practical, read.records.at(-1)!, 'Nor this'))).toBe(true);
  await reviewBlueprintText();
  await load(db);
  await speak('zh');
  expect(folderNames()).toEqual(['我的蓝图', '示例', '实用地形', EXAMPLES_FOLDER.trim(), practical.trim()]);
  expect(shownBlueprints().map((r) => [r.name, r.folder]).sort()).toEqual([['Nor this', practical.trim()], ['Not yours', EXAMPLES_FOLDER.trim()]]);
});

spec('BLUE-13', 'a placed example\'s selection card names it in the interface language', async () => {
  await speak('en');
  await load(storedBackend());
  const w = world();
  open(w);
  const example = shownBlueprints()[0]!;
  armBlueprint(example.id);
  placeArmedAt(w.openGround(example.body.w, example.body.h));
  expect(selectedGroupName(useEditorStore.getState())).toBe(EN_NAMES[0]);
  await speak('zh');
  expect(selectedGroupName(useEditorStore.getState())).toBe(ZH_NAMES[0]);
});

spec('BLUE-13', 'examples are ordinary blueprints: a deleted example never comes back, and the folders of examples stay', async () => {
  const db = memoryBlueprintBackend();
  let lib = await load(db);
  const pond = shownBlueprints().find((r) => r.name === 'Pond with Bridge');
  await deleteBlueprints([pond!.id]);

  lib = await load(db);
  expect(shownNames()).toEqual(EN_NAMES.filter((n) => n !== 'Pond with Bridge'));

  expect(await deleteBlueprintFolder(blueprintFolders()[1]!)).toBe(false);
  expect(await deleteBlueprintFolder(blueprintFolders()[2]!)).toBe(false);
  await deleteBlueprints(shownBlueprints().map((r) => r.id));
  lib = await load(db);
  expect(lib.records()).toEqual([]);
  expect(folderNames()).toEqual(['My Blueprints', 'Examples', 'Utility']);
});

spec('BLUE-13', 'after Settings, Local data the next load gives the examples again', async () => {
  const lib = await load(memoryBlueprintBackend());
  await deleteBlueprints(shownBlueprints().map((r) => r.id));
  expect(lib.records()).toEqual([]);

  await wipeLocalData(autosave);
  autosave.setSuspended(false);
  __resetStorageGate();
  // The wipe deleted the browser's blueprint database, so the reload reads an empty one.
  const reloaded = await load(memoryBlueprintBackend());
  expect(reloaded.folders()).toHaveLength(3);
  expect(folderNames()).toEqual(['My Blueprints', 'Examples', 'Utility']);
  expect(shownNames()).toEqual(EN_NAMES);
});

spec('BLUE-13', 'the examples never wait for the background text review', async () => {
  await load(memoryBlueprintBackend());
  await reviewBlueprintText();
  expect(reviewed.texts).toEqual([]);
  expect(shownFiled()).toEqual(filedIn('en'));
});

/** The library as the player sees it: each record's id, shown name and folder, in its order. */
const view = (): { id: string; name: string; folder: string | null }[] => shownBlueprints().map((r) => ({ id: r.id, name: r.name, folder: r.folder }));
/** The folder of the examples of `folder`'s set, renamed or not. */
const examplesFolder = (folder: ExampleFolder = FOLDERS[0]): string | undefined => blueprintFolders().find((f) => {
  const builtIn = builtInFolderOf(f);
  return builtIn?.role === 'examples' && builtIn.set === folder.set;
});

/** A player's own blueprint, `id` named `name`, filed under `folder`. */
const own = (id: string, name: string, folder: string | null, savedAt: number): BlueprintRecord => ({ ...shipped[1]!, id, name, folder, author: 'Ada', savedAt });

/** A library over `db` as a release before this one left it: given the examples `held` (and `extra`)
 *  and marked `mark` as that release marked it, holding the player's own blueprints beside them. */
async function givenBefore(db: BlueprintBackend, held: readonly string[], mark: string, extra: readonly BlueprintRecord[] = []): Promise<BlueprintLibrary> {
  ship('earlier', held, extra);
  const lib = await load(db);
  await lib.save(own('b-terrace', 'Terrace', MY_FOLDER, LATEST + 60_000));
  await lib.save(own('b-lane', 'Lane', addBlueprintFolder('Gardens'), LATEST + 120_000));
  mem.set(MARK, mark);
  shipCurrent();
  return lib;
}

// The marks earlier releases wrote: '1' before editions, then the edition's digest.
const EARLIER = [
  { held: 5, mark: '1' },
  { held: 10, mark: '1' },
  { held: 13, mark: 'c0ffee00d15ea5e0' },
  { held: 12, mark: '3180a972e4c620d5' },
] as const;

for (const { held, mark } of EARLIER) {
  spec('BLUE-13', `a library given ${held} examples by an earlier release receives every example added since, after all it holds, keeping the player's own as they were`, async () => {
    await speak('en');
    const db = storedBackend();
    // The thirteenth was retired from the file, which no longer ships it.
    const kept = ids(FIRST.slice(0, Math.min(held, FIRST.length)));
    await givenBefore(db, kept, mark, held > FIRST.length ? [another('example-retired', EXAMPLES_FIRST_JOINED - 3_600_000)] : []);
    const before = view();

    await load(db);
    expect(view().slice(0, before.length)).toEqual(before);
    const arrived = view().slice(before.length);
    expect(ids(arrived)).toEqual(ids(bySize(ADDED)));
    expect(shownFiled().slice(before.length)).toEqual(filedIn('en', ADDED));
    // An example the earlier release gave cannot be told from a deleted one, so none it lacks comes back.
    expect(view().filter((r) => FIRST.some((f) => f.id === r.id)).map((r) => r.id).sort()).toEqual([...kept].sort());
    // A folder of examples the library lacked comes after the folders it holds.
    expect(folderNames()).toEqual(['My Blueprints', 'Examples', 'Gardens', 'Utility']);
  });
}

spec('BLUE-13', 'a new library lists each folder of examples smallest first, whenever each joined', async () => {
  await load(storedBackend());
  expect(ids(shownBlueprints())).toEqual(ids(bySize(shipped)));
  for (const folder of blueprintFolders().slice(1)) {
    const areas = shownBlueprints().filter((r) => r.folder === folder).map((r) => r.body.w * r.body.h);
    expect(areas.length).toBeGreaterThan(0);
    expect(areas).toEqual([...areas].sort((a, b) => a - b));
  }
});

spec('BLUE-13', 'a deleted example never comes back, one given before the examples were added or after', async () => {
  await speak('en');
  const db = storedBackend();
  await givenBefore(db, ids(FIRST), '3180a972e4c620d5');
  await deleteBlueprints([FIRST[0]!.id]);
  await load(db);
  const added = bySize(ADDED)[3]!.id;
  await deleteBlueprints([added]);

  // A later release adds one more.
  const later = another('example-later', LATEST + 86_400_000);
  ship('later', ids(shipped), [later]);
  await load(db);
  const now = ids(shownBlueprints());
  expect(now).not.toContain(FIRST[0]!.id);
  expect(now).not.toContain(added);
  expect(now.at(-1)).toBe(later.id);
  expect(shownBlueprints().at(-1)!.folder).toBe(EXAMPLES_FOLDER);
});

spec('BLUE-13', 'a renamed example keeps its name through later releases in every language', async () => {
  await speak('en');
  const db = storedBackend();
  await givenBefore(db, ids(FIRST), '1');
  await renameBlueprint(FIRST[2]!.id, 'My garden');
  await load(db);
  const added = bySize(ADDED)[0]!.id;
  await renameBlueprint(added, 'Quiet corner');

  ship('later', ids(shipped), [another('example-later', LATEST + 86_400_000)]);
  await load(db);
  await speak('zh');
  const name = (id: string) => shownBlueprints().find((r) => r.id === id)!.name;
  expect([name(FIRST[2]!.id), name(added)]).toEqual(['My garden', 'Quiet corner']);
  await speak('en');
  expect([name(FIRST[2]!.id), name(added)]).toEqual(['My garden', 'Quiet corner']);
});

spec('BLUE-13', 'examples added later land in the Examples folder the player renamed, and no second Examples folder appears', async () => {
  await speak('en');
  const db = storedBackend();
  await givenBefore(db, ids(FIRST), '3180a972e4c620d5');
  expect(await renameBlueprintFolder(examplesFolder()!, 'Starters')).toBe('renamed');
  await load(db);
  expect(folderNames()).toEqual(['My Blueprints', 'Starters', 'Gardens', 'Utility']);
  const starters = examplesFolder()!;
  const sameSet = ADDED.filter((a) => folderOf(a) === FOLDERS[0]);
  expect(shownBlueprints().filter((r) => sameSet.some((a) => a.id === r.id)).map((r) => r.folder)).toEqual(sameSet.map(() => starters));
  await speak('zh');
  expect(folderNames()).toEqual(['我的蓝图', 'Starters', 'Gardens', '实用地形']);
});

/** The mark a build wrote once it kept the joining time and before it kept what the player removed. */
const markOf = (edition: string, joined: number): string => JSON.stringify({ edition, joined });
/** The shipped examples of `folder`, as a library given them lists them. */
const inFolder = (folder: ExampleFolder): BlueprintRecord[] => bySize(shipped.filter((r) => folderOf(r) === folder));
/** The ids the library shows under the folder of `folder`'s examples. */
const idsUnder = (folder: ExampleFolder): string[] => ids(view().filter((r) => r.folder === examplesFolder(folder)));
const OWN = ['b-terrace', 'b-lane'];
const mine = (): ReturnType<typeof view> => view().filter((r) => OWN.includes(r.id));

spec('BLUE-13', 'a library that holds none of a folder\'s examples is given that folder again on its next load, the player\'s own blueprints as they were', async () => {
  await speak('en');
  const db = storedBackend();
  // As a build before the Utility folder left it, the player's own beside the examples.
  const first = inFolder(FOLDERS[0]);
  await givenBefore(db, ids(first), markOf('earlier', Math.max(...first.map((r) => r.savedAt))));
  const own = mine();
  // The examples' records are gone from the browser's database, none of them removed through the app.
  await db.remove(ids(first));

  await load(db);
  expect(mine()).toEqual(own);
  expect(idsUnder(FOLDERS[0])).toEqual(ids(first));
  expect(idsUnder(FOLDERS[1])).toEqual(ids(inFolder(FOLDERS[1])));
  expect(folderNames()).toEqual(['My Blueprints', 'Examples', 'Gardens', 'Utility']);

  // A later load gives nothing more.
  const put = vi.spyOn(db, 'put');
  const stored = new Map(mem);
  await load(db);
  expect(put).not.toHaveBeenCalled();
  expect(new Map(mem)).toEqual(stored);
});

spec('BLUE-13', 'a library an earlier build left with an empty Examples folder beside the Utility folder it gave has the Examples back on its next load', async () => {
  await speak('en');
  const db = storedBackend();
  const first = inFolder(FOLDERS[0]);
  await givenBefore(db, ids(shipped), markOf(CURRENT, LATEST));
  const own = mine();
  await db.remove(ids(first));
  const put = vi.spyOn(db, 'put');

  await load(db);
  expect(mine()).toEqual(own);
  expect(idsUnder(FOLDERS[0])).toEqual(ids(first));
  expect(idsUnder(FOLDERS[1])).toEqual(ids(inFolder(FOLDERS[1])));
  // Nothing the library held is written again.
  expect(put.mock.calls.map(([r]) => r.id).sort()).toEqual(ids(first).sort());
});

spec('BLUE-13', 'an example the player deleted stays away while one the browser lost comes back, and an Undo makes a deleted one the library\'s again', async () => {
  await speak('en');
  const db = storedBackend();
  const lib = await load(db);
  const [deleted, lost, undone] = ids(inFolder(FOLDERS[0]));
  const again = lib.records().find((r) => r.id === undone)!;
  await deleteBlueprints([deleted!]);
  await deleteBlueprints([undone!]);
  await lib.save(again);
  await load(db);
  // Both records go behind the app's back, in a folder that still holds the rest.
  await db.remove([lost!, undone!]);

  await load(db);
  expect(ids(view())).not.toContain(deleted);
  expect(idsUnder(FOLDERS[0])).toEqual(expect.arrayContaining([lost!, undone!]));
  expect(view()).toHaveLength(shipped.length - 1);
});

spec('BLUE-13', 'a library marked before removals were kept keeps the deletions of a folder that still holds examples', async () => {
  await speak('en');
  const db = storedBackend();
  const first = inFolder(FOLDERS[0]);
  await givenBefore(db, ids(shipped), markOf(CURRENT, LATEST));
  const [deleted] = ids(first);
  await db.remove([deleted!]);

  await load(db);
  expect(idsUnder(FOLDERS[0])).toEqual(ids(first).filter((id) => id !== deleted));
  expect(view()).toHaveLength(shipped.length - 1 + OWN.length);
});

/** The browser's database as `storedBackend` keeps it, with its raw values within reach. */
function rawBackend(): { db: BlueprintBackend; held: Map<string, string> } {
  const held = new Map<string, string>();
  const db: BlueprintBackend = {
    all: async () => readStoredBlueprints([...held].map(([id, json]) => [id, JSON.parse(json) as unknown] as const)),
    put: async (r) => { held.set(r.id, JSON.stringify(r)); },
    putAll: async (records) => { for (const r of records) held.set(r.id, JSON.stringify(r)); },
    remove: async (ids) => { for (const id of ids) held.delete(id); },
    clear: async () => { held.clear(); },
  };
  return { db, held };
}
/** A value no build's reader admits, as stored under `id`. */
const unreadable = (id: string): string => JSON.stringify({ id, name: 'Kept as stored', body: null });

spec('BLUE-13', 'a folder whose examples are all stored in a form this version cannot read shows them again as this version ships them, the player\'s own and an unreadable blueprint of theirs as they were', async () => {
  await speak('en');
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { db, held } = rawBackend();
  const first = inFolder(FOLDERS[0]);
  await givenBefore(db, ids(shipped), markOf(CURRENT, LATEST));
  const own = mine();
  for (const r of first) held.set(r.id, unreadable(r.id));
  held.set('b-unread', unreadable('b-unread'));

  const lib = await load(db);
  expect(mine()).toEqual(own);
  expect(idsUnder(FOLDERS[0]).sort()).toEqual(ids(first).sort());
  expect(shownBlueprints().find((r) => r.id === first[0]!.id)!.body).toEqual(first[0]!.body);
  expect(idsUnder(FOLDERS[1])).toEqual(ids(inFolder(FOLDERS[1])));
  // What is not the app's own stays stored as it is, and the library says it cannot show it.
  expect(held.get('b-unread')).toBe(unreadable('b-unread'));
  expect(lib.unread()).toEqual({ failed: false, ids: ['b-unread'] });

  // A later load writes nothing more.
  const put = vi.spyOn(db, 'put');
  await load(db);
  expect(put).not.toHaveBeenCalled();
  logged.mockRestore();
});

spec('BLUE-13', 'one example stored in a form this version cannot read is replaced where it stood, in the folder its examples are in, and one the player deleted stays away', async () => {
  await speak('en');
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { db, held } = rawBackend();
  await load(db);
  const first = inFolder(FOLDERS[0]);
  const [deleted, broken] = [first[0]!.id, first[4]!.id];
  await deleteBlueprints([deleted]);
  await renameBlueprintFolder(examplesFolder(FOLDERS[0])!, 'Starters');
  const before = ids(view());
  held.set(broken, unreadable(broken));

  await load(db);
  expect(ids(view())).toEqual(before);
  expect(ids(view())).not.toContain(deleted);
  const back = shownBlueprints().find((r) => r.id === broken)!;
  expect(back.body).toEqual(first[4]!.body);
  expect(blueprintFolderName(back.folder!)).toBe('Starters');
  logged.mockRestore();
});

spec('BLUE-13', 'an update the browser refuses part-way leaves every example it held in place and its mark unmoved, and the next load finishes it', async () => {
  await speak('en');
  const inner = storedBackend();
  let refuse: string | null = null;
  const db: BlueprintBackend = { ...inner, put: async (r) => { if (r.id === refuse) { refuse = null; throw new Error('quota'); } await inner.put(r); } };
  // An earlier edition whose first three examples held other content.
  const first = inFolder(FOLDERS[0]);
  const stale = first.slice(0, 3).map((r) => ({ ...r, body: { ...r.body, objects: r.body.objects.slice(1) } }));
  await givenBefore(db, ids(first.slice(3)), markOf('earlier', Math.max(...first.map((r) => r.savedAt))), stale);
  const before = view();
  const mark = mem.get(MARK);
  const bodyOf = (id: string) => shownBlueprints().find((r) => r.id === id)!.body;

  refuse = stale[1]!.id;
  await expect(load(db)).rejects.toThrow('quota');
  expect(mem.get(MARK)).toBe(mark);
  expect(view().slice(0, before.length)).toEqual(before);
  expect(bodyOf(stale[0]!.id)).toEqual(first[0]!.body);
  expect(bodyOf(stale[1]!.id)).toEqual(stale[1]!.body);

  // A reload reads what the browser holds: nothing held before is gone, and the update finishes.
  await load(db);
  expect(view().slice(0, before.length)).toEqual(before);
  for (const r of first.slice(0, 3)) expect(bodyOf(r.id)).toEqual(r.body);
  expect(idsUnder(FOLDERS[1])).toEqual(ids(inFolder(FOLDERS[1])));
  expect(mem.get(MARK)).not.toBe(mark);
});

spec('BLUE-10', 'a library the browser could not read is given nothing and marks nothing, and the next load that reads it shows every blueprint as it was', async () => {
  await speak('en');
  const inner = storedBackend();
  let fails = false;
  const db: BlueprintBackend = { ...inner, all: async () => { if (fails) throw new Error('unavailable'); return inner.all(); } };
  const first = inFolder(FOLDERS[0]);
  await givenBefore(db, ids(first), markOf('earlier', Math.max(...first.map((r) => r.savedAt))));
  const before = view();
  const stored = new Map(mem);
  const put = vi.spyOn(db, 'put');

  fails = true;
  await expect(load(db)).rejects.toThrow('unavailable');
  await giveBlueprintExamples(editorLibrary());
  expect(put).not.toHaveBeenCalled();
  expect(new Map(mem)).toEqual(stored);
  expect(await written(editorLibrary().save(own('b-new', 'New', MY_FOLDER, LATEST + 180_000)))).toBe(false);
  expect(new Map(mem)).toEqual(stored);

  fails = false;
  await load(db);
  expect(view().slice(0, before.length)).toEqual(before);
  expect(idsUnder(FOLDERS[1])).toEqual(ids(inFolder(FOLDERS[1])));
});

spec('BLUE-13', 'a library given the current examples writes nothing on a later load', async () => {
  const db = storedBackend();
  await load(db);
  const put = vi.spyOn(db, 'put');
  const stored = new Map(mem);
  await load(db);
  expect(put).not.toHaveBeenCalled();
  expect(new Map(mem)).toEqual(stored);
});

spec('BLUE-13', 'a write that fails while examples arrive leaves the rest to the next load, which gives each once', async () => {
  await speak('en');
  const inner = storedBackend();
  // The browser refuses one write once: the fifth example to arrive.
  let refuse: string | null = null;
  const db: BlueprintBackend = { ...inner, put: async (r) => { if (r.id === refuse) { refuse = null; throw new Error('quota'); } await inner.put(r); } };
  await givenBefore(db, ids(FIRST), '3180a972e4c620d5');
  const before = view();

  refuse = bySize(ADDED)[4]!.id;
  await expect(load(db)).rejects.toThrow('quota');
  expect(view()).toHaveLength(before.length + 4);

  await load(db);
  expect(view().slice(0, before.length)).toEqual(before);
  expect(ids(view().slice(before.length))).toEqual(ids(bySize(ADDED)));
  expect(new Set(ids(view())).size).toBe(view().length);
});

/** One thing a player does to `lib`, the loaded library, between loads. */
async function play(rng: Rng, lib: BlueprintLibrary): Promise<void> {
  const shown = shownBlueprints();
  const some = (): string => rng.pick(shown).id;
  switch (shown.length === 0 ? 5 : rng.int(6)) {
    case 0: await deleteBlueprints([some()]); return;
    case 1: await renameBlueprint(some(), `Renamed ${rng.int(1000)}`); return;
    case 2: await moveBlueprints([some()], rng.pick([null, MY_FOLDER, examplesFolder(rng.pick(FOLDERS)) ?? null, 'Gardens'])); return;
    case 3: { const [a, b] = [some(), some()]; if (a !== b) await arrangeBlueprints([a], rng.int(2) ? { before: b } : { after: b }); return; }
    case 4: { const f = examplesFolder(rng.pick(FOLDERS)); if (f) await renameBlueprintFolder(f, `Starters ${rng.int(1000)}`); return; }
    default: await lib.save(own(`b-${rng.int(1e9)}`, `Mine ${rng.int(1000)}`, rng.pick([null, MY_FOLDER, 'Gardens']), LATEST + rng.int(1e9))); return;
  }
}

spec('BLUE-13', 'across releases cut from the shipped examples, with the player at work between loads, each example reaches a library once and a deleted one never returns', async () => {
  await speak('en');
  // Each release ships the examples that joined by its time, with its own edition.
  const times = [...new Set(shipped.map((r) => r.savedAt))].sort((a, b) => a - b);
  const release = (t: number): { edition: string; examples: BlueprintRecord[] } => ({
    edition: t === LATEST ? CURRENT : `cut-${t}`, examples: shipped.filter((r) => r.savedAt <= t),
  });
  // Twelve runs; a run reads well under 120 draws.
  await fc.assert(fc.asyncProperty(draws(120), async (tape) => {
    mem.clear();
    const rng = tapeRng(tape);
    const db = memoryBlueprintBackend();
    let lib: BlueprintLibrary;
    // Half the libraries start from a release before the mark kept a time, the rest from a cut.
    let at = rng.int(2) === 0 ? -1 : rng.int(times.length);
    // Until its first load here, a library from before removals were kept: a folder it holds no example of is given again whole.
    let before = at < 0;
    let since: number;
    const given = new Set<string>();
    if (at < 0) {
      const held = ids(FIRST.slice(0, 1 + rng.int(FIRST.length)));
      lib = await givenBefore(db, held, rng.pick(['1', '3180a972e4c620d5']));
      held.forEach((id) => given.add(id));
      since = EXAMPLES_FIRST_JOINED;
      at = times.findIndex((t) => t === EXAMPLES_FIRST_JOINED);
    } else {
      const { edition, examples } = release(times[at]!);
      ship(edition, ids(examples));
      lib = await load(db);
      ids(examples).forEach((id) => given.add(id));
      since = times[at]!;
    }
    for (let step = 0; step < 6; step++) {
      for (let n = rng.int(4); n > 0; n--) await play(rng, lib);
      at = Math.min(times.length - 1, at + rng.int(3));
      const { edition, examples } = release(times[at]!);
      const held = view();
      // A set's folder as the library holds it, or the one a set new to the library is given.
      const into = new Map(FOLDERS.map((f) => [f, examplesFolder(f) ?? builtInFolderId({ role: 'examples', set: f.set, name: null })]));
      const lostWhole = new Set(before ? FOLDERS.filter((f) => !held.some((b) => given.has(b.id) && folderOf(b) === f)) : []);
      before = false;
      const arriving = bySize(examples.filter((r) => (r.savedAt > since || lostWhole.has(folderOf(r))) && !held.some((b) => b.id === r.id)));
      ship(edition, ids(examples));
      lib = await load(db);
      const after = view();
      const where = `step ${step}`;
      expect(after.slice(0, held.length), where).toEqual(held);
      expect(ids(after.slice(held.length)), where).toEqual(ids(arriving));
      expect(after.slice(held.length).map((r) => r.folder), where).toEqual(arriving.map((r) => into.get(folderOf(r))));
      expect(ids(after).filter((id) => given.has(id) && !held.some((b) => b.id === id) && !arriving.some((a) => a.id === id)), where).toEqual([]);
      expect(new Set(ids(after)).size, where).toBe(after.length);
      ids(arriving).forEach((id) => given.add(id));
      since = Math.max(since, ...examples.map((r) => r.savedAt));
    }
  }), runs(12));
});
