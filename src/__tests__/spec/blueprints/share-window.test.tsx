// @vitest-environment jsdom
/**
 * Blueprint's Share, from the explorer's head and the menus to the share window: it opens on what the
 * explorer shows under the button's own name, and offers the file, every image of the set previewed
 * with one Export, and the checklist, each saving or copying through the live verbs. jsdom
 * paints no canvas, so the images' painter is stood in for by one that writes each image's real code
 * band as a PNG; the split and the code are the export's own.
 */
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { readFileSync } from 'node:fs';

vi.mock('../../../io/export/run/blueprint-image', async (original) => {
  const real = await original<typeof import('../../../io/export/run/blueprint-image')>();
  const { encodePng } = await import('../../_support/png-raster');
  return {
    ...real,
    renderBlueprintImages: vi.fn(async (request: Parameters<typeof real.renderBlueprintImages>[0]) => {
      const parts = request.split?.parts ?? (await real.blueprintImageSplit(request.records, request.options, request.meta, request.template)).parts;
      const images = await Promise.all(parts.map(async (part, i) => {
        const glyph = real.blueprintImageCode(part, real.blueprintImageComposition(part, request.options, request.template, i, parts.length));
        const png = glyph ? await encodePng({ width: glyph.width, height: glyph.height, data: glyph.rgba }) : new Uint8Array([0]);
        return {
          blob: new Blob([new Uint8Array(png)], { type: 'image/png' }), width: glyph?.width ?? 1, height: glyph?.height ?? 1, index: i,
          records: part.records, carriesCode: glyph !== null, omitted: part.omitted,
        };
      }));
      return { images, missing: [] };
    }),
  };
});
const io = vi.hoisted(() => ({ downloadBlob: vi.fn(), downloadJSON: vi.fn(), copyText: vi.fn(async () => true), notice: vi.fn(async () => true) }));
vi.mock('../../../io/export/download', async (original) => ({
  ...(await original<typeof import('../../../io/export/download')>()),
  downloadBlob: io.downloadBlob, downloadJSON: io.downloadJSON,
}));
vi.mock('../../../platform/device/clipboard', async (original) => ({
  ...(await original<typeof import('../../../platform/device/clipboard')>()), copyText: io.copyText,
}));
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (original) => ({
  ...(await original<typeof import('../../../pipelines/moderation/text/run/reviewer')>()),
  reviewText: vi.fn(async () => ({ allowed: true })),
}));
// The picture check, answered as the on-device check answers.
const check = vi.hoisted(() => ({ pictures: vi.fn(async (): Promise<{ status: 'clear' } | { status: 'blocked'; kind: 'image' }> => ({ status: 'clear' })) }));
vi.mock('../../../editor/review/map-review', async (original) => ({
  ...(await original<typeof import('../../../editor/review/map-review')>()), reviewPictures: check.pictures,
}));
// The notice every export opens, answered as the person answers it.
vi.mock('../../../ui/chrome/modals/review/ExportNotice', () => ({
  useExportNotice: () => ({ request: io.notice, notice: null }),
}));

import { spec } from '../../_support/spec';
import { PREFS } from '../../../platform/storage/prefs';
import { importFromBytes } from '../../_support/png-raster';
import { decodeBlueprints, type BlueprintRecord } from '../../../io/blueprint';
import { readArchive } from '../../../io/import/archive';
import { readBlob } from '../../../io/save/admission/read-blob';
import { I18nProvider, translate, translateFor } from '../../../i18n/context';
import { joinList } from '../../../i18n/locale-info';
import { useEditorStore } from '../../../state/store';
import { ROTATIONS } from '../../../core/model/types';
import { setReducedMotion, __resetMotionState } from '../../../platform/channels/motion-state';
import { InputModeProvider } from '../../../ui/design/input-mode';
import { FrameLayoutProvider } from '../../../ui/shell/frame-layout';
import { BlueprintShelf } from '../../../ui/shell/bars/blueprint/BlueprintShelf';
import { BlueprintShareWindow } from '../../../ui/chrome/modals/blueprint-share/BlueprintShareWindow';
import { blueprintImageComposition, blueprintImageSplit, renderBlueprintImages } from '../../../io/export/run/blueprint-image';
import { PictureFaultError } from '../../../io/export/run/encode-picture';
import { blueprintEditor, open, scene } from './_blueprints';
import { __resetBlueprintPictureCheck } from '../../../editor/export/blueprint-image-export';

