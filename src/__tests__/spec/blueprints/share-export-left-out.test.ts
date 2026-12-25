// @vitest-environment jsdom
/**
 * A set of blueprint share images whose pictures do not all pass their check, as the share window
 * exports it: the set its preview composed, short of the pictures that failed, pressed. The pictures
 * that pass are saved under their own numbers in the set, the files are named by the blueprints they
 * hold and the press names the numbers left out. jsdom paints no canvas, so the checked encoding of
 * one picture is stood in for by one that hands back a file naming its turn or refuses it as a
 * picture that failed its check twice; the split, the run over the set's images, the composed set
 * and the press are the export's own.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';

/** The turns, from 0, whose picture fails its check, and the turns taken. */
const pictures = vi.hoisted(() => ({ failing: new Set<number>(), taken: 0 }));
vi.mock('../../../io/export/run/encode-picture', async (original) => {
  const real = await original<typeof import('../../../io/export/run/encode-picture')>();
  return {
    ...real,
    encodePicture: vi.fn(async () => {
      const turn = pictures.taken++;
      if (pictures.failing.has(turn)) throw new real.PictureFaultError('blank');
      return new Blob([`picture ${turn + 1}`], { type: 'image/png' });
    }),
  };
});
// jsdom loads no picture, and a load it never settles would hold the run.
vi.mock('../../../platform/async/load-image', () => ({ loadImage: () => Promise.reject(new Error('jsdom loads no picture')) }));
const download = vi.hoisted(() => ({ downloadBlob: vi.fn() }));
vi.mock('../../../io/export/download', async (original) => ({
  ...(await original<typeof import('../../../io/export/download')>()),
  downloadBlob: download.downloadBlob,
}));

import { spec } from '../../_support/spec';
import { stubCanvasContext } from '../../_support/canvas-context';
import { decodeBlueprints, type BlueprintRecord } from '../../../io/blueprint';
import { readBlob } from '../../../io/save/admission/read-blob';
import { DEFAULT_BLUEPRINT_IMAGE_OPTIONS } from '../../../io/export/types';
import { composeBlueprintShare, exportBlueprintImages } from '../../../editor/export/blueprint-image-export';
import { translateFor } from '../../../i18n/context';
import { blueprintEditor, open, scene } from './_blueprints';

const editor = blueprintEditor();

const examples = (() => {
  const file = decodeBlueprints(readFileSync('src/config/blueprints/examples.json', 'utf8'));
  if ('error' in file) throw new Error(file.error);
  return file.records;
})();

/** Example blueprint `i`'s body under a name of the player's own, with no stored picture. */
const record = (i: number): BlueprintRecord => ({
  ...examples[i % examples.length]!, id: `bp-${i}`, name: `Plot ${i}`, folder: 'Docks', author: 'Ann', origin: null,
  savedAt: 1_796_601_600_000 + i, unreviewed: undefined, appName: undefined, thumbs: { flat: '', lifted: '' },
});

const ALL = ['bp-0', 'bp-1', 'bp-2', 'bp-3', 'bp-4', 'bp-5', 'bp-6'];

/** The set the window previews of `which`, three blueprints to an image, pressed as the window
 *  presses it, its notice accepted. */
async function press(which: string[]) {
  const request = { which, options: { ...DEFAULT_BLUEPRINT_IMAGE_OPTIONS, perImage: 3 }, site: 'https://example.test' };
  const composed = await composeBlueprintShare(request);
  return exportBlueprintImages(
    { ...request, composed },
    { signal: new AbortController().signal, checkText: async () => ({ allowed: true }), confirmNotice: async () => true },
  );
}

/** The one file downloaded, and the pictures a zip holds by name. */
async function saved(): Promise<{ name: string; pictures: Record<string, string> }> {
  expect(download.downloadBlob).toHaveBeenCalledOnce();
  const [blob, name] = download.downloadBlob.mock.calls[0] as [Blob, string];
  const files = unzipSync(new Uint8Array(await readBlob(blob, 'bytes')));
  return { name, pictures: Object.fromEntries(Object.entries(files).map(([file, bytes]) => [file, strFromU8(bytes)])) };
}

let canvas: ReturnType<typeof stubCanvasContext>;

beforeEach(async () => {
  download.downloadBlob.mockReset();
  pictures.failing.clear();
  pictures.taken = 0;
  // The code band is laid on a canvas of its own before the picture is painted.
  canvas = stubCanvasContext({ putImageData: () => {} });
  vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
  open(scene().w);
  for (let i = 0; i < 7; i++) await editor.lib().save(record(i));
});
afterEach(() => { canvas.mockRestore(); vi.unstubAllGlobals(); });

describe('a blueprint share press on a set with a picture that fails its check', () => {
  spec('FILE-30', 'saves the two pictures of three that pass, under their own numbers in the set, and names the second as left out', async () => {
    pictures.failing.add(1);
    expect(await press(ALL)).toEqual({ status: 'done', images: 2, blueprints: 4 });
    const zip = await saved();
    expect(zip.name, 'named by the four blueprints it holds').toBe('petitmaker-blueprints-4.zip');
    expect(zip.pictures).toEqual({ 'petitmaker-blueprints-4-1.png': 'picture 1', 'petitmaker-blueprints-4-3.png': 'picture 3' });
    expect(pictures.taken, 'the press saves the set its preview composed').toBe(3);
    expect(editor.toasts()).toEqual([
      translateFor('en', 'toast.exported_blueprint_zip', { n: 4, images: translateFor('en', 'export.blueprint_images', { n: 2 }) }),
      translateFor('en', 'toast.export_images_left_out', { which: '2', total: 3 }),
    ]);
  });

  spec('FILE-30', 'saves the one picture of three that passes as the set\'s zip, and names both the others', async () => {
    pictures.failing.add(0).add(1);
    expect(await press(ALL)).toEqual({ status: 'done', images: 1, blueprints: 1 });
    const zip = await saved();
    expect(zip.name).toBe('petitmaker-blueprints-1.zip');
    expect(zip.pictures).toEqual({ 'petitmaker-blueprints-1-3.png': 'picture 3' });
    expect(editor.toasts().at(-1)).toBe(translateFor('en', 'toast.export_images_left_out', { which: '1 and 2', total: 3 }));
  });
});
