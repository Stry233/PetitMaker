// @vitest-environment jsdom
/** The share picture's words through its verb: they are the map's own, whatever options a caller
 *  hands over, and an image import's title and description stay on its picture. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultRegistry } from '../../../../rules';
import { createExecutor } from '../../../../state/executor';
import { attributionUnits } from '../../../../state/map/notes-attribution';
import { TerrainType, type GridState, type MapNotes } from '../../../../core/model/types';
import { makeState, setTerrain } from '../../../_support/map-state';
import { resetStore, setStoreState } from '../../../_support/store';
import { exportImage, openingExportOptions } from '../../../../editor/export/picture/image-export';
import { DEFAULT_FOOTER } from '../../../../io/export/footer-template';
import type { MapReview } from '../../../../editor/review/map-review';
import type { ReviewResult, TextPart } from '../../../../editor/review/text-review';
import { rangeLabels } from '../../../../io/export/run/excel-map';
import { useEditorStore } from '../../../../state/store';
import { setToastPresenter } from '../../../../platform/channels/toast-bus';
import { translateFor } from '../../../../i18n/context';
import { paintTerrainCommand } from '../../../../core/model/command-build';
import { ProvSource } from '../../../../core/provenance/types';
import { rect, world } from '../../../spec/_world';
import { ShareTooLargeError } from '../../../../io/share';

vi.mock('../../../../io/export/run/run-image-export', () => ({
  runImageExport: vi.fn(async () => ({ status: 'done', blob: new Blob(['png']), carriesCode: false })),
}));
vi.mock('../../../../io/export/download', async (orig) => ({ ...(await orig<typeof import('../../../../io/export/download')>()), downloadBlob: vi.fn() }));
vi.mock('../../../../io/share', async (orig) => ({ ...(await orig<typeof import('../../../../io/share')>()), buildShareCode: vi.fn(async () => null) }));
import { buildShareCode, importFromPayload } from '../../../../io/share';
import { encodeMapPayload } from '../../../../io/share/codec/payload';
import { CURRENT_VERSION } from '../../../../io/save/format';
import { shareCodeKey, type ShareCodeAsset } from '../../../../editor/export/picture/share-code';
import { shownPlanetName } from '../../../../editor/planet/planet-names';
import { runImageExport } from '../../../../io/export/run/run-image-export';
import { downloadBlob } from '../../../../io/export/download';

function hooks() {
  return {
    signal: new AbortController().signal,
    checkMap: vi.fn(async () => ({ status: 'clear' }) as MapReview),
    checkText: vi.fn(async (_parts: TextPart[]) => ({ allowed: true }) as ReviewResult),
    begin: vi.fn(async () => {}),
    reviewing: vi.fn(),
    progress: vi.fn(),
    confirmNotice: vi.fn(async () => true),
  };
}

/** Opens a map with `notes`; with `imported`, as an image import whose own words those were. */
function openMap(notes: MapNotes, imported?: MapNotes): GridState {
  const state = makeState(8, 8);
  setTerrain(state, 2, 2, TerrainType.Mountain, 1);
  state.notes = notes;
  if (imported) state.imageAttribution = { version: 1, templateId: state.template.id, notes: imported, units: attributionUnits(state) };
  setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en', exportedAt: null });
  return state;
}

/** Exports with the options a window opens on, which carry no words, and returns the options the picture was composed with. */
async function exported(withoutText = false) {
  const h = hooks();
  const outcome = await exportImage({ options: openingExportOptions(), withoutText, previewCode: null, site: 'https://example.test' }, h);
  const composed = vi.mocked(runImageExport).mock.calls.map(([, input]) => input.options);
  return { outcome, composed, checked: h.checkText.mock.calls.flatMap(([parts]) => parts) };
}

beforeEach(() => {
  resetStore();
  localStorage.clear();
  vi.mocked(runImageExport).mockClear();
  vi.mocked(downloadBlob).mockClear();
  vi.mocked(buildShareCode).mockClear();
});