const { lib, toasts } = blueprintEditor();

const examples = (() => {
  const file = decodeBlueprints(readFileSync('src/config/blueprints/examples.json', 'utf8'));
  if ('error' in file) throw new Error(file.error);
  return file.records;
})();

/** Example blueprint `i`'s body under a name and folder of the player's own, saved with its pictures
 *  framed unless `framed` is false. */
const record = (i: number, folder: string | null, framed = true): BlueprintRecord => ({
  ...examples[i % examples.length]!, id: `bp-${i}`, name: `Plot ${i}`, folder, author: 'Ann', origin: null,
  savedAt: 1_796_601_600_000 + i, unreviewed: undefined, appName: undefined,
  ...(framed ? { framing: { template: 'meadow', at: { x: 20, y: 20 }, lifted: { az: 140, el: 30, dist: 0.2 } } } : {}),
});

/** Thirteen blueprints in Docks, which share as three images, and one in Gardens. */
const DOCKS = 13;

beforeEach(async () => {
  for (const fn of [io.downloadBlob, io.downloadJSON, io.copyText, io.notice, check.pictures]) fn.mockClear();
  io.notice.mockImplementation(async () => true);
  check.pictures.mockImplementation(async () => ({ status: 'clear' }));
  __resetBlueprintPictureCheck();
  open(scene().w);
  for (let i = 0; i < DOCKS; i++) await lib().save(record(i, 'Docks'));
  await lib().save(record(DOCKS, 'Gardens', false));
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
  let made = 0;
  URL.createObjectURL = vi.fn(() => `blob:picture-${made++}`);
  URL.revokeObjectURL = vi.fn();
  document.elementFromPoint = (() => null) as typeof document.elementFromPoint;
  setReducedMotion(true);
});

afterEach(() => {
  cleanup();
  localStorage.removeItem(PREFS.blueprintImageOptions.key);
  delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  __resetMotionState();
});

function mount() {
  useEditorStore.setState({ locale: 'en' });
  return render(
    <MotionConfig reducedMotion="always">
      <InputModeProvider inputMode="pc" shape="landscape">
        <I18nProvider><FrameLayoutProvider><BlueprintShelf /><BlueprintShareWindow /></FrameLayoutProvider></I18nProvider>
      </InputModeProvider>
    </MotionConfig>,
  );
}

/** The explorer unfolded on folder `folder`. */
function explorerOn(folder: string | null) {
  mount();
  act(() => { useEditorStore.getState().setBlueprintUi({ folder, selected: [] }); });
  const unfold = screen.queryByTestId('shell-blueprint-unfold');
  if (unfold) act(() => { fireEvent.click(unfold); });
}

const shareButton = () => screen.getByTestId('shell-blueprint-share');
const shareWindow = () => screen.getByRole('dialog');
const tab = (name: string) => within(shareWindow()).getByRole('button', { name });

/** Opens the share window from the explorer's head, on Docks. */
function shareDocks() {
  explorerOn('Docks');
  fireEvent.click(shareButton());
}

spec('BLUE-11', 'the head\'s Share, named for what the explorer shows, opens the share window on exactly that', async () => {
  explorerOn('Docks');
  const name = shareButton().getAttribute('aria-label')!;
  expect(name).toBe(`Share the ${DOCKS} blueprints in “Docks”`);
  fireEvent.click(shareButton());
  expect(await screen.findByRole('dialog', { name: translate('share.title') })).toBeTruthy();
  expect(useEditorStore.getState().blueprintShare?.which).toEqual({ folder: 'Docks' });
  // Nothing goes out on the press itself.
  expect(io.notice).not.toHaveBeenCalled();
  expect(io.downloadBlob).not.toHaveBeenCalled();
  expect(io.downloadJSON).not.toHaveBeenCalled();
});

