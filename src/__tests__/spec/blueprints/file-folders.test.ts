// @vitest-environment jsdom
/** A file of several blueprints carries each one's folder, so importing it recreates those folders; a
 *  file of one, or a blueprint in no folder, carries none and lands in its author's folder; an older
 *  file with one folder for the whole file still lands as it did. */
import { beforeEach, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import {
  blueprintFileSizes, blueprintFolderName, exportBlueprints, importBlueprintFile, shownBlueprints, type BlueprintScope,
} from '../../../editor/editing/blueprint';
import { TerrainType } from '../../../core/model/types';
import { reviewBlueprintText } from '../../../editor/review/edition-review';
import { __resetBackgroundReviews } from '../../../pipelines/moderation/text/run/background-review';
import { BLUEPRINT_NAME_MAX, builtInFolderId, encodeBlueprints, type BlueprintRecord } from '../../../io/blueprint';
import { useEditorStore } from '../../../state/store';
import { blueprintEditor } from './_blueprints';

vi.mock('../../../pipelines/moderation/text/run/reviewer', async (original) => ({
  ...(await original<typeof import('../../../pipelines/moderation/text/run/reviewer')>()),
  reviewText: vi.fn(async () => ({ allowed: true })),
}));

const download = vi.hoisted(() => ({ downloadJSON: vi.fn() }));
vi.mock('../../../io/export/download', async (original) => ({
  ...(await original<typeof import('../../../io/export/download')>()),
  downloadJSON: download.downloadJSON,
}));

const editor = blueprintEditor();

/** The export notice, accepted. */
const ACCEPTED = { confirmNotice: async () => true };

const BODY: BlueprintRecord['body'] = { w: 1, h: 1, cells: [null, null, null, null], objects: [] };
const record = (id: string, name: string, folder: string | null, savedAt: number): BlueprintRecord => ({
  id, name, folder, author: 'Ann', origin: null, savedAt, appVersion: 'x', body: BODY, thumbs: { flat: '', lifted: '' },
});

beforeEach(async () => {
  __resetBackgroundReviews();
  download.downloadJSON.mockReset();
  useEditorStore.setState({ locale: 'en' });
  await editor.lib().save(record('a', 'Harbour', 'Docks', 4));
  await editor.lib().save(record('b', 'Garden corner', 'Gardens', 3));
  await editor.lib().save(record('c', 'Market street', null, 2));
  await editor.lib().save(record('d', 'Pier', 'Docks', 1));
});

/** The last file exported: each record's name and folder. */
function exported(): { text: string; records: [string, unknown][] } {
  const text = download.downloadJSON.mock.calls.at(-1)![0] as string;
  const file = JSON.parse(text) as { records: { name: string; folder?: unknown }[] };
  return { text, records: file.records.map((r) => [r.name, r.folder ?? null]) };
}

/** Empties the library, as another browser's would be, with `open` the folder open in it. */
async function anotherBrowser(open: string | null = null): Promise<void> {
  await editor.lib().remove(editor.lib().records().map((r) => r.id));
  for (const f of editor.lib().folders()) await editor.lib().removeFolder(f);
  if (open !== null) editor.lib().addFolder(open);
  useEditorStore.getState().setBlueprintUi({ folder: open, selected: [] });
}

const filed = (): [string, string | null][] => shownBlueprints().map((r) => [r.name, r.folder === null ? null : blueprintFolderName(r.folder)]);

spec('BLUE-11', 'a file of one blueprint carries no folder, and one of several, a selection, a folder or the whole library, each blueprint\'s', async () => {
  await exportBlueprints(['a'], ACCEPTED);
  expect(exported().records).toEqual([['Harbour', null]]);
  await exportBlueprints(['a', 'b', 'c'], ACCEPTED);
  expect(exported().records).toEqual([['Harbour', 'Docks'], ['Garden corner', 'Gardens'], ['Market street', null]]);
  await exportBlueprints({ folder: 'Docks' }, ACCEPTED);
  expect(exported().records).toEqual([['Harbour', 'Docks'], ['Pier', 'Docks']]);
  await exportBlueprints(['a', 'b', 'c', 'd'], ACCEPTED);
  expect(exported().records).toEqual([['Harbour', 'Docks'], ['Garden corner', 'Gardens'], ['Market street', null], ['Pier', 'Docks']]);
});

spec('BLUE-11', 'a file without its authors names none in a folder either, and keeps the folders the player named, the anonymous folder and Adapted from', async () => {
  const bos = builtInFolderId({ role: 'author', author: 'Bo' });
  const anonymous = builtInFolderId({ role: 'author', author: null });
  await editor.lib().save({ ...record('e', 'Terrace', bos, 8), author: 'Bo' });
  await editor.lib().save({ ...record('f', 'Pond', bos, 7), author: 'Cy', origin: 'Dee' });
  await editor.lib().save({ ...record('g', 'Lane', anonymous, 6), author: null });
  const ids = ['e', 'f', 'g', 'a'];
  const named = (): unknown[][] => (JSON.parse(exported().text) as { records: Record<string, unknown>[] }).records
    .map((r) => [r.name, r.author, r.folder, r.origin]);

  await exportBlueprints(ids, ACCEPTED);
  const bosName = blueprintFolderName(bos);
  const anonymousName = blueprintFolderName(anonymous);
  expect(named()).toEqual([['Terrace', 'Bo', bosName, null], ['Pond', 'Cy', bosName, 'Dee'], ['Lane', null, anonymousName, null], ['Harbour', 'Ann', 'Docks', null]]);

  await exportBlueprints(ids, ACCEPTED, { authors: false, folders: true, pictures: true, pretty: false });
  expect(named()).toEqual([['Terrace', null, null, null], ['Pond', null, null, 'Dee'], ['Lane', null, anonymousName, null], ['Harbour', null, 'Docks', null]]);
  expect(exported().text).not.toContain('Bo');

  // The author's folder shared whole is named after the author, in the file's name too.
  await exportBlueprints({ folder: bos }, ACCEPTED);
  expect(download.downloadJSON.mock.calls.at(-1)![1]).toContain('Bo');
  await exportBlueprints({ folder: bos }, ACCEPTED, { authors: false, folders: true, pictures: true, pretty: false });
  expect(download.downloadJSON.mock.calls.at(-1)![1]).not.toContain('Bo');
  expect(exported().text).not.toContain('Bo');
});

spec('BLUE-11', 'the size the file panel gives for any switches is the size of the file they write, and its rows add up to it', async () => {
  const framing = { template: 'meadow', at: { x: 3, y: 4 }, flat: { x: 2, y: 3, width: 8, height: 4.7 }, lifted: { az: 140, el: 30, dist: 0.2 } };
  const terrain: BlueprintRecord['body'] = {
    w: 1, h: 1, cells: [{ type: TerrainType.Mountain, rise: 1 }, null, { type: TerrainType.Water, rise: 0 }, null],
    objects: [{ catalogId: 'path-blue-board', x: 0, y: 0, rotation: 0, rise: 0 }],
  };
  await editor.lib().save({ ...record('e', '海边小屋 🏡', builtInFolderId({ role: 'author', author: 'Zoë' }), 8), author: 'Zoë', body: terrain, framing });
  await editor.lib().save({ ...record('f', 'Étang', 'ที่จอดเรือ', 7), author: null, origin: '아라', framing });
  await editor.lib().save({ ...record('g', 'Lane', builtInFolderId({ role: 'author', author: null }), 6), author: 'B' });
  const scopes: BlueprintScope[] = [['e', 'f', 'g', 'a', 'c'], ['f'], { folder: 'Docks' }];
  const parts = ['authors', 'folders', 'pictures'] as const;
  const onOff = [false, true];
  for (const which of scopes) {
    const sizes = blueprintFileSizes(which);
    for (const authors of onOff) for (const folders of onOff) for (const pictures of onOff) for (const pretty of onOff) {
      const choices = { authors, folders, pictures, pretty };
      const shown = sizes(choices);
      await exportBlueprints(which, ACCEPTED, choices);
      const written = new Blob([exported().text]).size;
      expect({ which, choices, total: shown.total }).toEqual({ which, choices, total: written });
      expect(shown.core + parts.reduce((sum, part) => sum + (choices[part] ? shown[part] : 0), 0)).toBe(written);
    }
  }
});

spec('BLUE-11', 'an export writes no file unless its notice was accepted, whoever asks for it', async () => {
  const asked = vi.fn(async () => false);
  expect(await exportBlueprints(['a'], { confirmNotice: asked })).toBe('declined');
  expect(await exportBlueprints({ folder: 'Docks' }, { confirmNotice: asked })).toBe('declined');
  expect(asked).toHaveBeenCalledTimes(2);
  expect(download.downloadJSON).not.toHaveBeenCalled();
  // Nothing to export asks nothing.
  expect(await exportBlueprints(['missing'], { confirmNotice: asked })).toBe('none');
  expect(asked).toHaveBeenCalledTimes(2);
  expect(await exportBlueprints(['a'], ACCEPTED)).toEqual({ exported: 1 });
  expect(download.downloadJSON).toHaveBeenCalledOnce();
});

spec('BLUE-11', 'importing a file recreates its blueprints\' folders, and one in none lands in its author\'s folder, not the folder open', async () => {
  await exportBlueprints(['a', 'b', 'c', 'd'], ACCEPTED);
  const { text } = exported();
  await anotherBrowser('Paths');
  expect(await importBlueprintFile(text)).toBe(true);
  await reviewBlueprintText();
  expect([...editor.lib().folders().map(blueprintFolderName)].sort()).toEqual(["Ann's Blueprints", 'Docks', 'Gardens', 'Paths']);
  expect(filed()).toEqual([['Harbour', 'Docks'], ['Garden corner', 'Gardens'], ['Market street', "Ann's Blueprints"], ['Pier', 'Docks']]);
  // Landing in several folders, it opens on All.
  expect(useEditorStore.getState().blueprint.folder).toBeNull();
});

spec('BLUE-11', 'a folder name a file writes longer than a name may be lands as one folder under the name cut to length', async () => {
  await anotherBrowser();
  const long = 'Docks by the old harbour wall, east side, upper quay and lower quay';
  await importBlueprintFile(encodeBlueprints([record('x', 'Barn', long, 2), record('y', 'Silo', long, 1)]));
  await importBlueprintFile(encodeBlueprints([record('z', 'Well', long, 3), record('w', 'Mill', null, 1)]));
  await reviewBlueprintText();
  const cut = long.slice(0, BLUEPRINT_NAME_MAX).trim();
  expect([...editor.lib().folders().map(blueprintFolderName)].sort()).toEqual(["Ann's Blueprints", cut].sort());
  expect(filed().filter(([, folder]) => folder === cut).map(([name]) => name).sort()).toEqual(['Barn', 'Silo', 'Well']);
});

spec('BLUE-11', 'an older file with one folder for the whole file still lands there, and one without in the folder open', async () => {
  await anotherBrowser('Paths');
  const older = (folder: string | undefined, records: BlueprintRecord[]): string => JSON.stringify({
    format: 'petitmaker.blueprint', version: 1, ...(folder !== undefined ? { folder } : {}), records,
  });
  await importBlueprintFile(older(undefined, [record('z', 'Well', 'Old', 3)]));
  await importBlueprintFile(older('Farm', [record('x', 'Barn', 'Old', 2), record('y', 'Silo', null, 1)]));
  await reviewBlueprintText();
  expect([...editor.lib().folders()].sort()).toEqual(['Farm', 'Paths']);
  expect(filed()).toEqual([['Barn', 'Farm'], ['Silo', 'Farm'], ['Well', 'Paths']]);
});
