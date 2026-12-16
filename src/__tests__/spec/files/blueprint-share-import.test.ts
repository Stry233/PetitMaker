// @vitest-environment jsdom
/**
 * A blueprint share image brought in the way a person brings a blueprint file: through Import map,
 * the page drop, the Planet import window and the explorer's Import, one at a time, several at once
 * or as a zip of a split set's pictures. Pictures are real PNGs whose band the share encoder wrote;
 * only the browser's image decoder is stood in for, by the tests' own PNG reader.
 */
import { beforeEach, describe, expect, vi } from 'vitest';

const raster = vi.hoisted(() => ({ decode: null as null | ((bytes: Uint8Array) => Promise<{ pixels: Uint8Array; width: number; height: number }>) }));
vi.mock('../../../io/import/raster', () => ({
  readRasterImage: async (file: Blob) => {
    const { readBlob } = await import('../../../io/save/admission/read-blob');
    return raster.decode!(new Uint8Array(await readBlob(file, 'bytes')));
  },
}));
const review = vi.hoisted(() => ({ reviewText: vi.fn() }));
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (load) => ({
  ...await load<typeof import('../../../pipelines/moderation/text/run/reviewer')>(),
  reviewText: review.reviewText,
}));

import { zipSync } from 'fflate';
import { spec } from '../../_support/spec';
import { decodePng, encodePng } from '../../_support/png-raster';
import { translateFor } from '../../../i18n/context';
import { encodeBlueprints, type BlueprintRecord } from '../../../io/blueprint';
import { buildShareCode, encodeBlueprintPayload } from '../../../io/share';
import { SHARE_CATALOG_LIMIT, SHARE_CATALOG_ORDER } from '../../../io/share/codec/catalog-order';
import { encodeGlyph } from '../../../io/share/glyph/encode';
import { moduleBaseFor } from '../../../io/share/glyph/geometry';
import { inspectImportFile } from '../../../io/import/file';
import { routeImport, routeImports, type ImportRouting } from '../../../editor/opening/import-flow';
import { shownBlueprints } from '../../../editor/editing/blueprint';
import { __resetBackgroundReviews } from '../../../pipelines/moderation/text/run/background-review';
import { captureBlueprint } from '../../../tools/blueprint';
import { useEditorStore } from '../../../state/store';
import { exportable } from '../../_support/exportable';
import { blueprintEditor, open, scene } from '../blueprints/_blueprints';
import { builtMap, seen } from './_files';

raster.decode = async (bytes) => {
  const img = await decodePng(bytes);
  return { pixels: img.data, width: img.width, height: img.height };
};

const editor = blueprintEditor();
const store = () => useEditorStore.getState();
const en = (key: Parameters<typeof translateFor>[1], params?: Record<string, string | number>): string => translateFor('en', key, params);
const META = { appVersion: 'test', createdAt: '2026-12-07T00:00:00.000Z' };

/** Each surface's routing, as it states it. */
const IMPORT_MAP: ImportRouting = { map: 'read', planet: 'card', video: 'card', unknown: 'read' };
const PAGE_DROP: ImportRouting = { map: 'read', planet: 'hand', video: 'hand', unknown: 'read' };
const PLANET_WINDOW: ImportRouting = { map: 'card', planet: 'hand', video: 'read', unknown: 'refuse' };
const EXPLORER: ImportRouting = { map: 'hand', planet: 'hand', video: 'hand', unknown: 'refuse' };

/** A blueprint of the shared scene's plateau and roads, saved by `author` into `folder`. */
function recordOf(name: string, id: string, extra: Partial<BlueprintRecord> = {}): BlueprintRecord {
  const sc = scene();
  const out = captureBlueprint(sc.w.state, sc.frame);
  if ('refusal' in out) throw new Error(out.refusal);
  return { id, name, folder: null, author: 'Mei', origin: null, savedAt: 1_796_601_600_000, appVersion: '', body: out.body, thumbs: { flat: '', lifted: '' }, ...extra };
}

