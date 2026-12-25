// @vitest-environment jsdom
/**
 * A share press on blueprints saves no zip of share images its own import would refuse: more images
 * than a zip may hold are refused with the reason, before the notice. The images' painter is stood in
 * for by one that gives each blueprint an image of one byte, since only their number is under test.
 */
import { beforeEach, expect, vi } from 'vitest';

vi.mock('../../../io/export/run/blueprint-image', async (original) => {
  const real = await original<typeof import('../../../io/export/run/blueprint-image')>();
  return {
    ...real,
    renderBlueprintImages: vi.fn(async (request: Parameters<typeof real.renderBlueprintImages>[0]) => ({
      images: request.records.map((r, index) => ({
        blob: new Blob([new Uint8Array([1])], { type: 'image/png' }), width: 1, height: 1, index,
        records: [r], carriesCode: request.options.preset === 'share', omitted: [],
      })),
      missing: [],
    })),
  };
});
const download = vi.hoisted(() => ({ downloadBlob: vi.fn() }));
vi.mock('../../../io/export/download', async (original) => ({
  ...(await original<typeof import('../../../io/export/download')>()),
  downloadBlob: download.downloadBlob,
}));
// The picture check is not under test: every top view passes.
vi.mock('../../../editor/review/map-review', async (original) => ({
  ...(await original<typeof import('../../../editor/review/map-review')>()), reviewPictures: vi.fn(async () => ({ status: 'clear' })),
}));

import { spec } from '../../_support/spec';
import { BLUEPRINT_FILE_MAX_RECORDS, type BlueprintRecord } from '../../../io/blueprint';
import { readArchive } from '../../../io/import/archive';
import { DEFAULT_BLUEPRINT_IMAGE_OPTIONS } from '../../../io/export/types';
import { exportBlueprintImages } from '../../../editor/export/blueprint-image-export';
import { translate } from '../../../i18n/context';
import { blueprintEditor, open, scene } from './_blueprints';

const editor = blueprintEditor();
const BODY: BlueprintRecord['body'] = { w: 1, h: 1, cells: [null, null, null, null], objects: [] };

beforeEach(() => {
  download.downloadBlob.mockReset();
  open(scene().w);
});

/** A press sharing the blueprints `ids` as images. */
function press(ids: readonly string[], preset: 'share' | 'plain' = 'share') {
  const confirmNotice = vi.fn(async () => true);
  const hooks = { signal: new AbortController().signal, checkText: async () => ({ allowed: true as const }), confirmNotice };
  const options = { ...DEFAULT_BLUEPRINT_IMAGE_OPTIONS, preset };
  return { confirmNotice, outcome: exportBlueprintImages({ which: ids, options, site: 'https://example.test' }, hooks) };
}

spec('BLUE-11', 'a zip holds as many share images as its import takes, and a share of more saves nothing and says how many fit', async () => {
  for (let i = 0; i <= BLUEPRINT_FILE_MAX_RECORDS; i++) {
    await editor.lib().save({
      id: `bp-${i}`, name: `Plot ${i}`, folder: null, author: 'Ann', origin: null, savedAt: i + 1, appVersion: 'x', body: BODY,
      thumbs: { flat: '', lifted: '' },
    });
  }
  const ids = editor.lib().records().map((r) => r.id);

  const over = press(ids);
  expect(await over.outcome).toEqual({ status: 'failed' });
  expect(over.confirmNotice).not.toHaveBeenCalled();
  expect(download.downloadBlob).not.toHaveBeenCalled();
  expect(editor.toasts()).toEqual([translate('blueprint.share_zip_too_many', { max: BLUEPRINT_FILE_MAX_RECORDS })]);

  const fits = press(ids.slice(1));
  expect(await fits.outcome).toEqual({ status: 'done', images: BLUEPRINT_FILE_MAX_RECORDS, blueprints: BLUEPRINT_FILE_MAX_RECORDS });
  const read = await readArchive(download.downloadBlob.mock.calls[0]![0] as Blob);
  expect('pictures' in read ? read.pictures.length : read.refusal).toBe(BLUEPRINT_FILE_MAX_RECORDS);

  // Images without a code are never imported, so nothing bounds how many a zip holds.
  download.downloadBlob.mockReset();
  expect(await press(ids, 'plain').outcome).toEqual({ status: 'done', images: ids.length, blueprints: ids.length });
  expect(download.downloadBlob).toHaveBeenCalledOnce();
});
