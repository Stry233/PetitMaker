// @vitest-environment jsdom
/**
 * A share press on blueprints saves one PNG, or one zip of every image's PNG in image order, after one
 * export notice, and each picture reads back as its own blueprints. jsdom paints no canvas, so the
 * images' painter is stood in for by one that writes each image's real code band as a PNG; the split,
 * the layout and the code are the export's own.
 */
import { beforeEach, describe, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';

vi.mock('../../../io/export/run/blueprint-image', async (original) => {
  const real = await original<typeof import('../../../io/export/run/blueprint-image')>();
  const { encodePng } = await import('../../_support/png-raster');
  return {
    ...real,
    renderBlueprintImages: vi.fn(async (request: Parameters<typeof real.renderBlueprintImages>[0]) => {
      const parts = request.split?.parts ?? (await real.blueprintImageSplit(request.records, request.options, request.meta, request.template)).parts;
      const images = await Promise.all(parts.map(async (part, i) => {
        const glyph = real.blueprintImageCode(part, real.blueprintImageComposition(part, request.options, request.template, i, parts.length))!;
        const png = await encodePng({ width: glyph.width, height: glyph.height, data: glyph.rgba });
        return {
          blob: new Blob([new Uint8Array(png)], { type: 'image/png' }), width: glyph.width, height: glyph.height, index: i,
          records: part.records, carriesCode: true, omitted: part.omitted,
        };
      }));
      return { images, missing: [] };
    }),
  };
});
const download = vi.hoisted(() => ({ downloadBlob: vi.fn() }));
vi.mock('../../../io/export/download', async (original) => ({
  ...(await original<typeof import('../../../io/export/download')>()),
  downloadBlob: download.downloadBlob,
}));

import { spec } from '../../_support/spec';
import { importFromBytes } from '../../_support/png-raster';
import { decodeBlueprints, type BlueprintRecord } from '../../../io/blueprint';
import { readArchive } from '../../../io/import/archive';
import { readBlob } from '../../../io/save/admission/read-blob';
import { DEFAULT_BLUEPRINT_IMAGE_OPTIONS } from '../../../io/export/types';
import { exportReviewParts, openingExportOptions } from '../../../editor/export/picture/image-export';
import {
  exportBlueprintImages, type BlueprintScope,
} from '../../../editor/export/blueprint-image-export';
import { heldWords } from '../../../editor/review/held-words';
import { reviewText, type TextPart } from '../../../pipelines/moderation';
import { blueprintEditor, open, scene } from './_blueprints';

const editor = blueprintEditor();
const SITE = 'https://example.test';
/** A website, which the text check refuses wherever it is written. */
const REFUSED = 'willow-garden-north.example.com';

const examples = (() => {
  const file = decodeBlueprints(readFileSync('src/config/blueprints/examples.json', 'utf8'));
  if ('error' in file) throw new Error(file.error);
  return file.records;
})();

/** Example blueprint `i`'s body under a name and folder of the player's own. */
const record = (i: number, folder: string | null = 'Docks'): BlueprintRecord => ({
  ...examples[i % examples.length]!, id: `bp-${i}`, name: `Plot ${i}`, folder, author: 'Ann', origin: null,
  savedAt: 1_796_601_600_000 + i, unreviewed: undefined, appName: undefined,
});

/** The real text check. */
const checkText = (parts: TextPart[]) => reviewText(parts, new AbortController().signal, () => undefined);

function hooks(accept = true) {
  return { signal: new AbortController().signal, checkText, confirmNotice: vi.fn(async () => accept) };
}

const press = (which: BlueprintScope, accept = true) => {
  const h = hooks(accept);
  return { h, outcome: exportBlueprintImages({ which, options: DEFAULT_BLUEPRINT_IMAGE_OPTIONS, site: SITE }, h) };
};

/** What was downloaded: each file's name and blob. */
const downloads = (): { name: string; blob: Blob }[] => download.downloadBlob.mock.calls.map(([blob, name]) => ({ blob: blob as Blob, name: name as string }));

/** The ids of the blueprints a PNG reads back as, through the share import. */
async function readsBack(blob: Blob): Promise<string[]> {
  const read = await importFromBytes(new Uint8Array(await readBlob(blob, 'bytes')));
  if (!read.ok || read.kind !== 'blueprints') throw new Error('the picture did not read back as blueprints');
  return read.file.records.map((r) => r.id);
}

beforeEach(async () => {
  download.downloadBlob.mockReset();
  open(scene().w);
  for (let i = 0; i < 7; i++) await editor.lib().save(record(i));
});

describe('a blueprint share press', () => {
  spec('BLUE-11', 'downloads nothing before its one notice is accepted, and nothing when it is declined', async () => {
    const { h, outcome } = press(['bp-0', 'bp-1', 'bp-2', 'bp-3', 'bp-4', 'bp-5', 'bp-6'], false);
    expect(await outcome).toEqual({ status: 'stopped' });
    expect(h.confirmNotice).toHaveBeenCalledOnce();
    expect(download.downloadBlob).not.toHaveBeenCalled();
    expect(editor.toasts()).toEqual([]);
  });

  spec('BLUE-11', 'saves one blueprint as one PNG that reads back as that blueprint', async () => {
    const { h, outcome } = press(['bp-3']);
    expect(await outcome).toEqual({ status: 'done', images: 1, blueprints: 1 });
    expect(h.confirmNotice).toHaveBeenCalledWith(true);
    const [file, ...more] = downloads();
    expect(more).toEqual([]);
    expect(file!.name).toBe('petitmaker-Plot-3.png');
    expect(await readsBack(file!.blob)).toEqual(['bp-3']);
    expect(editor.toasts()).toHaveLength(1);
  });

  spec('BLUE-11', 'saves seven blueprints as one zip of two PNGs whose name order is image order, each reading back as its own', async () => {
    const shown = ['bp-6', 'bp-0', 'bp-5', 'bp-1', 'bp-4', 'bp-2', 'bp-3'];
    const { h, outcome } = press(shown);
    expect(await outcome).toEqual({ status: 'done', images: 2, blueprints: 7 });
    expect(h.confirmNotice).toHaveBeenCalledOnce();
    const [zip, ...more] = downloads();
    expect(more).toEqual([]);
    expect(zip!.name).toBe('petitmaker-blueprints-7.zip');
    const read = await readArchive(zip!.blob);
    if (!('pictures' in read)) throw new Error(read.refusal);
    expect(read.pictures).toHaveLength(2);
    const sets = await Promise.all(read.pictures.map((p) => readsBack(p.open())));
    expect(sets).toEqual([shown.slice(0, 6), shown.slice(6)]);
    expect(editor.toasts()).toHaveLength(1);
  });

  spec('BLUE-11', 'names a folder\'s files after the folder', async () => {
    await press({ folder: 'Docks' }).outcome;
    expect(downloads().map((d) => d.name)).toEqual(['petitmaker-Docks.zip']);
    const read = await readArchive(downloads()[0]!.blob);
    expect('pictures' in read && read.pictures.map((p) => p.name)).toEqual(['petitmaker-Docks-1.png', 'petitmaker-Docks-2.png']);
  });

  spec('FILE-32', 'refuses a blueprint text the check refuses on a map image, before any notice', async () => {
    // The same text as a map image's title is held by the map export's own guard.
    expect(await heldWords(exportReviewParts({ ...openingExportOptions(), title: REFUSED }, {}), checkText)).toMatchObject({ allowed: false });
    for (const at of [{ name: REFUSED }, { author: REFUSED }, { origin: REFUSED }, { folder: REFUSED }]) {
      await editor.lib().save({ ...record(9, null), ...at });
      const { h, outcome } = press(['bp-0', 'bp-9']);
      expect(await outcome).toMatchObject({ status: 'held', issue: { allowed: false } });
      expect(h.confirmNotice).not.toHaveBeenCalled();
    }
    expect(download.downloadBlob).not.toHaveBeenCalled();
  });
});
