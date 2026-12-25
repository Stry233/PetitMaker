// @vitest-environment jsdom
/**
 * Where a download does not reach the player the app starts none, reports nothing exported and leaves
 * the map's exported mark alone, for every file it hands out; where pictures copy there, a picture
 * the player asked for is copied instead.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { getMapTemplate } from '../../../config/maps';
import { createGridState } from '../../../core/model/planet/template';
import { exportSessionLog } from '../../../agent/panel/verbs';
import { downloadKeymap, downloadStoredMapText, exportView3d, offersView3dStill } from '../../../editor/export/files';
import { __setLiveMaps } from '../../../editor/live/tab-map';
import { runCommand } from '../../../editor/commands/run';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend } from '../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { storedSave } from '../../_support/stored-maps';
import { tabWorld } from '../../_support/tab-world';
import { exportJson } from '../../../editor/export/json-export';
import { inspectMapLink } from '../../../io/import/file';
import { exportExcelMap } from '../../../editor/export/excel-map';
import { translateFor } from '../../../i18n/context';
import { setToastPresenter, type ToastAction } from '../../../platform/channels/toast-bus';
import { __setPlaceTraits, type PlaceTraits } from '../../../platform/host/web-host-place';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor } from '../../../state/executor';
import { useEditorStore } from '../../../state/store';
import { setStoreState } from '../../_support/store';
import { reviewText } from '../../../pipelines/moderation/text/run/reviewer';

vi.mock('../../../pipelines/moderation/text/run/reviewer', async (original) => ({
  ...await original<typeof import('../../../pipelines/moderation/text/run/reviewer')>(), reviewText: vi.fn(),
}));

// The map check passes, so a link the notice copies says only that it was copied.
vi.mock('../../../editor/review/map-capture', async () => {
  const { useEditorStore: store } = await import('../../../state/store');
  return {
    captureReviewViews: async (illustration: boolean, annotations = true) => [
      { width: 1, height: 1, pixels: new Uint8ClampedArray(4), illustration, annotations, map: store.getState().gridState },
    ],
  };
});
vi.mock('../../../pipelines/moderation', async (original) => ({
  ...await original<typeof import('../../../pipelines/moderation')>(),
  reviewMap: async () => ({ status: 'clear' }),
}));

const DESKTOP: PlaceTraits = { downloads: 'never', pictureCopy: true, textCopy: true };
const PHONE_APP: PlaceTraits = { downloads: 'untold', pictureCopy: false, textCopy: true };
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
/** QQ Browser 20.9 on Android 14, the agent of the run in which a map file was not saved. */
const QQ_BROWSER_PHONE = 'Mozilla/5.0 (Linux; U; Android 14; zh-cn; sdk_gphone64_arm64 Build/UE1A.230829.050) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/121.0.6167.71 MQQBrowser/20.9 Mobile Safari/537.36 COVC/049003';
const WECHAT = 'Mozilla/5.0 (Linux; Android 14; V2307A Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/122.0.6261.120 Mobile Safari/537.36 XWEB/1220133 MMWEBSDK/20240301 MicroMessenger/8.0.47.2560(0x28002F35) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64';
/** WeChat on an iPhone: another app's built-in browser, on WebKit. */
const WECHAT_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.47(0x18002f2c) NetType/WIFI Language/zh_CN';
const said = (key: Parameters<typeof translateFor>[1]): string => translateFor('en', key);
/** A map file of the map and its annotations alone. */
const SECTIONS = { annotations: true, catalog: false, conversation: false, notes: false, generation: false, provenance: false, history: false, session: false, stats: false, pretty: false, historyDepth: 'all', notesTurned: false } as const;
const clipboard = { writeText: vi.fn(async (_text: string) => {}), write: vi.fn(async (_items: unknown[]) => {}) };
let toasts: string[] = [];
/** The press each notice offered, by the notice's place in `toasts`. */
let answers: (ToastAction | undefined)[] = [];
let stopToasts = (): void => {};

