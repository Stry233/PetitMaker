// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const review = vi.hoisted(() => ({ reviewText: vi.fn() }));
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (load) => ({
  ...await load<typeof import('../../../pipelines/moderation/text/run/reviewer')>(),
  reviewText: review.reviewText,
}));

const download = vi.hoisted(() => ({ downloadJSON: vi.fn() }));
vi.mock('../../../io/export/download', async (load) => ({
  ...await load<typeof import('../../../io/export/download')>(),
  downloadJSON: download.downloadJSON,
}));

// jsdom has no WebGL2, so the 3D picture comes from this stand-in, which counts what it was asked to draw;
// jsdom decodes no image either, so the picture reads as no larger than any size it is kept at.
const stills = vi.hoisted(() => {
  HTMLImageElement.prototype.decode ??= () => Promise.resolve();
  return { captureMapStills: vi.fn(async () => ['data:image/png;base64,LIFTED']) };
});
vi.mock('../../../view/map3d/capture/stills', async (load) => ({
  ...await load<typeof import('../../../view/map3d/capture/stills')>(),
  captureMapStills: stills.captureMapStills,
}));

import { spec } from '../../_support/spec';
import { translateFor } from '../../../i18n/context';
import { classifyImportFile } from '../../../io/import/kind';
import { BLUEPRINT_FILE_FORMAT, encodeBlueprints, type BlueprintRecord, type ThumbView } from '../../../io/blueprint';
import { blueprintThumbs } from '../../../io/export/run/blueprint-thumbs';
import { routeImport } from '../../../editor/opening/import-flow';
import {
  __setBlueprintLibrary, askBlankThumbs, blueprintFolderName, deleteBlueprintFolder, deleteBlueprints, exportBlueprints, importBlueprintFile, redrawBlankThumbs,
  saveBlueprintTo, shownBlueprint, shownBlueprints, watchUnreviewedBlueprints,
} from '../../../editor/editing/blueprint';
import { installPictureRenderer, type PictureCall } from '../../_support/picture-renderer';
import { THUMB_ASPECT } from '../../../io/blueprint/facts';
import { reviewBlueprintText } from '../../../editor/review/edition-review';
import { __resetBackgroundReviews } from '../../../pipelines/moderation/text/run/background-review';
import { useEditorStore } from '../../../state/store';
import { blueprintEditor, open, ROAD, scene } from '../blueprints/_blueprints';
import { world } from '../_world';
import { readImportText } from '../../../io/save/admission/read-blob';
import { MAX_IMPORT_BYTES } from '../../../io/save/admission/limits';
import { captureBlueprint } from '../../../tools/blueprint';
import { TerrainType } from '../../../core/model/types';

const editor = blueprintEditor();
const ROUTING = { map: 'read', planet: 'card', video: 'card', unknown: 'read' } as const;
const en = (key: Parameters<typeof translateFor>[1], params?: Record<string, string | number>): string => translateFor('en', key, params);

function fileOf(name: string, author: string | null, folder?: string, extra: Partial<BlueprintRecord> = {}): File {
  const sc = scene();
  const out = captureBlueprint(sc.w.state, sc.frame);
  if ('refusal' in out) throw new Error(out.refusal);
  const record: BlueprintRecord = {
    id: 'imp1', name, folder: folder ?? null, author, origin: null, savedAt: 1, appVersion: 'x', body: out.body, thumbs: { flat: '', lifted: '' }, ...extra,
  };
  return new File([encodeBlueprints([record])], 'plots.json', { type: 'application/json' });
}

/** A file of one blueprint as version 1 wrote it with no folder, which lands in the folder open. */
async function olderFileOf(name: string, author: string | null, extra: Partial<BlueprintRecord> = {}): Promise<File> {
  const file = JSON.parse(await readImportText(fileOf(name, author, undefined, extra)) ?? '') as { version: number };
  return new File([JSON.stringify({ ...file, version: 1 })], 'plots.json', { type: 'application/json' });
}

beforeEach(() => {
  __resetBackgroundReviews();
  review.reviewText.mockReset();
  download.downloadJSON.mockReset();
  review.reviewText.mockResolvedValue({ allowed: true });
  useEditorStore.getState().setBlueprintUi({ folder: null });
});

