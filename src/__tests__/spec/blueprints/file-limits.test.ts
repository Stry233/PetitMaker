// @vitest-environment jsdom
/** Every blueprint file the app writes is one its own import opens: an export past what a file may hold,
 *  in blueprints or in bytes, writes nothing and says why. */
import { beforeEach, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { exportBlueprints, importBlueprintFile } from '../../../editor/editing/blueprint';
import { decodeBlueprints, type BlueprintRecord } from '../../../io/blueprint';
import { BLUEPRINT_FILE_MAX_RECORDS } from '../../../io/blueprint/format';
import { MAX_IMPORT_BYTES } from '../../../io/save/admission/limits';
import { translate } from '../../../i18n/context';
import { BLUEPRINT_MAX_SIDE } from '../../../tools/blueprint';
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

const SMALL: BlueprintRecord['body'] = { w: 1, h: 1, cells: [null, null, null, null], objects: [] };
/** The largest frame with an object on every cell: a body whose file grows most when pretty-printed,
 *  an object taking a line for each of its fields. */
const LARGEST: BlueprintRecord['body'] = {
  w: BLUEPRINT_MAX_SIDE, h: BLUEPRINT_MAX_SIDE, cells: Array.from({ length: (BLUEPRINT_MAX_SIDE + 1) ** 2 }, () => null),
  objects: Array.from({ length: BLUEPRINT_MAX_SIDE ** 2 }, (_, i) => ({
    catalogId: 'an-item-no-catalog-holds', x: i % BLUEPRINT_MAX_SIDE, y: Math.floor(i / BLUEPRINT_MAX_SIDE), rotation: 0 as const, rise: 0,
  })),
};
const record = (i: number, body: BlueprintRecord['body']): BlueprintRecord => ({
  id: `bp-${i}`, name: `Plot ${i}`, folder: null, author: 'Ann', origin: null, savedAt: i + 1, appVersion: 'x', body, thumbs: { flat: '', lifted: '' },
});

/** Fills the library with `count` blueprints of `body` and gives their ids. */
async function library(count: number, body: BlueprintRecord['body']): Promise<string[]> {
  for (let i = 0; i < count; i++) await editor.lib().save(record(i, body));
  return editor.lib().records().map((r) => r.id);
}

const bytesOf = (text: string): number => new Blob([text]).size;

beforeEach(() => {
  download.downloadJSON.mockReset();
  useEditorStore.setState({ locale: 'en' });
});

spec('BLUE-11', 'a file holds as many blueprints as an import takes, and an export of more writes nothing and says how many fit', async () => {
  const ids = await library(BLUEPRINT_FILE_MAX_RECORDS + 1, SMALL);
  const asked = vi.fn(async () => true);
  expect(await exportBlueprints(ids, { confirmNotice: asked })).toEqual({ refused: 'too-many' });
  expect(download.downloadJSON).not.toHaveBeenCalled();
  expect(asked).not.toHaveBeenCalled();
  expect(editor.toasts()).toEqual([translate('blueprint.export_too_many', { max: BLUEPRINT_FILE_MAX_RECORDS })]);

  expect(await exportBlueprints(ids.slice(1), { confirmNotice: asked })).toEqual({ exported: BLUEPRINT_FILE_MAX_RECORDS });
  const text = download.downloadJSON.mock.calls[0]![0] as string;
  const read = decodeBlueprints(text);
  expect('error' in read ? read.error : read.records.length).toBe(BLUEPRINT_FILE_MAX_RECORDS);
});

spec('BLUE-11', 'a file is measured as it is written: blueprints that fit one file compact are refused pretty-printed past the import limit', async () => {
  // Fifty of them past 32 MiB pretty-printed and within it compact, scaled to the limit.
  const ids = await library(Math.round(50 * MAX_IMPORT_BYTES / (32 * 1024 * 1024)), LARGEST);
  const asked = vi.fn(async () => true);
  const whole = { authors: true, folders: true, pictures: true };
  expect(await exportBlueprints(ids, { confirmNotice: asked }, { ...whole, pretty: true })).toEqual({ refused: 'too-large' });
  expect(download.downloadJSON).not.toHaveBeenCalled();
  expect(asked).not.toHaveBeenCalled();
  expect(editor.toasts()).toEqual([translate('blueprint.export_too_large', { size: MAX_IMPORT_BYTES / (1024 * 1024) })]);

  expect(await exportBlueprints(ids, { confirmNotice: asked }, { ...whole, pretty: false })).toEqual({ exported: ids.length });
  const text = download.downloadJSON.mock.calls[0]![0] as string;
  expect(bytesOf(text)).toBeLessThanOrEqual(MAX_IMPORT_BYTES);
  await editor.lib().remove(ids);
  expect(await importBlueprintFile(text)).toBe(true);
  expect(editor.lib().records()).toHaveLength(ids.length);
});