beforeEach(() => {
  const state = createGridState(getMapTemplate('hexia'));
  setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en', exportedAt: null });
  toasts = [];
  answers = [];
  stopToasts = setToastPresenter((text, _type, action) => { toasts.push(text); answers.push(action); });
  clipboard.write.mockClear();
  clipboard.writeText.mockClear();
  vi.mocked(reviewText).mockReset().mockResolvedValue({ allowed: true });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
  vi.stubGlobal('ClipboardItem', class { items: unknown; constructor(items: unknown) { this.items = items; } });
  URL.createObjectURL = vi.fn(() => 'blob:file');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => {
  stopToasts();
  __setLiveMaps();
  __setPlaceTraits(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A stored map this build cannot read, in the page's library; answers its id. */
async function unreadableMap(): Promise<string> {
  const backend = memoryMapBackend();
  const state = createGridState(getMapTemplate('hexia'));
  const { id } = await createMapLibrary(backend).create(storedSave(state), mapFacts(state));
  await backend.putEntry(id, { format: 'something newer' });
  __setLiveMaps(createMapLibrary(backend), tabWorld().open().ports);
  return id;
}

const jsonHooks = () => ({
  signal: new AbortController().signal,
  checkMap: async () => ({ status: 'clear' as const }),
  cancelMapCheck: () => {},
  checkText: async () => ({ allowed: true as const }),
  confirmNotice: vi.fn(async () => true),
  begin: async () => {},
});

describe('a file the place cannot deliver', () => {
  spec('FILE-57', 'is not started as a map file: no notice is asked, nothing is called exported and the map keeps its mark', async () => {
    __setPlaceTraits(DESKTOP);
    const hooks = jsonHooks();
    const outcome = await exportJson({ sections: SECTIONS, notes: null }, hooks as never);
    expect(outcome.status).toBe('stopped');
    expect(hooks.confirmNotice).not.toHaveBeenCalled();
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
    expect(toasts).toEqual([said('delivery.no_files')]);
    expect(useEditorStore.getState().exportedAt).toBeNull();
  });

  spec('FILE-57', 'is not started as a keyboard shortcuts file, an assistant log or a terrain workbook either', async () => {
    __setPlaceTraits(DESKTOP);
    downloadKeymap({});
    exportSessionLog();
    const workbook = await exportExcelMap({} as never, { checkText: async () => ({ allowed: true }), confirmNotice: async () => true } as never);
    expect(workbook.status).toBe('stopped');
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
    expect(toasts).toEqual([said('delivery.no_files'), said('delivery.no_files'), said('delivery.no_files')]);
  });

  spec('FILE-57', 'copies the 3D still where pictures copy, and downloads it where the page cannot tell that a download arrives', async () => {
    const view = { captureImage: () => PNG, captureFramed: () => PNG };
    __setPlaceTraits(DESKTOP);
    expect(offersView3dStill()).toBe(true);
    expect(await exportView3d(view, { confirmNotice: async () => true })).toBe(true);
    expect(clipboard.write).toHaveBeenCalledOnce();
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
    expect(toasts).toEqual([said('delivery.picture_copied')]);
    __setPlaceTraits(PHONE_APP);
    expect(offersView3dStill()).toBe(true);
    expect(await exportView3d(view, { confirmNotice: async () => true })).toBe(true);
    expect(clipboard.write).toHaveBeenCalledOnce();
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
    expect(toasts.at(-1)).toBe(said('delivery.download_started'));
  });

  spec('FILE-57', 'where the page cannot tell that a download arrives, starts it as in a browser and says only that it was started', async () => {
    __setPlaceTraits(PHONE_APP);
    const hooks = jsonHooks();
    const outcome = await exportJson({ sections: SECTIONS, notes: null }, hooks);
    expect(outcome.status).toBe('done');
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
    expect(toasts).toEqual([said('delivery.download_started')]);
    expect(toasts).not.toContain(said('toast.exported_json'));
    expect(useEditorStore.getState().exportedAt).not.toBeNull();
    downloadKeymap({});
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(2);
    expect(toasts.at(-1)).toBe(said('delivery.download_started_file'));
  });

  spec('FILE-57', 'the notice after a map file whose arrival is unknown carries the map link as its answer, and a press copies it', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(WECHAT_IPHONE);
    __setPlaceTraits(null);
    await exportJson({ sections: SECTIONS, notes: null }, jsonHooks());
    expect(toasts).toEqual([said('delivery.download_started')]);
    expect(answers[0]).toMatchObject({ label: said('delivery.copy_link'), shelf: true });
    answers[0]!.run();
    // In WebKit the write starts in the press, before anything is awaited.
    expect(clipboard.write).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(toasts.at(-1)).toBe(said('delivery.link_copied')));
    expect(useEditorStore.getState().modals.share).toBe(false);
  });

  spec('FILE-57', 'the notice\'s answer copies no link whose title the text check holds, and opens Save and share at the file instead', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(WECHAT);
    __setPlaceTraits(null);
    useEditorStore.getState().setMapNotes({ title: 'garden.example.com' });
    await exportJson({ sections: { ...SECTIONS, notes: true }, notes: { title: 'garden.example.com' } }, jsonHooks());
    vi.mocked(reviewText).mockReset().mockResolvedValue({ allowed: false, reason: 'website', fields: ['title'] });
    answers[0]!.run();
    await vi.waitFor(() => expect(useEditorStore.getState().modals.share).toBe(true));
    expect(useEditorStore.getState().shareTarget).toBe('keep');
    expect(clipboard.writeText).not.toHaveBeenCalled();
    expect(clipboard.write).not.toHaveBeenCalled();
    expect(toasts).toEqual([said('delivery.download_started')]);
    useEditorStore.getState().setModal('share', false);
  });

  spec('FILE-57', 'the answer after a map file written without its title and annotations copies a link without them, and waits on no text check', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(WECHAT);
    __setPlaceTraits(null);
    useEditorStore.getState().setMapNotes({ title: 'garden.example.com' });
    useEditorStore.getState().gridState!.annotations = { items: [{ kind: 'chip', id: 'garden', tag: 'garden', x: 2, y: 3, size: 'm', color: '#B4D8A2' }], visible: true, locked: false };
    await exportJson({ sections: { ...SECTIONS, annotations: false }, notes: null }, jsonHooks());
    vi.mocked(reviewText).mockReset().mockResolvedValue({ allowed: false, reason: 'website', fields: ['title'] });
    answers[0]!.run();
    await vi.waitFor(() => expect(toasts.at(-1)).toBe(said('delivery.link_copied')));
    expect(reviewText).not.toHaveBeenCalled();
    expect(useEditorStore.getState().modals.share).toBe(false);
    const link = new URL(clipboard.writeText.mock.calls[0]![0]);
    const opened = await inspectMapLink(new URLSearchParams(link.hash.slice(1)).get('map')!);
    if (opened.status !== 'ready') throw new Error(`link refused: ${opened.status}`);
    expect(opened.preview.state.notes).toBeUndefined();
    expect(opened.preview.state.annotations?.items ?? []).toHaveLength(0);
  });

  spec('FILE-57', 'a notice about a file the map link does not carry offers no answer', () => {
    __setPlaceTraits(PHONE_APP);
    downloadKeymap({});
    expect(toasts).toEqual([said('delivery.download_started_file')]);
    expect(answers).toEqual([undefined]);
  });

  spec('FILE-57', 'on the app\'s own site in an app\'s built-in browser, starts the map file and claims only that the download was started', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(WECHAT);
    __setPlaceTraits(null);
    const hooks = jsonHooks();
    const outcome = await exportJson({ sections: SECTIONS, notes: null }, hooks);
    expect(outcome.status).toBe('done');
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
    expect(toasts).toEqual([said('delivery.download_started')]);
    expect(toasts).not.toContain(said('toast.exported_json'));
    expect(useEditorStore.getState().exportedAt).not.toBeNull();
  });

  spec('FILE-57', 'on the app\'s own site in a browser measured to save nothing, says the same in the words for a player who is in a browser already', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(QQ_BROWSER_PHONE);
    __setPlaceTraits(null);
    const outcome = await exportJson({ sections: SECTIONS, notes: null }, jsonHooks());
    expect(outcome.status).toBe('done');
    expect(toasts).toEqual([said('delivery.download_started_elsewhere')]);
    downloadKeymap({});
    expect(toasts.at(-1)).toBe(said('delivery.download_started_file_elsewhere'));
    expect(said('delivery.download_started_elsewhere')).not.toBe(said('delivery.download_started'));
  });

  spec('FILE-57', 'still downloads where a download reaches the player', async () => {
    downloadKeymap({});
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
    expect(toasts).toEqual([]);
  });
});