describe('exportImage', () => {
  it('[FILE-27] keeps an image import\'s title and description on the picture, whatever a caller\'s options say', async () => {
    openMap({}, { title: 'Harbour town', description: 'By its first maker' });
    const { outcome, composed, checked } = await exported();
    expect(outcome.status).toBe('done');
    expect(composed).toHaveLength(1);
    expect(composed[0]).toMatchObject({ title: 'Harbour town', description: 'By its first maker' });
    expect(checked).toEqual(expect.arrayContaining([{ field: 'title', text: 'Harbour town' }, { field: 'description', text: 'By its first maker' }]));
    expect(downloadBlob).toHaveBeenCalledOnce();
  });

  it('draws the map\'s own title and description for a caller that hands over none', async () => {
    openMap({ title: 'Orchard', description: 'Apples by the river' });
    const { composed, checked } = await exported();
    expect(composed[0]).toMatchObject({ title: 'Orchard', description: 'Apples by the river' });
    expect(checked).toEqual(expect.arrayContaining([{ field: 'title', text: 'Orchard' }]));
  });

  it('leaves the words out only when asked to, and never on an image import that keeps its own', async () => {
    openMap({ title: 'Orchard', description: 'Apples by the river' });
    const plain = await exported(true);
    expect(plain.composed[0]).toMatchObject({ title: '', description: '', footerTemplate: DEFAULT_FOOTER });
    expect(plain.checked).toEqual([]);

    vi.mocked(runImageExport).mockClear();
    openMap({}, { title: 'Harbour town' });
    const held = await exported(true);
    expect(held.outcome.status).toBe('stopped');
    expect(held.composed).toHaveLength(0);
  });

  it('[UI-18] builds the code of a picture without added text from the map without its title and description, never from the preview\'s band', async () => {
    const state = world().state;
    state.notes = { title: 'Held title', description: 'Held description' };
    setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en', exportedAt: null });
    const createdAt = new Date().toISOString();
    const canvas = { width: 1600 } as HTMLCanvasElement;
    const page = { width: 1600, rest: 1404 };
    const previewCode: ShareCodeAsset = { canvas, createdAt, builtKey: shareCodeKey(1600, createdAt, shownPlanetName(state.template, 'en'), page), notices: [] };
    const bands: unknown[] = [];
    vi.mocked(runImageExport).mockImplementationOnce(async (_host, input) => {
      bands.push(await input.shareCode(1600, page));
      return { status: 'done', blob: new Blob(['png']), carriesCode: true, codeTooSmall: false, codeNotice: null };
    });
    const outcome = await exportImage({ options: openingExportOptions(), withoutText: true, previewCode, site: 'https://example.test' }, hooks());
    expect(outcome.status).toBe('done');
    expect(bands).toEqual([null]);
    expect(buildShareCode).toHaveBeenCalledOnce();
    const coded = vi.mocked(buildShareCode).mock.calls[0]![0];
    const back = await importFromPayload(await encodeMapPayload(coded, null, { appVersion: 'test', saveVersion: CURRENT_VERSION }));
    if (!back.ok || back.kind !== 'map') throw new Error('the code did not read back as a map');
    expect(back.state.notes?.title ?? '').toBe('');
    expect(back.state.notes?.description ?? '').toBe('');
    expect(state.notes).toEqual({ title: 'Held title', description: 'Held description' });
  });

  it('[FILE-46] marks the map exported for a picture of the whole map, never for a picture of a range', async () => {
    const state = openMap({});
    useEditorStore.getState().setShareRange({ part: true, ...rangeLabels(state.template, { x: 0, y: 0, width: 1, height: 1 })! });
    const ranged = await exportImage({ options: openingExportOptions(), withoutText: false, previewCode: null, site: 'https://example.test', ranged: true }, hooks());
    expect(ranged.status).toBe('done');
    expect(vi.mocked(runImageExport).mock.calls[0]![1].range).not.toBeNull();
    expect(useEditorStore.getState().exportedAt).toBeNull();

    useEditorStore.getState().setShareRange({ ...useEditorStore.getState().shareRange, part: false });
    expect((await exportImage({ options: openingExportOptions(), withoutText: false, previewCode: null, site: 'https://example.test', ranged: true }, hooks())).status).toBe('done');
    expect(useEditorStore.getState().exportedAt).not.toBeNull();
  });

  it('[FILE-46] composes a picture of a range with the origin of the range alone', async () => {
    const w = world();
    const at = w.openGround(26, 6);
    if (!w.stroke(rect(at, 3, 3), TerrainType.Mountain, 1).ok) throw new Error('the mountain was refused');
    const executor = w.sandbox.executor;
    const far = rect({ x: at.x + 24, y: at.y }, 3, 3);
    executor.transaction({ source: { source: ProvSource.AiWrite } }, () => executor.execute(paintTerrainCommand(far, TerrainType.Mountain, 1)));
    expect(executor.getProvenanceSummary().containsAi).toBe(true);
    setStoreState({ gridState: w.state, commandExecutor: executor, locale: 'en', exportedAt: null });
    useEditorStore.getState().setShareRange({ part: true, ...rangeLabels(w.state.template, { x: at.x, y: at.y, width: 1, height: 1 })! });
    const outcome = await exportImage({ options: openingExportOptions(), withoutText: false, previewCode: null, site: 'https://example.test', ranged: true }, hooks());
    expect(outcome.status).toBe('done');
    expect(vi.mocked(runImageExport).mock.calls[0]![1].summary.containsAi).toBe(false);
  });

  it('[FILE-30] refuses a picture that came out unusable with an error, and downloads nothing', async () => {
    openMap({ title: 'Garden' });
    vi.mocked(runImageExport).mockResolvedValueOnce({ status: 'bad-image' });
    const toasts: Array<[string, string | undefined]> = [];
    const stop = setToastPresenter((text, kind) => toasts.push([text, kind]));
    try {
      const { outcome } = await exported();
      expect(outcome.status).toBe('failed');
    } finally {
      stop();
    }
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(toasts).toEqual([[translateFor('en', 'toast.export_image_unusable'), 'error']]);
  });

  it.each([
    [new ShareTooLargeError('Annotations exceed the densest PetitGlyph profile.', true), 'toast.export_code_annotations_too_large'],
    [new ShareTooLargeError('Map payload exceeds the densest PetitGlyph profile.'), 'toast.export_code_too_large'],
    [new Error('other'), 'toast.export_code_failed'],
  ] as const)('[FILE-24] refuses an export whose code could not be built, naming what did not fit, and downloads nothing: %s', async (error, toast) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    openMap({ title: 'Garden' });
    vi.mocked(runImageExport).mockResolvedValueOnce({ status: 'code-failed', error });
    const toasts: Array<[string, string | undefined]> = [];
    const stop = setToastPresenter((text, kind) => toasts.push([text, kind]));
    try {
      const { outcome } = await exported();
      expect(outcome.status).toBe('failed');
    } finally {
      stop();
    }
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(toasts).toEqual([[translateFor('en', toast), 'error']]);
  });
});
