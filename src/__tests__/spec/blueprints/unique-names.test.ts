// @vitest-environment jsdom
/** No two blueprints of the library take one name: a saved or imported blueprint whose name the
 *  library shows already is numbered, a rename to such a name is refused, and a library that already
 *  holds two of one name keeps them as they are. */
import { beforeEach, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { runCommand } from '../../../editor/commands/run';
import { importBlueprintFile, renameBlueprintFolder, saveBlueprint } from '../../../editor/editing/blueprint';
import { createBlueprintLibrary, memoryBlueprintBackend } from '../../../io/storage/blueprint-library';
import { encodeBlueprints, type BlueprintRecord } from '../../../io/blueprint';
import { useEditorStore } from '../../../state/store';
import { blueprintEditor, open, scene } from './_blueprints';

vi.mock('../../../pipelines/moderation/text/run/reviewer', async (original) => ({
  ...(await original<typeof import('../../../pipelines/moderation/text/run/reviewer')>()),
  reviewText: vi.fn(async () => ({ allowed: true })),
}));

const editor = blueprintEditor();

const BODY: BlueprintRecord['body'] = { w: 1, h: 1, cells: [null, null, null, null], objects: [] };
const OTHER_BODY: BlueprintRecord['body'] = { w: 2, h: 1, cells: [null, null, null, null, null, null], objects: [] };
const record = (id: string, name: string, folder: string | null, savedAt: number, body = BODY): BlueprintRecord => ({
  id, name, folder, author: null, origin: null, savedAt, appVersion: 'x', body, thumbs: { flat: '', lifted: '' },
});
const names = (): string[] => editor.lib().records().map((r) => r.name);

beforeEach(async () => {
  useEditorStore.setState({ locale: 'en' });
  await editor.lib().save(record('a', 'Harbour', 'Docks', 4));
  await editor.lib().save(record('b', 'Pier', 'Docks', 3));
});

spec('BLUE-10', 'a rename to a name another blueprint shows is refused and changes nothing', async () => {
  expect(await runCommand('blueprints.rename', { blueprint: 'b', name: 'Harbour' })).toMatchObject({ ok: false });
  expect(await runCommand('blueprints.rename', { blueprint: 'b', name: '  Harbour ' })).toMatchObject({ ok: false });
  expect(names()).toEqual(['Harbour', 'Pier']);
  expect(await runCommand('blueprints.rename', { blueprint: 'b', name: 'Harbour 2' })).toMatchObject({ ok: true });
  expect(names()).toEqual(['Harbour', 'Harbour 2']);
});

spec('BLUE-10', 'an imported blueprint whose name the library shows is numbered, counting past the numbers taken', async () => {
  await importBlueprintFile(encodeBlueprints([record('x', 'Harbour', null, 2, OTHER_BODY)]));
  expect(names().sort()).toEqual(['Harbour', 'Harbour 2', 'Pier']);
  await importBlueprintFile(encodeBlueprints([
    record('y', 'Harbour', null, 1, OTHER_BODY), record('z', 'Harbour', null, 0, OTHER_BODY),
  ]));
  expect(names().sort()).toEqual(['Harbour', 'Harbour 2', 'Harbour 3', 'Harbour 4', 'Pier']);
});

spec('BLUE-10', 'a blueprint saved under a name the library holds is numbered', async () => {
  const { w, frame } = scene();
  open(w);
  const saved = async (name: string) => saveBlueprint({ frame, name, author: null, folder: null });
  const first = await saved('Barn');
  const second = await saved('Barn');
  const third = await saved('Barn 2');
  expect([first, second, third].map((r) => (typeof r === 'string' ? r : r.name))).toEqual(['Barn', 'Barn 2', 'Barn 3']);
});

spec('BLUE-10', 'a library that already holds two blueprints of one name loads them unchanged', async () => {
  const backend = memoryBlueprintBackend();
  await backend.put(record('p', 'Twin', null, 2));
  await backend.put(record('q', 'Twin', null, 1));
  const lib = createBlueprintLibrary(backend);
  await lib.load();
  expect(lib.records().map((r) => r.name)).toEqual(['Twin', 'Twin']);
});

spec('BLUE-10', 'a folder renamed to a name another folder shows is refused', async () => {
  expect(await renameBlueprintFolder('Docks', 'Docks')).not.toBe('renamed');
  editor.lib().addFolder('Gardens');
  expect(await renameBlueprintFolder('Gardens', 'Docks')).toBe('taken');
});
