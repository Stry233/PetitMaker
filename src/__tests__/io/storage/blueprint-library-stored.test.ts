// @vitest-environment jsdom
/** Libraries as earlier builds left them in a browser (`fixtures/blueprint-library/stored.json.gz`,
 *  each stored by its build's own code after one player's session) open whole on this build: every
 *  blueprint stored is shown where its build showed it, the example the player deleted stays away,
 *  the examples added since arrive, and a save, an import and a reload keep them all. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeBlueprints, MY_FOLDER, type BlueprintRecord } from '../../../io/blueprint';
import { EXAMPLE_BLUEPRINTS_FILE, EXAMPLES_FIRST_JOINED } from '../../../config/blueprints';
import { giveBlueprintExamples } from '../../../editor/editing/blueprint/examples';

const mem = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
  get length() { return mem.size; },
});
vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} });

// The page-wide library reads and writes through the platform store; a map stands in for IndexedDB,
// keeping a clone of each value as the browser does.
const store = new Map<string, unknown>();
vi.mock('../../../platform/storage/blueprint-db', () => ({
  readBlueprintDb: async () => [...store].map(([id, v]) => [id, structuredClone(v)] as const),
  writeBlueprintDb: async (id: string, v: unknown) => { store.set(id, structuredClone(v)); },
  writeBlueprintsDb: async (values: readonly (readonly [string, unknown])[]) => { for (const [id, v] of values) store.set(id, structuredClone(v)); },
  removeBlueprintDb: async (ids: readonly string[]) => { for (const id of ids) store.delete(id); },
  deleteBlueprintDb: async () => { store.clear(); return 'deleted'; },
}));

interface StoredLibrary {
  name: string;
  published: boolean;
  records: [id: string, value: number][];
  prefs: Record<string, string>;
  shown: { ids: string[]; folderOf: Record<string, string | null>; folders: string[] };
  deleted: string[];
}
const FIXTURE = JSON.parse(gunzipSync(readFileSync(join(__dirname, '..', '..', 'fixtures', 'blueprint-library', 'stored.json.gz'))).toString('utf8')) as {
  values: unknown[];
  libraries: StoredLibrary[];
};

const shipped: readonly BlueprintRecord[] = (() => {
  const read = decodeBlueprints(EXAMPLE_BLUEPRINTS_FILE);
  if ('error' in read) throw new Error(read.error);
  return read.records;
})();

/** When the latest example a library's mark says it was given joined. */
function givenUntil(prefs: Record<string, string>): number {
  const mark = prefs['petit-planet-blueprint-examples-given'] ?? '';
  const joined = mark.startsWith('{') ? (JSON.parse(mark) as { joined?: unknown }).joined : undefined;
  return typeof joined === 'number' ? joined : EXAMPLES_FIRST_JOINED;
}

/** A page load: the library read afresh, then what the app gives it. */
async function open() {
  const { blueprintLibrary } = await import('../../../io/storage/blueprint-library');
  await blueprintLibrary.load();
  await giveBlueprintExamples(blueprintLibrary);
  return blueprintLibrary;
}

const blueprint = (id: string, name: string): BlueprintRecord => ({
  id, name, folder: null, author: 'Ann', origin: null, savedAt: 1798000000000, appVersion: '9.9.9',
  body: { w: 1, h: 1, cells: [null, null, null, null], objects: [] }, thumbs: { flat: '', lifted: '' },
});

beforeEach(() => { mem.clear(); store.clear(); });

describe('a library an earlier build stored', () => {
  it('holds every release that kept a library and the development builds that changed what it stores', () => {
    expect(FIXTURE.libraries.filter((l) => l.published).map((l) => l.name)).toEqual(['2.1.1178', '2.1.1185', '2.2.1053', '2.2.1219', '2.3.568', '2.3.584', '2.3.622']);
    expect(FIXTURE.libraries.filter((l) => !l.published).length).toBeGreaterThanOrEqual(8);
  });

  it.each(FIXTURE.libraries)('[BLUE-10] of $name opens with every blueprint and keeps them through a save, an import and a reload', async (stored) => {
    const errors = vi.spyOn(console, 'error');
    for (const [id, value] of stored.records) store.set(id, structuredClone(FIXTURE.values[value]));
    for (const [key, text] of Object.entries(stored.prefs)) mem.set(key, text);
    const storedIds = stored.records.map(([id]) => id);

    let library = await open();
    const ids = (): string[] => library.records().map((r) => r.id);
    expect(library.unread()).toEqual({ failed: false, ids: [] });
    // Every blueprint its build showed stands in the same order and folder.
    expect(ids().filter((id) => stored.shown.ids.includes(id))).toEqual(stored.shown.ids);
    expect(Object.fromEntries(library.records().filter((r) => stored.shown.ids.includes(r.id)).map((r) => [r.id, r.folder]))).toEqual(stored.shown.folderOf);
    expect(library.folders()).toEqual(expect.arrayContaining(stored.shown.folders));
    // The examples added since arrive, and the one the player deleted stays away.
    const since = givenUntil(stored.prefs);
    const arriving = shipped.filter((r) => r.savedAt > since && !storedIds.includes(r.id)).map((r) => r.id);
    expect(ids().filter((id) => !storedIds.includes(id)).sort()).toEqual([...arriving].sort());
    expect(stored.deleted.length).toBe(1);
    expect(ids()).not.toContain(stored.deleted[0]);
    // The player's own blueprints are stored as they were, pictures and all.
    for (const [id, value] of stored.records) if (!shipped.some((r) => r.id === id)) expect(store.get(id)).toEqual(FIXTURE.values[value]);

    const before = ids();
    await library.save({ ...blueprint('new-save', 'Saved now'), folder: MY_FOLDER });
    expect(await library.importRecords([blueprint('new-import', 'Imported now')], null)).toMatchObject({ added: 1 });
    await library.rename(before[0]!, 'Renamed now');
    await library.move([before[1]!], MY_FOLDER);

    library = await open();
    expect(library.unread()).toEqual({ failed: false, ids: [] });
    expect(ids().sort()).toEqual([...before, 'new-save', 'new-import'].sort());
    expect(ids().filter((id) => before.includes(id))).toEqual(before);
    expect(library.records().find((r) => r.id === before[0])!.name).toBe('Renamed now');
    expect([...store.keys()].sort()).toEqual(ids().sort());
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