/** The band a share picture of `records` carries, as PNG bytes. */
async function bandPng(records: readonly BlueprintRecord[], order?: readonly string[]): Promise<Uint8Array> {
  const { payload } = await encodeBlueprintPayload(records, META, order);
  const band = encodeGlyph(payload, moduleBaseFor(1600)!);
  if (!band) throw new Error('the set does not fit the band');
  return encodePng({ width: band.width, height: band.height, data: band.rgba });
}

const png = (bytes: Uint8Array, name: string): File => new File([new Uint8Array(bytes)], name, { type: 'image/png' });
const imageOf = async (records: readonly BlueprintRecord[], name = 'set.png'): Promise<File> => png(await bandPng(records), name);
const fileOf = (records: readonly BlueprintRecord[]): File => new File([encodeBlueprints(records)], 'plots.json', { type: 'application/json' });

/** A Share Image of a built map, as PNG bytes. */
async function mapImage(name = 'map.png'): Promise<File> {
  const code = await buildShareCode(exportable(builtMap().state), null, { appVersion: 'test', saveVersion: 2 }, 1600);
  return png(await encodePng({ width: code!.width, height: code!.height, data: code!.rgba }), name);
}

/** The open map as a person sees it, and the store's own map object. */
function openMap() {
  const sc = scene();
  open(sc.w);
  store().setEditMode({ mode: 'object' });
  return { state: store().gridState, seen: seen(store().gridState!) };
}

beforeEach(() => {
  __resetBackgroundReviews();
  review.reviewText.mockReset();
  review.reviewText.mockResolvedValue({ allowed: true });
  store().setBlueprintUi({ folder: null });
});

describe('a blueprint share image imported', () => {
  spec('FILE-28', 'from Import map lands in the library and leaves the open map as it was', async () => {
    const before = openMap();
    expect(await routeImport(await imageOf([recordOf('Terrace', 'a1')]), 'set.png', IMPORT_MAP)).toEqual({ to: 'done' });
    expect(editor.lib().records().map((r) => r.name)).toEqual(['Terrace']);
    expect(store().gridState).toBe(before.state);
    expect(seen(store().gridState!)).toBe(before.seen);
    expect(store().editMode.mode).toBe('blueprint');
    expect(editor.toasts()).toEqual([en('blueprint.imported', { n: 1 })]);
  });

  spec('FILE-28', 'from the Planet import window and the explorer\'s Import lands as from Import map', async () => {
    await routeImport(await imageOf([recordOf('Terrace', 'a1')]), 'set.png', PLANET_WINDOW);
    await routeImport(await imageOf([recordOf('Steps', 'a2')]), 'set.png', EXPLORER);
    expect(editor.lib().records().map((r) => r.name).sort()).toEqual(['Steps', 'Terrace']);
    expect(store().handedImport).toBeNull();
    expect(store().modals.import).toBeFalsy();
  });

  spec('FILE-28', 'a map\'s Share Image given to the explorer\'s Import is handed to Import map', async () => {
    const image = await mapImage();
    expect(await routeImport(image, image.name, EXPLORER)).toEqual({ to: 'handed' });
    expect(store().handedImport).toMatchObject({ kind: 'map', file: image });
    expect(editor.lib().records()).toHaveLength(0);
  });

  spec('FILE-23', 'a blueprint image never opens as a map', async () => {
    const before = openMap();
    const image = await imageOf([recordOf('Terrace', 'a1')]);
    const inspection = await inspectImportFile(image, image.name);
    expect(inspection.status).toBe('blueprints');
    const routed = await routeImport(image, image.name, PAGE_DROP);
    expect(routed.to).not.toBe('pending');
    expect(seen(store().gridState!)).toBe(before.seen);
  });

  spec('BLUE-11', 'an unchanged image imported again is skipped with a toast', async () => {
    const image = await imageOf([recordOf('Terrace', 'a1')]);
    await routeImport(image, image.name, IMPORT_MAP);
    await routeImport(image, image.name, IMPORT_MAP);
    expect(editor.lib().records()).toHaveLength(1);
    expect(editor.toasts()).toEqual([en('blueprint.imported', { n: 1 }), en('blueprint.import_skipped', { n: 1 })]);
  });

  spec('BLUE-11', 'an image naming items newer than this build lands without them, with a toast counting them', async () => {
    const later = [...SHARE_CATALOG_ORDER, ...Array.from({ length: SHARE_CATALOG_LIMIT - 1 - SHARE_CATALOG_ORDER.length }, (_, i) => `slot-${i}`), 'a-later-item'];
    const record = recordOf('Terrace', 'a1');
    const newer = { catalogId: 'a-later-item', x: 0, y: 1, rotation: 0, rise: 0 } as const;
    const image = png(await bandPng([{ ...record, body: { ...record.body, objects: [...record.body.objects, newer, newer] } }], later), 'set.png');
    await routeImport(image, image.name, IMPORT_MAP);
    expect(editor.lib().records()[0]!.body.objects).toEqual(record.body.objects);
    expect(editor.toasts()).toEqual([en('blueprint.imported', { n: 1 }), en('blueprint.import_unknown', { n: 2 })]);
  });
});