spec('BLUE-10', 'a card\'s menu says Share and opens the share window on that blueprint', async () => {
  explorerOn('Gardens');
  const card = within(screen.getByTestId('blueprint-explorer-cards')).getByRole('button', { name: `Plot ${DOCKS}` });
  fireEvent.contextMenu(card);
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Share' }));
  expect(await screen.findByRole('dialog', { name: translate('share.title') })).toBeTruthy();
  const which = useEditorStore.getState().blueprintShare?.which;
  expect(Array.isArray(which) && which.length).toBe(1);
});

spec('BLUE-11', 'File saves the blueprints as one file after the notice, as Export did', async () => {
  shareDocks();
  await waitFor(() => shareWindow());
  fireEvent.click(tab(translate('share.tab_keep')));
  fireEvent.click(within(shareWindow()).getByRole('button', { name: translate('export.json_btn_export') }));
  await waitFor(() => expect(io.downloadJSON).toHaveBeenCalledOnce());
  expect(io.notice).toHaveBeenCalledOnce();
  const [text, name] = io.downloadJSON.mock.calls[0]! as unknown as [string, string];
  expect(name).toBe('petitmaker-Docks.blueprint.json');
  const file = decodeBlueprints(text);
  if ('error' in file) throw new Error(file.error);
  expect(file.records.map((r) => r.id).sort()).toEqual(Array.from({ length: DOCKS }, (_, i) => `bp-${i}`).sort());
  expect(file.records.every((r) => r.framing?.lifted)).toBe(true);
  expect(text).not.toMatch(/data:image/);
});

spec('BLUE-11', 'File offers no thumbnail framing for blueprints saved without one', async () => {
  explorerOn('Gardens');
  fireEvent.click(shareButton());
  await waitFor(() => shareWindow());
  fireEvent.click(tab(translate('share.tab_keep')));
  const thumbnails = within(shareWindow()).getByRole('switch', { name: translate('blueprint.file_pictures') });
  expect(thumbnails.hasAttribute('disabled') || thumbnails.getAttribute('aria-disabled') === 'true').toBe(true);
  expect(within(shareWindow()).getByText(translateFor('en', 'blueprint.file_pictures_none'))).toBeTruthy();
});

spec('BLUE-11', 'File leaves out the authors, folders and thumbnails its switches turn off, and the file still imports', async () => {
  shareDocks();
  await waitFor(() => shareWindow());
  fireEvent.click(tab(translate('share.tab_keep')));
  for (const part of ['blueprint.file_authors', 'blueprint.file_folders', 'blueprint.file_pictures', 'export.json_pretty'] as const) {
    fireEvent.click(within(shareWindow()).getByRole('switch', { name: translate(part) }));
  }
  fireEvent.click(within(shareWindow()).getByRole('button', { name: translate('export.json_btn_export') }));
  await waitFor(() => expect(io.downloadJSON).toHaveBeenCalledOnce());
  const [text] = io.downloadJSON.mock.calls[0]! as unknown as [string];
  expect(text).toContain('\n  ');
  const file = decodeBlueprints(text);
  if ('error' in file) throw new Error(file.error);
  expect(file.records).toHaveLength(DOCKS);
  for (const r of file.records) {
    expect(r.author).toBeNull();
    expect(r.folder).toBeNull();
    expect(r.framing).toBeUndefined();
    expect(r.name).toMatch(/^Plot /);
  }
});

/** The Image section once its images stand. */
async function images() {
  shareDocks();
  await waitFor(() => shareWindow());
  fireEvent.click(tab(translate('share.tab_friend')));
  await waitFor(() => expect(within(shareWindow()).getAllByRole('button', { name: /^Enlarge image/ })).toHaveLength(3), { timeout: 10_000 });
  return within(shareWindow());
}

/** The ids of the blueprints a PNG reads back as, through the share import. */
async function readsBack(blob: Blob): Promise<string[]> {
  const read = await importFromBytes(new Uint8Array(await readBlob(blob, 'bytes')));
  if (!read.ok || read.kind !== 'blueprints') throw new Error('the picture did not read back as blueprints');
  return read.file.records.map((r) => r.id);
}