describe('blueprint import', () => {
  it('[BLUE-11] the import entry recognises a blueprint file', async () => {
    const text = JSON.stringify({ format: BLUEPRINT_FILE_FORMAT, version: 1, records: [] });
    expect(await classifyImportFile(new File([text], 'plots.json', { type: 'application/json' }))).toBe('blueprint');
  });

  spec('BLUE-11', 'dropping a blueprint file adds it to the library and opens Blueprint', async () => {
    const file = fileOf('Terrace', 'Mei', 'Gardens');
    expect(await routeImport(file, 'plots.json', ROUTING)).toEqual({ to: 'done' });
    expect(editor.lib().records().map((r) => r.name)).toEqual(['Terrace']);
    expect(editor.lib().records()[0]!.folder).toBe('Gardens');
    expect(useEditorStore.getState().editMode.mode).toBe('blueprint');
    // A folder the file made waits for review, so the library opens on All.
    expect(useEditorStore.getState().blueprint.folder).toBeNull();
    expect(editor.toasts()).toEqual([en('blueprint.imported', { n: 1 })]);
  });

  spec('BLUE-11', 'a damaged or too new blueprint file says so in the import voice', async () => {
    const stale = JSON.stringify({ format: BLUEPRINT_FILE_FORMAT, version: 99, records: [] });
    await routeImport(new File([stale], 'old.json', { type: 'application/json' }), 'old.json', ROUTING);
    const damaged = JSON.stringify({ format: BLUEPRINT_FILE_FORMAT, version: 1, records: [{}] });
    await routeImport(new File([damaged], 'bad.json', { type: 'application/json' }), 'bad.json', ROUTING);
    expect(editor.toasts()).toEqual([en('blueprint.import_future'), en('blueprint.import_failed')]);
    expect(editor.toasts().every((t) => t.startsWith('Import: '))).toBe(true);
    expect(editor.lib().records()).toHaveLength(0);
  });

  spec('BLUE-11', 'a library write failure while importing says the browser storage is short', async () => {
    const lib = editor.lib();
    const failing = { ...lib, importRecords: () => Promise.reject(new Error('quota')) };
    const restore = __setBlueprintLibrary(failing);
    try {
      await routeImport(fileOf('Terrace', 'Mei'), 'plots.json', ROUTING);
    } finally { restore(); }
    expect(editor.toasts()).toEqual([en('blueprint.import_storage_failed')]);
    expect(editor.toasts()[0]).toMatch(/^Import: /);
  });

  spec('BLUE-11', 'imported names wait for review before they show', async () => {
    let verdict: (v: { allowed: boolean }) => void = () => {};
    review.reviewText.mockImplementation(() => new Promise((resolve) => { verdict = resolve; }));
    await routeImport(fileOf('Terrace', 'Mei', 'Gardens'), 'plots.json', ROUTING);
    const lib = editor.lib();
    const held = (): BlueprintRecord => lib.records()[0]!;

    const waiting = reviewBlueprintText();
    expect(shownBlueprint(held())).toEqual({ name: en('blueprint.default_name', { n: 1 }), author: null, folder: null });
    expect(lib.folders()).not.toContain('Gardens');

    // Each held part is asked in turn: name, then author, then folder.
    for (let i = 0; i < 3; i++) { await vi.waitFor(() => expect(review.reviewText.mock.calls.length).toBe(i + 1)); verdict({ allowed: true }); }
    await waiting;
    expect(shownBlueprint(held())).toEqual({ name: 'Terrace', author: 'Mei', folder: 'Gardens' });
    expect(lib.folders()).toContain('Gardens');
    expect(held().unreviewed).toBeUndefined();
  });

  spec('BLUE-11', 'a refused name, author or folder is replaced for good', async () => {
    review.reviewText.mockImplementation(async (parts: { field: string }[]) => ({ allowed: parts[0]!.field === 'blueprint-name' }));
    await routeImport(fileOf('Terrace', 'Mei', 'Gardens'), 'plots.json', ROUTING);
    await reviewBlueprintText();
    const lib = editor.lib();
    expect(shownBlueprint(lib.records()[0]!)).toEqual({ name: 'Terrace', author: null, folder: null });
    expect(lib.records()[0]).toMatchObject({ author: null, folder: null });
    expect(lib.folders()).not.toContain('Gardens');
    expect(useEditorStore.getState().blueprint.folder).toBeNull();
  });

  spec('BLUE-11', 'a blueprint deleted while its name is checked and brought back with Undo still has its texts checked', async () => {
    const stop = watchUnreviewedBlueprints(() => { void reviewBlueprintText(); });
    try {
      let verdict: (v: { allowed: boolean }) => void = () => {};
      review.reviewText.mockImplementation(() => new Promise((resolve) => { verdict = resolve; }));
      await routeImport(fileOf('Terrace', 'Mei'), 'plots.json', ROUTING);
      const lib = editor.lib();
      await vi.waitFor(() => expect(review.reviewText).toHaveBeenCalledOnce());
      expect(await deleteBlueprints([lib.records()[0]!.id])).toBe(true);
      const undo = editor.action();
      // The name's verdict lands while the blueprint is gone; the run then ends with nothing left to check.
      verdict({ allowed: true });
      await reviewBlueprintText();
      review.reviewText.mockResolvedValue({ allowed: true });
      undo!.run();
      await vi.waitFor(() => expect(lib.records()).toHaveLength(1));
      await vi.waitFor(() => expect(shownBlueprint(lib.records()[0]!)).toMatchObject({ name: 'Terrace', author: 'Mei' }));
      await vi.waitFor(() => expect(blueprintFolderName(shownBlueprint(lib.records()[0]!).folder ?? '')).toBe("Mei's Blueprints"));
    } finally { stop(); }
  });

  spec('BLUE-11', 'the list the page reads and an export carry no unreviewed text', async () => {
    const release: ((v: { allowed: boolean }) => void)[] = [];
    review.reviewText.mockImplementation(() => new Promise((resolve) => { release.push(resolve); }));
    await routeImport(fileOf('Secret name', 'Secret author', 'Secret folder'), 'plots.json', ROUTING);
    const [shown] = shownBlueprints();
    expect(shown).toMatchObject({ name: en('blueprint.default_name', { n: 1 }), author: null, origin: null, folder: null });
    expect(shown!.unreviewed).toBeUndefined();

    await exportBlueprints([shown!.id], { confirmNotice: async () => true });
    expect(download.downloadJSON).toHaveBeenCalledOnce();
    const [json, fileName] = download.downloadJSON.mock.calls[0] as [string, string];
    expect(json + fileName).not.toMatch(/Secret/);
    expect(JSON.parse(json).records[0]).toMatchObject({ name: shown!.name, author: null, origin: null, folder: null });
    review.reviewText.mockResolvedValue({ allowed: true });
    release.forEach((r) => r({ allowed: true }));
    await reviewBlueprintText();
  });

  interface WrittenFile { records: { id: string; name: string }[]; manifest: { appVersion: string; exportedAt: string; integrity?: string } }
  /** The file the last export wrote, parsed. */
  const lastExport = (): WrittenFile => JSON.parse((download.downloadJSON.mock.calls.at(-1) as [string, string])[0]) as WrittenFile;
  /** The file an export of one saved blueprint writes. */
  async function exportedFile(): Promise<WrittenFile> {
    const sc = scene();
    const saved = await saveBlueprintTo(editor.lib(), sc.w.state, { frame: sc.frame, name: 'Terrace', author: 'Mei', folder: null }, null);
    if (typeof saved === 'string') throw new Error(saved);
    await exportBlueprints([saved.id], { confirmNotice: async () => true });
    return lastExport();
  }
  /** `file` under another id, so the library takes it as a blueprint it does not hold. */
  const as = <F extends { records: { id: string }[] }>(id: string, file: F): F => ({ ...file, records: [{ ...file.records[0]!, id }] });
  /** Drops `file` on the page and gives the toasts that followed. */
  async function dropped(file: unknown): Promise<string[]> {
    const before = editor.toasts().length;
    await routeImport(new File([JSON.stringify(file)], 'plots.json', { type: 'application/json' }), 'plots.json', ROUTING);
    return editor.toasts().slice(before);
  }

  spec('FILE-06', 'an exported blueprint file opens again with no warning, and one edited after export opens with the map file\'s warning', async () => {
    const file = await exportedFile();
    expect(file.manifest.integrity).toMatch(/^[0-9a-f]{8}$/);
    await deleteBlueprints([file.records[0]!.id]);
    expect(await dropped(file)).toEqual([en('blueprint.imported', { n: 1 })]);

    const edited = structuredClone(file);
    edited.records[0]!.id = 'edited';
    edited.records[0]!.name = 'Terrace, edited by hand';
    expect(await dropped(edited)).toEqual([en('blueprint.imported', { n: 1 }), en('import.warn_modified')]);
    await reviewBlueprintText();
    expect(editor.lib().records().find((r) => r.id === 'edited')!.name).toBe('Terrace, edited by hand');
  });

  spec('FILE-06', 'a blueprint file without an integrity code, as every file before it was, opens with no warning', async () => {
    const { manifest, ...asBefore } = await exportedFile();
    const { integrity: _code, ...unsigned } = manifest;
    expect(await dropped(as('before', asBefore))).toEqual([en('blueprint.imported', { n: 1 })]);
    expect(await dropped(as('unsigned', { ...asBefore, manifest: unsigned }))).toEqual([en('blueprint.imported', { n: 1 })]);
    expect(await dropped(as('odd', { ...asBefore, manifest: 'not a manifest' }))).toEqual([en('blueprint.imported', { n: 1 })]);
  });

  spec('BLUE-11', 'a blueprint the library holds is skipped when its own file comes back, whatever of it a file leaves unsaid', async () => {
    // A corner with no cut may stand as four square corners on a cell or an object, which a file does not write.
    const square = ['square', 'square', 'square', 'square'] as const;
    const cells = Array.from({ length: 9 }, (_, i) => (i === 4 ? { type: TerrainType.Mountain, rise: 1, corners: [...square] } : null));
    const held: BlueprintRecord = {
      id: 'held', name: 'Terrace', folder: null, author: null, origin: null, savedAt: 1, appVersion: 'x', thumbs: { flat: '', lifted: '' },
      body: { w: 2, h: 2, cells, objects: [{ catalogId: ROAD, x: 0, y: 0, rotation: 0, rise: 0, corners: [...square] }] } as BlueprintRecord['body'],
    };
    await editor.lib().save(held);
    await exportBlueprints(['held'], { confirmNotice: async () => true });
    expect(await dropped(lastExport())).toEqual([en('blueprint.import_skipped', { n: 1 })]);
    expect(editor.lib().records()).toHaveLength(1);
  });

  spec('FILE-06', 'a blueprint imported and exported again is written with a new manifest, nothing of the one it came with', async () => {
    const file = await exportedFile();
    const incoming = as('incoming', { ...file, manifest: { ...file.manifest, appVersion: '0.0.1-elsewhere', exportedAt: '2001-01-01T00:00:00.000Z', planted: 'kept' } });
    expect(await dropped(incoming)).toEqual([en('blueprint.imported', { n: 1 }), en('import.warn_modified')]);
    await reviewBlueprintText();
    expect(JSON.stringify(editor.lib().records())).not.toMatch(/elsewhere|2001-01-01|planted|manifest/);

    await exportBlueprints(['incoming'], { confirmNotice: async () => true });
    const again = lastExport();
    expect(JSON.stringify(again)).not.toMatch(/elsewhere|2001-01-01|planted/);
    expect(again.manifest.appVersion).toBe(file.manifest.appVersion);
    await deleteBlueprints(['incoming']);
    expect(await dropped(again)).toEqual([en('blueprint.imported', { n: 1 })]);
  });

  spec('BLUE-11', 'a blueprint file past the import limit is refused, not read', async () => {
    const huge = new File([encodeBlueprints([]) + ' '.repeat(MAX_IMPORT_BYTES + 1)], 'huge.json', { type: 'application/json' });
    await routeImport(huge, 'huge.json', ROUTING);
    expect(editor.lib().records()).toHaveLength(0);
    expect(editor.toasts()).toHaveLength(1);
    expect(editor.toasts()[0]).toContain(`${MAX_IMPORT_BYTES / (1024 * 1024)} MB`);
  });

  spec('BLUE-11', 'an imported blueprint shows the pictures the app draws of it, never the file\'s', async () => {
    const sc = scene();
    open(sc.w);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,DRAWN');
    const picture = installPictureRenderer();
    try {
      const foreign = 'data:image/png;base64,FOREIGN';
      await routeImport(fileOf('Terrace', 'Mei', undefined, { thumbs: { flat: foreign, lifted: foreign } }), 'plots.json', ROUTING);
      const [stored] = editor.lib().records();
      expect(stored!.thumbs.flat).toBe('data:image/png;base64,DRAWN');
      expect(stored!.thumbs.lifted).not.toBe(foreign);
      expect(picture.calls.length).toBeGreaterThan(0);
    } finally {
      picture.uninstall();
      vi.restoreAllMocks();
    }
  });

  /** A save of the scene's frame framed as the save step would: the flat crop turned, the 3D camera turned. */
  const turnedFraming = (frame: { x: number; y: number }) => ({
    at: { x: frame.x, y: frame.y },
    flat: { x: frame.x - 2, y: frame.y - 1, width: 9, height: 9 / THUMB_ASPECT, turn: 0.5 },
    lifted: { az: 140, el: 30, dist: 0.2, tx: 1, tz: -2 },
  });

  /** The cells the flat picture of the scene's frame captures as `view` frames it. */
  async function flatCapture(sc: ReturnType<typeof scene>, view?: ThumbView): Promise<unknown> {
    const out = captureBlueprint(sc.w.state, sc.frame);
    if ('refusal' in out) throw new Error(out.refusal);
    const picture = installPictureRenderer();
    try {
      await blueprintThumbs(out.body, sc.w.state.template, view, ['flat']);
      return picture.calls[0]!.options.frame;
    } finally { picture.uninstall(); }
  }

  /** Imports `text` on the open map shown in 3D; what the two pictures were drawn from. */
  async function drawnFrom(text: string): Promise<{ flat: PictureCall['options']; lifted: unknown }> {
    useEditorStore.getState().setViewMode('3d');
    stills.captureMapStills.mockClear();
    const picture = installPictureRenderer();
    try {
      expect(await importBlueprintFile(text)).toBe(true);
      expect(picture.calls).toHaveLength(1);
      expect(stills.captureMapStills).toHaveBeenCalledOnce();
      return { flat: picture.calls[0]!.options, lifted: (stills.captureMapStills.mock.calls[0] as unknown as [unknown, unknown[]])[1][0] };
    } finally {
      picture.uninstall();
      useEditorStore.getState().setViewMode('2d');
    }
  }

  spec('BLUE-11', 'a blueprint saved with its pictures framed imports from its file with that framing', async () => {
    const sc = scene();
    open(sc.w);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,DRAWN');
    const framing = turnedFraming(sc.frame);
    try {
      const saved = await saveBlueprintTo(editor.lib(), sc.w.state, { frame: sc.frame, name: 'Terrace', author: 'Mei', folder: null, framing }, null);
      if (typeof saved === 'string') throw new Error(saved);
      await exportBlueprints([saved.id], { confirmNotice: async () => true });
      const [json] = download.downloadJSON.mock.calls[0] as [string, string];
      // The file carries the framing and no pictures.
      expect(json).not.toMatch(/data:image/);
      const file = JSON.parse(json) as { records: { id: string }[] };
      file.records[0]!.id = 'imp2';

      const drawn = await drawnFrom(JSON.stringify(file));
      expect(drawn.lifted).toEqual(framing.lifted);
      expect(drawn.flat.frame).toEqual(await flatCapture(sc, framing));
      expect(drawn.flat.frame).not.toEqual(await flatCapture(sc));
      expect(editor.lib().records().find((r) => r.id === 'imp2')!.framing).toMatchObject(framing);
    } finally { vi.restoreAllMocks(); }
  });

  spec('BLUE-11', 'a file written with pictures and no framing imports at the default framing', async () => {
    const sc = scene();
    open(sc.w);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,DRAWN');
    try {
      const foreign = 'data:image/png;base64,FOREIGN';
      const drawn = await drawnFrom(await readImportText(fileOf('Terrace', 'Mei', undefined, { thumbs: { flat: foreign, lifted: foreign } })) ?? '');
      expect(drawn.lifted).toMatchObject({ az: 35, el: 38 });
      expect(drawn.flat.frame).toEqual(await flatCapture(sc));
      expect(editor.lib().records()[0]!.framing).toBeUndefined();
    } finally { vi.restoreAllMocks(); }
  });

  spec('BLUE-11', 'a framing from another planet or a malformed one imports at the default framing', async () => {
    const sc = scene();
    open(sc.w);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,DRAWN');
    const framing = turnedFraming(sc.frame);
    try {
      const elsewhere = await drawnFrom(await readImportText(fileOf('Terrace', 'Mei', undefined, { framing: { ...framing, template: 'elsewhere' } })) ?? '');
      expect(elsewhere.lifted).toMatchObject({ az: 35, el: 38 });
      expect(elsewhere.flat.frame).toEqual(await flatCapture(sc));

      const text = JSON.parse(await readImportText(fileOf('Steps', 'Mei', undefined, { id: 'imp2', framing: { ...framing, template: sc.w.state.template.id } })) ?? '') as { records: { framing: { lifted: unknown } }[] };
      text.records[0]!.framing.lifted = { az: 'turned', el: 30, dist: 0.2 };
      const malformed = await drawnFrom(JSON.stringify(text));
      expect(malformed.lifted).toMatchObject({ az: 35, el: 38 });
      expect(editor.lib().records().map((r) => r.name)).toEqual(['Steps', 'Terrace']);
    } finally { vi.restoreAllMocks(); }
  });

  spec('BLUE-11', 'a framed blueprint imported with no map open gets its pictures with its framing once a map is open', async () => {
    const sc = scene();
    const framing = { ...turnedFraming(sc.frame), template: sc.w.state.template.id };
    await routeImport(fileOf('Terrace', 'Mei', undefined, { framing }), 'plots.json', ROUTING);
    open(sc.w);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,DRAWN');
    const picture = installPictureRenderer();
    const card = askBlankThumbs('imp1', ['flat']);
    try {
      await redrawBlankThumbs();
      expect(picture.calls).toHaveLength(1);
      expect(picture.calls[0]!.options.frame).toEqual(await flatCapture(sc, framing));
    } finally {
      card();
      picture.uninstall();
      vi.restoreAllMocks();
    }
  });

  spec('BLUE-11', 'a blueprint imported with no map open gets its pictures once a map is open and its card shows, drawn once', async () => {
    await routeImport(fileOf('Terrace', 'Mei'), 'plots.json', ROUTING);
    expect(editor.lib().records()[0]!.thumbs).toEqual({ flat: '', lifted: '' });

    const sc = scene();
    open(sc.w);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,DRAWN');
    const picture = installPictureRenderer();
    const cards = [askBlankThumbs('imp1'), askBlankThumbs('imp1')];
    try {
      await Promise.all([redrawBlankThumbs(), redrawBlankThumbs()]);
      expect(editor.lib().records()[0]!.thumbs.flat).toBe('data:image/png;base64,DRAWN');
      expect(picture.calls).toHaveLength(1);
    } finally {
      for (const release of cards) release();
      picture.uninstall();
      vi.restoreAllMocks();
    }
  });

  spec('BLUE-11', 'a blank picture waits for its card to show, and the cards shown are drawn smallest first', async () => {
    const sc = scene();
    // The scene's two road cells alone, against the whole 4 by 5 frame; imported first, so the
    // library lists it after the larger one.
    const small = captureBlueprint(sc.w.state, { x: sc.frame.x, y: sc.frame.y + 4, w: 2, h: 1 });
    if ('refusal' in small) throw new Error(small.refusal);
    await routeImport(fileOf('Steps', 'Mei', undefined, { id: 'imp2', savedAt: 2, body: small.body }), 'steps.json', ROUTING);
    await routeImport(fileOf('Terrace', 'Mei'), 'plots.json', ROUTING);
    await routeImport(fileOf('Unseen', 'Mei', undefined, { id: 'imp3', savedAt: 3 }), 'unseen.json', ROUTING);
    open(scene().w);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,DRAWN');
    const picture = installPictureRenderer();
    try {
      await redrawBlankThumbs();
      expect(picture.calls).toHaveLength(0);
      const cards = [askBlankThumbs('imp1'), askBlankThumbs('imp2')];
      await redrawBlankThumbs();
      for (const release of cards) release();
      const drawn = new Map(editor.lib().records().map((r) => [r.id, r.thumbs.flat]));
      expect(drawn).toEqual(new Map([['imp1', 'data:image/png;base64,DRAWN'], ['imp2', 'data:image/png;base64,DRAWN'], ['imp3', '']]));
      // The flat pictures frame their bodies: the 2 by 1 blueprint's was drawn first.
      const widths = picture.calls.map((c) => c.options.frame?.width ?? 0);
      expect(widths).toHaveLength(2);
      expect(widths[0]).toBeLessThan(widths[1]!);
    } finally {
      picture.uninstall();
      vi.restoreAllMocks();
    }
  });

  spec('BLUE-11', 'an owed 3D picture is drawn only once the map is shown in 3D', async () => {
    await routeImport(fileOf('Terrace', 'Mei'), 'plots.json', ROUTING);
    open(scene().w);
    useEditorStore.getState().setViewMode('2d');
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,DRAWN');
    stills.captureMapStills.mockClear();
    const picture = installPictureRenderer();
    const card = askBlankThumbs('imp1');
    try {
      await redrawBlankThumbs();
      expect(editor.lib().records()[0]!.thumbs).toEqual({ flat: 'data:image/png;base64,DRAWN', lifted: '' });
      expect(stills.captureMapStills).not.toHaveBeenCalled();

      useEditorStore.getState().setViewMode('3d');
      await redrawBlankThumbs();
      expect(editor.lib().records()[0]!.thumbs).toEqual({ flat: 'data:image/png;base64,DRAWN', lifted: 'data:image/png;base64,LIFTED' });
      expect(stills.captureMapStills).toHaveBeenCalledTimes(1);
      expect(picture.calls).toHaveLength(1);
    } finally {
      card();
      picture.uninstall();
      useEditorStore.getState().setViewMode('2d');
      vi.restoreAllMocks();
    }
  });

  spec('BLUE-11', 'pictures still owed when another planet opens are drawn on that planet', async () => {
    await routeImport(fileOf('Terrace', 'Mei'), 'plots.json', ROUTING);
    await routeImport(fileOf('Steps', 'Mei', undefined, { id: 'imp2', savedAt: 2 }), 'steps.json', ROUTING);
    open(scene().w);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,DRAWN');
    const picture = installPictureRenderer();
    const cards = [askBlankThumbs('imp1'), askBlankThumbs('imp2')];
    try {
      const owed = redrawBlankThumbs();
      // Another planet opens before the redraws asked for the first one run; its own watch asks again.
      const other = world('tafa');
      open(other);
      await Promise.all([owed, redrawBlankThumbs()]);
      expect(picture.calls.length).toBeGreaterThan(0);
      expect(picture.calls.every((c) => c.state.template === other.state.template)).toBe(true);
      expect(editor.lib().records().map((r) => r.thumbs.flat)).toEqual(['data:image/png;base64,DRAWN', 'data:image/png;base64,DRAWN']);
    } finally {
      for (const release of cards) release();
      picture.uninstall();
      vi.restoreAllMocks();
    }
  });

  spec('BLUE-11', 'a folder an import made opens once its review approves it, unless another folder was chosen since', async () => {
    let verdict: (v: { allowed: boolean }) => void = () => {};
    review.reviewText.mockImplementation(() => new Promise((resolve) => { verdict = resolve; }));
    await routeImport(fileOf('Terrace', 'Mei', 'Gardens'), 'plots.json', ROUTING);
    expect(useEditorStore.getState().blueprint.folder).toBeNull();
    const waiting = reviewBlueprintText();
    for (let i = 0; i < 3; i++) { await vi.waitFor(() => expect(review.reviewText.mock.calls.length).toBe(i + 1)); verdict({ allowed: true }); }
    await waiting;
    await vi.waitFor(() => expect(useEditorStore.getState().blueprint.folder).toBe('Gardens'));

    // A second import whose folder the person leaves for another before review approves it.
    review.reviewText.mockReset();
    review.reviewText.mockImplementation(() => new Promise((resolve) => { verdict = resolve; }));
    editor.lib().addFolder('Paths');
    await routeImport(fileOf('Steps', 'Mei', 'Ponds', { id: 'imp2', savedAt: 2 }), 'steps.json', ROUTING);
    useEditorStore.getState().setBlueprintUi({ folder: 'Paths' });
    const again = reviewBlueprintText();
    for (let i = 0; i < 3; i++) { await vi.waitFor(() => expect(review.reviewText.mock.calls.length).toBe(i + 1)); verdict({ allowed: true }); }
    await again;
    await vi.waitFor(() => expect(editor.lib().folders()).toContain('Ponds'));
    expect(useEditorStore.getState().blueprint.folder).toBe('Paths');
  });

  spec('BLUE-11', 'a folder waiting for review never opens, and a later file is not filed into it', async () => {
    review.reviewText.mockImplementation(() => new Promise(() => {}));
    await routeImport(fileOf('Terrace', 'Mei', 'Secret folder'), 'plots.json', ROUTING);
    expect(editor.lib().folders()).not.toContain('Secret folder');
    expect(useEditorStore.getState().blueprint.folder).toBeNull();

    // Even with the hidden folder left open, an older file without a folder lands under none.
    useEditorStore.getState().setBlueprintUi({ folder: 'Secret folder' });
    await routeImport(await olderFileOf('Steps', null, { id: 'imp2', savedAt: 2 }), 'steps.json', ROUTING);
    const steps = editor.lib().records().find((r) => r.id === 'imp2')!;
    expect(steps.folder).toBeNull();
    expect(shownBlueprints().every((r) => r.folder === null)).toBe(true);
    expect(useEditorStore.getState().blueprint.folder).toBeNull();
  });

  spec('BLUE-11', 'an older file without a folder lands in the shown folder open', async () => {
    editor.lib().addFolder('Gardens');
    useEditorStore.getState().setBlueprintUi({ folder: 'Gardens' });
    await routeImport(await olderFileOf('Terrace', 'Mei'), 'plots.json', ROUTING);
    expect(editor.lib().records()[0]!.folder).toBe('Gardens');
    expect(useEditorStore.getState().blueprint.folder).toBe('Gardens');
  });

  /** Opens a map whose pictures land only on the returned release, with `folder` open over the folders `held`. */
  async function slowPicturesIn(folder: string, held: string[]): Promise<{ release: () => void; done: () => void }> {
    for (const f of held) editor.lib().addFolder(f);
    useEditorStore.getState().setBlueprintUi({ folder });
    open(scene().w);
    useEditorStore.getState().setBlueprintUi({ folder });
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,DRAWN');
    let release!: () => void;
    const picture = installPictureRenderer(new Promise<void>((r) => { release = r; }));
    return { release, done: () => { picture.uninstall(); vi.restoreAllMocks(); } };
  }

  spec('BLUE-11', 'a folder opened while an older file without one is imported stays open, the file landing where it was dropped', async () => {
    const older = await olderFileOf('Terrace', 'Mei');
    const pictures = await slowPicturesIn('Gardens', ['Gardens', 'Paths']);
    try {
      const importing = importBlueprintFile(await readImportText(older) ?? '');
      useEditorStore.getState().setBlueprintUi({ folder: 'Paths' });
      pictures.release();
      expect(await importing).toBe(true);
      expect(editor.lib().records()[0]!.folder).toBe('Gardens');
      expect(useEditorStore.getState().blueprint.folder).toBe('Paths');
    } finally { pictures.done(); }
  });

  spec('BLUE-11', 'an older file without a folder whose folder is deleted while it is imported lands under none', async () => {
    const older = await olderFileOf('Terrace', 'Mei');
    const pictures = await slowPicturesIn('Gardens', ['Gardens']);
    try {
      const importing = importBlueprintFile(await readImportText(older) ?? '');
      expect(await deleteBlueprintFolder('Gardens')).toBe(true);
      pictures.release();
      expect(await importing).toBe(true);
      expect(editor.lib().folders()).toEqual([]);
      expect(editor.lib().records()[0]!.folder).toBeNull();
      expect(useEditorStore.getState().blueprint.folder).toBeNull();
    } finally { pictures.done(); }
  });

  spec('BLUE-11', 'a numbered default name stays put when another blueprint is saved', async () => {
    review.reviewText.mockImplementation(() => new Promise(() => {}));
    await routeImport(fileOf('Terrace', 'Mei'), 'plots.json', ROUTING);
    const id = editor.lib().records()[0]!.id;
    const shownName = (): string => shownBlueprints().find((r) => r.id === id)!.name;
    expect(shownName()).toBe(en('blueprint.default_name', { n: 1 }));
    const sc = scene();
    await saveBlueprintTo(editor.lib(), sc.w.state, { frame: sc.frame, name: 'Newer', author: null, folder: null }, null);
    expect(editor.lib().records()[0]!.name).toBe('Newer');
    expect(shownName()).toBe(en('blueprint.default_name', { n: 1 }));
    expect(shownBlueprint(editor.lib().records().find((r) => r.id === id)!).name).toBe(en('blueprint.default_name', { n: 1 }));
  });


  spec('BLUE-11', 'a refused name takes the numbered default its card showed', async () => {
    const sc = scene();
    await saveBlueprintTo(editor.lib(), sc.w.state, { frame: sc.frame, name: 'Newer', author: null, folder: null }, null);
    review.reviewText.mockImplementation(async (parts: { field: string }[]) => ({ allowed: parts[0]!.field !== 'blueprint-name' }));
    await routeImport(fileOf('Terrace', 'Mei'), 'plots.json', ROUTING);
    const id = editor.lib().records().find((r) => r.name === 'Terrace')!.id;
    const shown = shownBlueprints().find((r) => r.id === id)!.name;
    expect(shown).toBe(en('blueprint.default_name', { n: 1 }));
    await reviewBlueprintText();
    expect(editor.lib().records().find((r) => r.id === id)!.name).toBe(shown);
  });
});