describe('several files at once', () => {
  spec('FILE-28', 'two images and a blueprint file dropped together land in their order with one toast', async () => {
    const files = [
      await imageOf([recordOf('First', 'b1')], 'one.png'),
      await imageOf([recordOf('Second', 'b2'), recordOf('Third', 'b3', { folder: 'Gardens' })], 'two.png'),
      fileOf([recordOf('Fourth', 'b4')]),
    ];
    expect(await routeImports(files, PAGE_DROP)).toEqual({ to: 'done' });
    expect(shownBlueprints().map((r) => r.id)).toEqual(['b1', 'b2', 'b3', 'b4']);
    expect(editor.lib().records().find((r) => r.id === 'b3')!.folder).toBe('Gardens');
    expect(store().editMode.mode).toBe('blueprint');
    expect(editor.toasts()).toEqual([en('blueprint.imported', { n: 4 })]);
  });

  spec('FILE-28', 'a map among several files is refused with a message, and the blueprints still land', async () => {
    const before = openMap();
    const files = [await mapImage(), await imageOf([recordOf('Terrace', 'c1')])];
    expect(await routeImports(files, IMPORT_MAP)).toEqual({ to: 'done' });
    expect(editor.lib().records().map((r) => r.name)).toEqual(['Terrace']);
    expect(seen(store().gridState!)).toBe(before.seen);
    expect(store().gridState).toBe(before.state);
    expect(editor.toasts()).toEqual([en('blueprint.imported', { n: 1 }), en('import.several_left_out', { n: 1 })]);
  });

  spec('FILE-28', 'a zip of a split set\'s three images lands all three', async () => {
    const zip = zipSync({
      'set 1.png': await bandPng([recordOf('First', 'd1')]),
      'set 2.png': await bandPng([recordOf('Second', 'd2')]),
      'set 10.png': await bandPng([recordOf('Third', 'd3')]),
    });
    const file = new File([zip], 'blueprints.zip', { type: 'application/zip' });
    expect(await routeImport(file, file.name, IMPORT_MAP)).toEqual({ to: 'done' });
    expect(shownBlueprints().map((r) => r.id)).toEqual(['d1', 'd2', 'd3']);
    expect(editor.toasts()).toEqual([en('blueprint.imported', { n: 3 })]);
  });

  spec('FILE-28', 'a zip holding anything but pictures is refused with an Import message', async () => {
    const zip = zipSync({ 'set 1.png': await bandPng([recordOf('First', 'e1')]), 'notes.txt': new TextEncoder().encode('hello') });
    const file = new File([zip], 'blueprints.zip', { type: 'application/zip' });
    await routeImport(file, file.name, EXPLORER);
    expect(editor.lib().records()).toHaveLength(0);
    expect(editor.toasts()).toEqual([en('import.fail_zip')]);
  });
});