spec('BLUE-11', 'Image previews every image of a split set, a press enlarges one, and Export saves them once after the notice', async () => {
  const win = await images();
  fireEvent.click(win.getByRole('button', { name: 'Enlarge image 2' }));
  expect(win.getByTestId('blueprint-share-enlarged')).toBeTruthy();
  fireEvent.click(win.getByRole('button', { name: 'All images' }));
  expect(win.getAllByRole('button', { name: /^Enlarge image/ })).toHaveLength(3);

  io.notice.mockImplementationOnce(async () => false);
  fireEvent.click(win.getByRole('button', { name: 'Export 3 images as a zip' }));
  await waitFor(() => expect(io.notice).toHaveBeenCalledOnce());
  expect(io.downloadBlob).not.toHaveBeenCalled();

  fireEvent.click(win.getByRole('button', { name: 'Export 3 images as a zip' }));
  await waitFor(() => expect(io.downloadBlob).toHaveBeenCalledOnce());
  expect(io.notice).toHaveBeenCalledTimes(2);
  const [zip, name] = io.downloadBlob.mock.calls[0]! as unknown as [Blob, string];
  expect(name).toBe('petitmaker-Docks.zip');
  const read = await readArchive(zip);
  if (!('pictures' in read)) throw new Error(read.refusal);
  expect((await Promise.all(read.pictures.map((p) => readsBack(p.open())))).map((ids) => ids.length)).toEqual([6, 6, 1]);
});

/** Runs `then` with the images of the set numbered `failing` (from 1) coming out unusable, as their
 *  check leaves a set; answers the names of the blueprints those images hold. */
async function withImagesFailing(failing: readonly number[], then: (held: () => string[]) => Promise<void>): Promise<void> {
  const whole = vi.mocked(renderBlueprintImages).getMockImplementation()!;
  let held: string[] = [];
  vi.mocked(renderBlueprintImages).mockImplementation(async (request, signal) => {
    const run = (await whole(request, signal))!;
    const missing = run.images.filter((image) => failing.includes(image.index + 1));
    held = missing.flatMap((image) => image.records.map((r) => r.name));
    return { images: run.images.filter((image) => !missing.includes(image)), missing: missing.map(({ index, records }) => ({ index, records })) };
  });
  try {
    await then(() => held);
  } finally {
    vi.mocked(renderBlueprintImages).mockImplementation(whole);
  }
}

/** The Image section of Docks once `count` previews stand. */
async function previews(count: number) {
  shareDocks();
  await waitFor(() => shareWindow());
  fireEvent.click(tab(translate('share.tab_friend')));
  const win = within(shareWindow());
  if (count > 1) await waitFor(() => expect(win.getAllByRole('button', { name: /^Enlarge image/ })).toHaveLength(count), { timeout: 10_000 });
  return win;
}

const part = (i: number, n: number) => translateFor('en', 'export.blueprint_part', { i, n });