describe('the stored text of a map this version cannot read', () => {
  spec('FILE-57', 'is not started where the place delivers no file: no notice is asked and the player is told what to do instead', async () => {
    const id = await unreadableMap();
    __setPlaceTraits(DESKTOP);
    const confirmNotice = vi.fn(async () => true);
    expect(await downloadStoredMapText(id, { confirmNotice })).toBe('held');
    expect(confirmNotice).not.toHaveBeenCalled();
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
    expect(toasts).toEqual([said('delivery.no_files')]);
  });

  spec('FILE-57', 'where the page cannot tell that a download arrives, is started and said to be started only', async () => {
    const id = await unreadableMap();
    __setPlaceTraits(PHONE_APP);
    expect(await downloadStoredMapText(id, { confirmNotice: async () => true })).toBe('written');
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
    expect(toasts).toEqual([said('delivery.download_started_file')]);
  });

  spec('FILE-57', 'is downloaded only once the export notice was accepted, by a control and by any other caller of the command', async () => {
    const id = await unreadableMap();
    expect(await downloadStoredMapText(id, { confirmNotice: async () => false })).toBe('declined');
    // A caller whose context shows no notice exports nothing.
    expect(await runCommand('maps.download', { map: id }, { toggleMenu: () => {} })).toMatchObject({ ok: false });
    expect(await runCommand('maps.download', { map: id }, { toggleMenu: () => {}, exportNotice: async () => false })).toMatchObject({ ok: false });
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
    expect(await runCommand('maps.download', { map: id }, { toggleMenu: () => {}, exportNotice: async () => true })).toMatchObject({ ok: true });
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
    expect(toasts).toEqual([]);
  });

  spec('FILE-57', 'tells any other caller of the command only that the download was started, where the page cannot tell that it arrives', async () => {
    const id = await unreadableMap();
    __setPlaceTraits(PHONE_APP);
    const outcome = await runCommand('maps.download', { map: id }, { toggleMenu: () => {}, exportNotice: async () => true });
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
    expect(outcome).toMatchObject({ ok: true, result: expect.stringContaining('started') });
    expect(outcome).not.toMatchObject({ result: expect.stringContaining('was downloaded') });
  });
});