spec('FILE-30', 'Image previews and counts the images that passed under their own numbers, says over its buttons which failed and what it holds, and Export saves the set it shows', async () => {
  await withImagesFailing([2], async (held) => {
    const win = await previews(2);
    expect(win.getAllByRole('button', { name: /^Enlarge image/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Enlarge image 1', 'Enlarge image 3']);
    expect(win.getByText(part(1, 3))).toBeTruthy();
    expect(win.getByText(part(3, 3))).toBeTruthy();
    expect(held()).toHaveLength(6);
    expect(win.getByRole('note').textContent).toBe(translateFor('en', 'blueprint.share_left_out', { which: '2', total: 3, names: joinList('en', held()) }));

    const drawn = vi.mocked(renderBlueprintImages).mock.calls.length;
    fireEvent.click(win.getByRole('button', { name: 'Export 2 images as a zip' }));
    await waitFor(() => expect(io.downloadBlob).toHaveBeenCalledOnce());
    expect(vi.mocked(renderBlueprintImages).mock.calls.length, 'the press saves the previewed set and makes no picture again').toBe(drawn);
    const [zip, name] = io.downloadBlob.mock.calls[0]! as unknown as [Blob, string];
    expect(name).toBe('petitmaker-Docks.zip');
    const read = await readArchive(zip);
    if (!('pictures' in read)) throw new Error(read.refusal);
    expect(read.pictures.map((p) => p.name)).toEqual(['petitmaker-Docks-1.png', 'petitmaker-Docks-3.png']);
    expect(toasts()).toEqual([
      translateFor('en', 'toast.exported_blueprint_zip', { n: 7, images: translateFor('en', 'export.blueprint_images', { n: 2 }) }),
      translateFor('en', 'toast.export_images_left_out', { which: '2', total: 3 }),
    ]);
  });
});

spec('FILE-30', 'Image says which image of the set the one left is, and names the others over its buttons', async () => {
  await withImagesFailing([1, 2], async (held) => {
    const win = await previews(1);
    expect(await win.findByText(part(3, 3), {}, { timeout: 10_000 })).toBeTruthy();
    expect(held()).toHaveLength(12);
    expect(win.getByRole('note').textContent).toBe(translateFor('en', 'blueprint.share_left_out', { which: '1 and 2', total: 3, names: joinList('en', held()) }));
    expect(win.getByRole('button', { name: translateFor('en', 'blueprint.share_export_zip', { images: translateFor('en', 'export.blueprint_images', { n: 1 }) }) })).toBeTruthy();
  });
});

spec('FILE-30', 'Image says over its buttons that no image could be made where every image fails its check, and its Export takes no press', async () => {
  const whole = vi.mocked(renderBlueprintImages).getMockImplementation()!;
  vi.mocked(renderBlueprintImages).mockImplementation(async () => { throw new PictureFaultError('blank'); });
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    shareDocks();
    await waitFor(() => shareWindow());
    fireEvent.click(tab(translate('share.tab_friend')));
    const win = within(shareWindow());
    expect((await win.findByRole('note', {}, { timeout: 10_000 })).textContent).toBe(translateFor('en', 'blueprint.share_none_made'));
    const exportButton = win.getByRole('button', { name: translate('export.btn_export') });
    expect(exportButton.hasAttribute('disabled')).toBe(true);
    fireEvent.click(exportButton);
    expect(io.notice).not.toHaveBeenCalled();
    expect(io.downloadBlob).not.toHaveBeenCalled();
  } finally {
    vi.mocked(renderBlueprintImages).mockImplementation(whole);
    logged.mockRestore();
  }
});

spec('FILE-30', 'Image says nothing of a missing image while every image of the set stands', async () => {
  const win = await images();
  expect(win.queryByRole('note')).toBeNull();
});

spec('BLUE-11', 'Export saves nothing and asks no notice when the picture check refuses a blueprint\'s picture', async () => {
  check.pictures.mockImplementation(async () => ({ status: 'blocked', kind: 'image' }));
  const win = await images();
  fireEvent.click(win.getByRole('button', { name: 'Export 3 images as a zip' }));
  expect(await win.findByRole('alert')).toBeTruthy();
  expect(win.getByRole('alert').textContent).toContain(translate('blueprint.share_blocked'));
  expect(io.notice).not.toHaveBeenCalled();
  expect(io.downloadBlob).not.toHaveBeenCalled();
});

spec('BLUE-11', 'a check that let one share\'s pictures go lets no other share\'s go unchecked', async () => {
  const win = await images();
  fireEvent.click(win.getByRole('button', { name: 'Export 3 images as a zip' }));
  await waitFor(() => expect(io.downloadBlob).toHaveBeenCalledOnce());
  cleanup();
  useEditorStore.getState().setModal('blueprintShare', false);
  check.pictures.mockImplementation(async () => ({ status: 'blocked', kind: 'image' }));
  explorerOn('Gardens');
  fireEvent.click(shareButton());
  await waitFor(() => shareWindow());
  fireEvent.click(tab(translate('share.tab_friend')));
  const one = within(shareWindow());
  await waitFor(() => expect((one.getByRole('button', { name: 'Export image' }) as HTMLButtonElement).disabled).toBe(false), { timeout: 10_000 });
  fireEvent.click(one.getByRole('button', { name: 'Export image' }));
  expect(await one.findByRole('alert')).toBeTruthy();
  expect(io.downloadBlob).toHaveBeenCalledOnce();
  expect(io.notice).toHaveBeenCalledOnce();
});

spec('BLUE-11', 'a share of fewer blueprints than an image holds offers no larger count per image', async () => {
  explorerOn('Gardens');
  fireEvent.click(shareButton());
  await waitFor(() => shareWindow());
  fireEvent.click(tab(translate('share.tab_friend')));
  const count = (n: number) => within(shareWindow()).getByRole('button', { name: String(n) });
  // The control answers once the share's split is told.
  await waitFor(() => expect(count(1).getAttribute('aria-disabled')).toBeNull());
  expect(count(1).getAttribute('aria-pressed')).toBe('true');
  for (let n = 2; n <= 6; n++) expect(count(n).getAttribute('aria-disabled')).toBe('true');
});

/** A blueprint of about a kilobyte of code in Fields: 256 of the examples' items scattered from a fixed seed. */
function field(i: number): BlueprintRecord {
  const ids = [...new Set(examples.flatMap((r) => r.body.objects.map((o) => o.catalogId)))];
  let s = i + 1;
  const next = (n: number) => { s = (s * 1103515245 + 12345) % 2 ** 31; return Math.floor((s / 2 ** 31) * n); };
  return {
    ...record(100 + i, 'Fields', false), origin: i === 0 ? 'Mira' : null,
    body: {
      w: 32, h: 32, cells: new Array<null>(33 * 33).fill(null),
      objects: Array.from({ length: 256 }, () => ({
        catalogId: ids[next(ids.length)]!, x: next(32), y: next(32), rotation: ROTATIONS[next(4)]!, rise: next(4),
      })),
    },
  };
}

spec('BLUE-11', 'a count the images cannot carry robustly stands unavailable, and the control steps down to the largest offered as the pictures change', async () => {
  for (let i = 0; i < 4; i++) await lib().save(field(i));
  explorerOn('Fields');
  fireEvent.click(shareButton());
  await waitFor(() => shareWindow());
  fireEvent.click(tab(translate('share.tab_friend')));
  const win = within(shareWindow());
  const count = (n: number) => win.getByRole('button', { name: String(n) });
  /** How many blueprints each image of the set last composed holds. */
  const made = async () => {
    const { results } = vi.mocked(renderBlueprintImages).mock;
    return (await results[results.length - 1]!.value as { images: { records: unknown[] }[] }).images.map((image) => image.records.length);
  };
  // With the top view alone the four share one image, and four is the count shown.
  await waitFor(() => expect(count(4).getAttribute('aria-disabled')).toBeNull());
  expect(count(4).getAttribute('aria-pressed')).toBe('true');
  for (const n of [5, 6]) expect(count(n).getAttribute('aria-disabled')).toBe('true');
  await waitFor(() => expect((win.getByRole('button', { name: 'Export image' }) as HTMLButtonElement).disabled).toBe(false), { timeout: 10_000 });
  expect(await made()).toEqual([4]);

  fireEvent.click(win.getByRole('button', { name: translate('export.previews_both') }));
  await waitFor(() => expect(count(3).getAttribute('aria-pressed')).toBe('true'));
  expect(count(4).getAttribute('aria-pressed')).toBe('false');
  expect(count(4).getAttribute('aria-disabled')).toBe('true');
  for (const n of [1, 2, 3]) expect(count(n).getAttribute('aria-disabled')).toBeNull();
  // A press on the count that is not offered changes nothing.
  fireEvent.click(count(4));
  expect(count(3).getAttribute('aria-pressed')).toBe('true');
  await waitFor(() => expect((win.getByRole('button', { name: 'Export 2 images as a zip' }) as HTMLButtonElement).disabled).toBe(false), { timeout: 10_000 });
  expect(await made()).toEqual([3, 1]);
  expect(win.queryByText(translate('blueprint.share_no_code'))).toBeNull();

  // The remembered count stands again once it is offered.
  fireEvent.click(win.getByRole('button', { name: '2D' }));
  await waitFor(() => expect(count(4).getAttribute('aria-pressed')).toBe('true'));
  expect(count(4).getAttribute('aria-disabled')).toBeNull();
});

spec('BLUE-11', 'Checklist lists one group per blueprint and copies them all, each under its name', async () => {
  shareDocks();
  await waitFor(() => shareWindow());
  fireEvent.click(tab(translate('share.tab_stats')));
  const groups = within(shareWindow()).getAllByTestId('blueprint-checklist');
  expect(groups.map((g) => g.getAttribute('aria-label'))).toHaveLength(DOCKS);
  fireEvent.click(within(shareWindow()).getByTestId('checklist-copy-button'));
  await waitFor(() => expect(io.copyText).toHaveBeenCalledOnce());
  const text = (io.copyText.mock.calls[0] as unknown as [string])[0];
  for (const g of groups) expect(text).toContain(`${g.getAttribute('aria-label')}:`);
  expect(text).not.toContain(`Plot ${DOCKS}:`);
});

spec('BLUE-11', 'the previews control offers exactly 2D, 3D and Both, and the images follow each', async () => {
  const win = await images();
  const control = win.getByRole('button', { name: '2D' }).parentElement!;
  expect(within(control).getAllByRole('button').map((b) => b.textContent)).toEqual(['2D', '3D', 'Both']);
  expect(win.getByRole('button', { name: '2D' }).getAttribute('aria-pressed')).toBe('true');
  const drawn = vi.mocked(renderBlueprintImages);
  for (const [name, previews, view, lifted] of [['3D', '3d', false, true], ['Both', 'both', true, true], ['2D', '2d', true, false]] as const) {
    drawn.mockClear();
    fireEvent.click(win.getByRole('button', { name }));
    await waitFor(() => expect(drawn).toHaveBeenCalled());
    const request = drawn.mock.calls.at(-1)![0];
    expect(request.options.previews).toBe(previews);
    const [part] = (await blueprintImageSplit(request.records, request.options, request.meta, request.template)).parts;
    const card = blueprintImageComposition(part!, request.options, request.template, 0, 1).cards[0]!;
    expect([!!card.view, !!card.lifted]).toEqual([view, lifted]);
  }
  expect(JSON.parse(localStorage.getItem(PREFS.blueprintImageOptions.key)!)).toMatchObject({ previews: '2d' });
});

spec('BLUE-11', 'choices stored with the old 3D switch open as 2D, or as Both where it was on', async () => {
  for (const [card3d, shown] of [[false, '2D'], [true, 'Both']] as const) {
    localStorage.setItem(PREFS.blueprintImageOptions.key, JSON.stringify({ preset: 'share', anonymous: false, items: true, card3d, ruler: true, footer: true, perImage: 6 }));
    const win = await images();
    expect(win.getByRole('button', { name: shown }).getAttribute('aria-pressed')).toBe('true');
    cleanup();
    useEditorStore.getState().setModal('blueprintShare', false);
  }
});

spec('BLUE-11', 'the image\'s choices stand as they were left when the window opens again, after a reload', async () => {
  const win = await images();
  const ruler = win.getByRole('switch', { name: 'Size ruler' });
  expect(ruler.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(ruler);
  fireEvent.click(win.getByRole('button', { name: 'Plain Image' }));
  cleanup();
  // A reload keeps only what the browser stored.
  expect(JSON.parse(localStorage.getItem(PREFS.blueprintImageOptions.key)!)).toMatchObject({ ruler: true, preset: 'plain' });
  useEditorStore.getState().setModal('blueprintShare', false);
  const again = await images();
  expect(again.getByRole('switch', { name: 'Size ruler' }).getAttribute('aria-checked')).toBe('true');
  expect(again.getByRole('button', { name: 'Plain Image' }).getAttribute('aria-pressed')).toBe('true');
});
