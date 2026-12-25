// @vitest-environment jsdom
/**
 * Save and share where the package runs in a place whose downloads do not reach the player: the window
 * offers what reaches them there, a copied picture where pictures copy and a copied map link, and says
 * nothing was exported to a file.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { ShareWindow } from '../../../ui/chrome/modals/export/ShareWindow';
import { SECTION_LABELS } from '../../../io/save/facts';
import { I18nProvider, translateFor } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor } from '../../../state/executor';
import { setStoreState } from '../../_support/store';
import { getMapTemplate } from '../../../config/maps';
import { createGridState } from '../../../core/model/planet/template';
import type { MapNotes } from '../../../core/model/types';
import { runImageExport } from '../../../io/export/run/run-image-export';
import { inspectMapLink } from '../../../io/import/file';
import { canonicalize } from '../../../io/save/canonical';
import { LEGAL } from '../../../legal/config';
import { setToastPresenter, type ToastAction } from '../../../platform/channels/toast-bus';
import { __setPlaceTraits, type PlaceTraits } from '../../../platform/host/web-host-place';
import { reviewText } from '../../../pipelines/moderation/text/run/reviewer';
import { tellMapDownload } from '../../../editor/export/delivery/map-download-notice';
import { captureImageAttribution } from '../../../io/save/sections/image-attribution';
import { forgetMapReview } from '../../../editor/review/map-review';

vi.mock('../../../pipelines/moderation/text/run/reviewer', async (original) => ({
  ...await original<typeof import('../../../pipelines/moderation/text/run/reviewer')>(), reviewText: vi.fn(),
}));
vi.mock('../../../ui/chrome/modals/review/ExportNotice', () => ({
  useExportNotice: () => ({ request: async () => true, notice: null }),
}));
vi.mock('../../../io/export/run/run-image-export', () => ({
  runImageExport: vi.fn(async () => ({ status: 'done', blob: new Blob(['png'], { type: 'image/png' }), carriesCode: true, codeTooSmall: false, codeNotice: null })),
}));
// The on-device map check, answered as it answers in this environment unless a test says otherwise.
// The on-device map check: its capture names what it read (the map as it stood, the notes, the
// illustration) and its verdict is the test's, by default a pass for the map alone and, for the
// picture, that the check could not finish, as it answers in this environment.
const mapCheck = vi.hoisted(() => {
  type Views = { illustration: boolean; annotations: boolean; map: unknown };
  const real = async (views: Views, _signal: AbortSignal): Promise<{ status: string; kind?: string }> =>
    ({ status: views.illustration ? 'unavailable' : 'clear' });
  return { review: vi.fn(real), real };
});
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
  reviewMap: (views: { illustration: boolean; annotations: boolean; map: unknown }[], signal: AbortSignal) => mapCheck.review(views[0]!, signal),
}));

/** The desktop client, where no download arrives, and the Android app, where the page cannot tell. */
const DESKTOP: PlaceTraits = { downloads: 'never', pictureCopy: true, textCopy: true };
const PHONE_APP: PlaceTraits = { downloads: 'untold', pictureCopy: false, textCopy: true };
/** WeChat on an iPhone: another app's built-in browser, on WebKit. */
const WECHAT_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.47(0x18002f2c) NetType/WIFI Language/zh_CN';
/** QQ Browser 20.9 on Android 14, the agent of the run in which a map file was not saved. */
const QQ_BROWSER_PHONE = 'Mozilla/5.0 (Linux; U; Android 14; zh-cn; sdk_gphone64_arm64 Build/UE1A.230829.050) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/121.0.6167.71 MQQBrowser/20.9 Mobile Safari/537.36 COVC/049003';

const said = (key: Parameters<typeof translateFor>[1]): string => translateFor('en', key);
const Wrapper = ({ children }: { children: React.ReactNode }) => <I18nProvider>{children}</I18nProvider>;
/** A blob's text, read the way jsdom offers. */
const textOf = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsText(blob);
});
/** The texts that reached the clipboard. A written item's value may be a promise, as an engine has
 *  it: the write waits for it and is refused with what it threw. */
let copiedText: string[] = [];
const clipboard = {
  writeText: vi.fn(async (text: string) => { copiedText.push(text); }),
  write: vi.fn(async (items: unknown[]) => {
    for (const item of items as { items: Record<string, Blob | Promise<Blob>> }[]) {
      const values = await Promise.all(Object.entries(item.items).map(async ([kind, value]) => [kind, await value] as const));
      for (const [kind, value] of values) if (kind === 'text/plain') copiedText.push(await textOf(value));
    }
  }),
};
let toasts: string[] = [];
let stopToasts = (): void => {};

/** `fromPicture` opens a map imported from a picture whose title and description it still holds. */
function openShareWindow(section: 'keep' | 'friend', notes?: MapNotes, { fromPicture = false } = {}) {
  const state = createGridState(getMapTemplate('hexia'));
  if (notes) state.notes = notes;
  if (fromPicture) state.imageAttribution = captureImageAttribution(state);
  setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en', exportedAt: null });
  useEditorStore.getState().openShare(section);
  render(<ShareWindow />, { wrapper: Wrapper });
  return state;
}

const pressWhenReady = async (name: string) => {
  const button = await screen.findByRole('button', { name }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  await act(async () => { fireEvent.click(button); });
};

beforeEach(() => {
  localStorage.clear();
  toasts = [];
  stopToasts = setToastPresenter((text) => { toasts.push(text); });
  copiedText = [];
  clipboard.writeText.mockClear();
  clipboard.write.mockClear();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
  vi.stubGlobal('ClipboardItem', class { items: unknown; constructor(items: unknown) { this.items = items; } });
  vi.mocked(runImageExport).mockClear();
  vi.mocked(reviewText).mockReset().mockResolvedValue({ allowed: true });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  stopToasts();
  __setPlaceTraits(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useEditorStore.getState().setModal('share', false);
});

describe('Save and share where no download reaches the player', () => {
  spec('UI-123', 'copies the finished picture on a second press where pictures copy, and says it was copied, not exported', async () => {
    __setPlaceTraits(DESKTOP);
    openShareWindow('friend');
    expect(screen.queryByRole('button', { name: said('export.btn_export') })).toBeNull();
    await pressWhenReady(said('delivery.copy_picture'));
    await waitFor(() => expect(runImageExport).toHaveBeenCalledOnce());
    expect(clipboard.write).not.toHaveBeenCalled();
    await pressWhenReady(said('delivery.tap_to_copy'));
    await waitFor(() => expect(clipboard.write).toHaveBeenCalledOnce());
    await waitFor(() => expect(toasts).toContain(said('delivery.picture_copied')));
    expect(toasts).not.toContain(said('toast.exported_embedded'));
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
    expect(useEditorStore.getState().exportedAt).toBeNull();
  });

  spec('UI-123', 'keeps the control armed and says so when the clipboard refuses the picture', async () => {
    __setPlaceTraits(DESKTOP);
    clipboard.write.mockRejectedValueOnce(new Error('NotAllowedError'));
    openShareWindow('friend');
    await pressWhenReady(said('delivery.copy_picture'));
    await pressWhenReady(said('delivery.tap_to_copy'));
    await waitFor(() => expect(toasts).toContain(said('delivery.picture_copy_failed')));
    await pressWhenReady(said('delivery.tap_to_copy'));
    await waitFor(() => expect(toasts).toContain(said('delivery.picture_copied')));
  });

  spec('UI-123', 'keeps the export and stands the map link beside it where the page cannot tell that a download arrives', async () => {
    __setPlaceTraits(PHONE_APP);
    openShareWindow('friend');
    await screen.findByRole('button', { name: said('export.btn_export') });
    await screen.findByRole('button', { name: said('delivery.copy_link') });
    expect(screen.queryByRole('button', { name: said('delivery.copy_picture') })).toBeNull();
    cleanup();
    const state = openShareWindow('keep');
    await screen.findByRole('button', { name: said('export.json_btn_export') });
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(1));
    const link = new URL(copiedText[0]!);
    const opened = await inspectMapLink(new URLSearchParams(link.hash.slice(1)).get('map')!);
    if (opened.status !== 'ready') throw new Error(`link refused: ${opened.status}`);
    expect(canonicalize(opened.preview.state).cells).toEqual(canonicalize(state).cells);
  });

  spec('UI-123', 'on the app\'s own site in QQ Browser on a phone, keeps both exports, stands the map link beside each and sends the link to another browser', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(QQ_BROWSER_PHONE);
    __setPlaceTraits(null);
    openShareWindow('friend');
    await screen.findByRole('button', { name: said('export.btn_export') });
    await screen.findByRole('button', { name: said('delivery.copy_link') });
    expect(screen.queryByRole('button', { name: said('delivery.copy_picture') })).toBeNull();
    cleanup();
    openShareWindow('keep');
    await screen.findByRole('button', { name: said('export.json_btn_export') });
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(toasts).toContain(said('delivery.link_copied_elsewhere')));
    expect(toasts).not.toContain(said('delivery.link_copied'));
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });

  spec('UI-123', 'copies a link to the deployment\'s own site that opens the same map, in place of the map file', async () => {
    __setPlaceTraits(DESKTOP);
    const state = openShareWindow('keep');
    expect(screen.queryByRole('button', { name: said('export.json_btn_export') })).toBeNull();
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(1));
    const link = new URL(copiedText[0]!);
    expect(link.origin).toBe(LEGAL.canonicalOrigin);
    expect(link.search).toBe('');
    const opened = await inspectMapLink(new URLSearchParams(link.hash.slice(1)).get('map')!);
    if (opened.status !== 'ready') throw new Error(`link refused: ${opened.status}`);
    expect(canonicalize(opened.preview.state).cells).toEqual(canonicalize(state).cells);
    await waitFor(() => expect(toasts).toContain(said('delivery.link_copied')));
    expect(toasts).not.toContain(said('toast.exported_json'));
    expect(useEditorStore.getState().exportedAt).toBeNull();
  });

  spec('UI-123', 'in WebKit starts the copy inside the press, before the check of its words has answered, and lands the link once it has', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(WECHAT_IPHONE);
    __setPlaceTraits(null);
    let answer = (_result: { allowed: true }): void => {};
    vi.mocked(reviewText).mockReset().mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    openShareWindow('friend');
    fireEvent.change(screen.getByRole('textbox', { name: said('export.field_title') }), { target: { value: 'A quiet garden' } });
    await pressWhenReady(said('delivery.copy_link'));
    expect(clipboard.write).toHaveBeenCalledOnce();
    expect(copiedText).toEqual([]);
    await act(async () => { answer({ allowed: true }); });
    await waitFor(() => expect(copiedText).toHaveLength(1));
    expect(new URL(copiedText[0]!).origin).toBe(LEGAL.canonicalOrigin);
    await waitFor(() => expect(toasts).toContain(said('delivery.link_copied')));
  });

  spec('UI-123', 'holds the link while the text check refuses the words it carries', async () => {
    __setPlaceTraits(DESKTOP);
    vi.mocked(reviewText).mockReset().mockResolvedValue({ allowed: false, reason: 'website', fields: ['title'] });
    openShareWindow('friend');
    fireEvent.change(screen.getByRole('textbox', { name: said('export.field_title') }), { target: { value: 'garden.example.com' } });
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(copiedText).toEqual([]);
    expect(toasts).toEqual([]);
  });

  spec('UI-123', 'sends the picture without its words the way the refused one was going', async () => {
    __setPlaceTraits(DESKTOP);
    vi.mocked(reviewText).mockReset().mockResolvedValue({ allowed: false, reason: 'website', fields: ['title'] });
    openShareWindow('friend');
    fireEvent.change(screen.getByRole('textbox', { name: said('export.field_title') }), { target: { value: 'garden.example.com' } });
    await pressWhenReady(said('delivery.copy_picture'));
    await pressWhenReady(said('export.review.without_text'));
    await waitFor(() => expect(runImageExport).toHaveBeenCalledOnce());
    await pressWhenReady(said('delivery.tap_to_copy'));
    await waitFor(() => expect(clipboard.write).toHaveBeenCalledOnce());
    await waitFor(() => expect(toasts).toContain(said('delivery.picture_copied')));
    expect(toasts).not.toContain(said('delivery.no_files'));
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });

  spec('UI-123', 'sends the picture without its words as a copy after the words held the link', async () => {
    __setPlaceTraits(DESKTOP);
    vi.mocked(reviewText).mockReset().mockResolvedValue({ allowed: false, reason: 'website', fields: ['title'] });
    openShareWindow('friend');
    fireEvent.change(screen.getByRole('textbox', { name: said('export.field_title') }), { target: { value: 'garden.example.com' } });
    await pressWhenReady(said('delivery.copy_link'));
    await pressWhenReady(said('export.review.without_text'));
    await pressWhenReady(said('delivery.tap_to_copy'));
    await waitFor(() => expect(toasts).toContain(said('delivery.picture_copied')));
    expect(toasts).not.toContain(said('delivery.no_files'));
    expect(copiedText).toEqual([]);
  });

  spec('UI-123', 'keeps the download where one reaches the player', async () => {
    openShareWindow('friend');
    await screen.findByRole('button', { name: said('export.btn_export') });
    expect(screen.queryByRole('button', { name: said('delivery.copy_picture') })).toBeNull();
    expect(screen.queryByRole('button', { name: said('delivery.copy_link') })).toBeNull();
  });
});

describe('the notice after a download whose arrival is unknown', () => {
  /** The map with `title`, and the answer of the notice a started download of it raises. */
  function noticeAnswer(title: string): ToastAction {
    const state = createGridState(getMapTemplate('hexia'));
    setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en', exportedAt: null });
    act(() => { useEditorStore.getState().setMapNotes({ title }); });
    const answers: ToastAction[] = [];
    stopToasts();
    stopToasts = setToastPresenter((text, _type, action) => { toasts.push(text); if (action) answers.push(action); });
    tellMapDownload(said('toast.exported_json'));
    return answers[0]!;
  }

  spec('UI-127', 'a title the check holds ends the answer at Keep working, the check\'s notice under the title and the link beside the export, which copies once the title is corrected', async () => {
    __setPlaceTraits(PHONE_APP);
    vi.mocked(reviewText).mockReset().mockResolvedValue({ allowed: false, reason: 'website', fields: ['title'] });
    const answer = noticeAnswer('garden.example.com');
    act(() => { answer.run(); });
    await waitFor(() => expect(useEditorStore.getState().modals.share).toBe(true));
    expect(useEditorStore.getState().shareTarget).toBe('keep');
    expect(copiedText).toEqual([]);
    render(<ShareWindow />, { wrapper: Wrapper });
    const title = await screen.findByRole('textbox', { name: said('export.field_title') }) as HTMLInputElement;
    expect(title.value).toBe('garden.example.com');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(said('export.field_title')));
    expect(screen.getByRole('button', { name: said('delivery.copy_link') })).toBeTruthy();
    expect(screen.getByRole('button', { name: said('export.json_btn_export') })).toBeTruthy();
    expect(copiedText).toEqual([]);
    // Corrected, the title passes and the link leaves from the window.
    vi.mocked(reviewText).mockReset().mockResolvedValue({ allowed: true });
    fireEvent.change(title, { target: { value: 'A quiet garden' } });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(1));
    expect(toasts).toContain(said('delivery.link_copied'));
  });

  spec('UI-127', 'a check that cannot finish ends the answer at Keep working with the check\'s notice and its retry', async () => {
    __setPlaceTraits(PHONE_APP);
    vi.mocked(reviewText).mockReset().mockRejectedValue(new Error('the check is offline'));
    // A title no check on this page has passed: one already approved is not checked again.
    const answer = noticeAnswer('An orchard by the sea');
    act(() => { answer.run(); });
    await waitFor(() => expect(useEditorStore.getState().modals.share).toBe(true));
    expect(copiedText).toEqual([]);
    render(<ShareWindow />, { wrapper: Wrapper });
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('button', { name: said('export.review.retry') })).toBeTruthy();
    expect(screen.getByRole('button', { name: said('delivery.copy_link') })).toBeTruthy();
  });
});

describe('Keep working with a title the text check does not pass', () => {
  /** The check refuses a title that reads as a website's address and passes every other text. */
  const refuseAddresses = () => vi.mocked(reviewText).mockReset().mockImplementation(async (parts) => (
    parts.some((part) => part.text.includes('.example.com')) ? { allowed: false, reason: 'website', fields: ['title'] } : { allowed: true }
  ));
  const button = (key: Parameters<typeof said>[0]) => screen.findByRole('button', { name: said(key) }) as Promise<HTMLButtonElement>;
  /** The map the copied link opens. */
  const linkedMap = async () => {
    const link = new URL(copiedText.at(-1)!);
    const opened = await inspectMapLink(new URLSearchParams(link.hash.slice(1)).get('map')!);
    if (opened.status !== 'ready') throw new Error(`link refused: ${opened.status}`);
    return opened.preview.state;
  };

  /** Whether `control` gives the check's notice, as the window shows it, as what it waits on. */
  const waitsOnNotice = (control: HTMLElement) => {
    const notice = screen.getByRole('alert');
    return control.getAttribute('aria-describedby') === notice.id && notice.id !== '';
  };

  spec('UI-123', 'holds the map link where no file is saved until the title is put right in the window\'s own field', async () => {
    __setPlaceTraits(DESKTOP);
    refuseAddresses();
    openShareWindow('keep', { title: 'garden.example.com' });
    const link = await button('delivery.copy_link');
    await waitFor(() => expect(waitsOnNotice(link)).toBe(true));
    expect(link.disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).not.toContain(said('share.tab_friend'));
    expect(copiedText).toEqual([]);
    fireEvent.change(screen.getByRole('textbox', { name: said('export.field_title') }), { target: { value: 'Garden' } });
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(1));
    expect(screen.queryByRole('alert')).toBeNull();
    expect((await linkedMap()).notes).toEqual({ title: 'Garden' });
  });

  spec('UI-123', 'lets the link go without the refused title where no file is saved once Title and description is turned off, its fields folded with it', async () => {
    __setPlaceTraits(DESKTOP);
    refuseAddresses();
    openShareWindow('keep', { title: 'garden.example.com' });
    const link = await button('delivery.copy_link');
    await waitFor(() => expect(link.disabled).toBe(true));
    const notes = screen.getByRole('switch', { name: said(SECTION_LABELS.notes) });
    fireEvent.click(notes);
    await waitFor(() => expect(link.disabled).toBe(false));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('textbox', { name: said('export.field_title') })).toBeNull();
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(1));
    expect((await linkedMap()).notes).toBeUndefined();
    await waitFor(() => expect(toasts).toContain(said('delivery.link_copied')));
    // Turned on again, the fields return with the refusal, and the link waits for the title to change.
    fireEvent.click(notes);
    await screen.findByRole('alert');
    expect(link.disabled).toBe(true);
    expect(screen.getByRole('textbox', { name: said('export.field_title') })).toBeTruthy();
  });

  spec('UI-123', 'offers where no file is saved the choices a link carries, and leaves out of the link what is turned off', async () => {
    __setPlaceTraits(DESKTOP);
    const state = openShareWindow('keep', { title: 'Garden' });
    state.annotations = { items: [{ kind: 'chip', id: 'garden', tag: 'garden', x: 2, y: 3, size: 'm', color: '#B4D8A2' }], visible: true, locked: false };
    // What only a file holds has no row here.
    for (const section of ['generation', 'provenance', 'history', 'session', 'stats', 'catalog'] as const) {
      expect(screen.queryByRole('switch', { name: said(SECTION_LABELS[section]) })).toBeNull();
    }
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(1));
    const whole = await linkedMap();
    expect(whole.notes).toEqual({ title: 'Garden' });
    expect(whole.annotations?.items).toHaveLength(1);
    fireEvent.click(screen.getByRole('switch', { name: said(SECTION_LABELS.notes) }));
    fireEvent.click(screen.getByRole('switch', { name: said(SECTION_LABELS.annotations) }));
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(2));
    const bare = await linkedMap();
    expect(bare.notes).toBeUndefined();
    expect(bare.annotations?.items ?? []).toHaveLength(0);
  });

  spec('UI-123', 'offers neither the map file nor the link beside it until the title is changed in the window', async () => {
    __setPlaceTraits(PHONE_APP);
    refuseAddresses();
    openShareWindow('keep', { title: 'garden.example.com' });
    const file = await button('export.json_btn_export');
    const link = await button('delivery.copy_link');
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(file.disabled).toBe(true);
    expect(link.disabled).toBe(true);
    expect(waitsOnNotice(file)).toBe(true);
    expect(waitsOnNotice(link)).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: said('export.field_title') }), { target: { value: 'Garden' } });
    await waitFor(() => expect(file.disabled).toBe(false));
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(1));
  });

  spec('UI-123', 'copies the link without the refused title once Title and description is turned off, as the map file leaves it out', async () => {
    __setPlaceTraits(PHONE_APP);
    refuseAddresses();
    openShareWindow('keep', { title: 'garden.example.com' });
    const file = await button('export.json_btn_export');
    const link = await button('delivery.copy_link');
    await waitFor(() => expect(link.disabled).toBe(true));
    fireEvent.click(screen.getByRole('switch', { name: said('export.json_notes') }));
    await waitFor(() => expect(link.disabled).toBe(false));
    expect(file.disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(1));
    expect((await linkedMap()).notes).toBeUndefined();
    await waitFor(() => expect(toasts).toContain(said('delivery.link_copied')));
  });

  spec('UI-123', 'carries the title in the link beside the export while Title and description is on, and not once it is off', async () => {
    __setPlaceTraits(PHONE_APP);
    openShareWindow('keep', { title: 'Garden' });
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(1));
    expect((await linkedMap()).notes).toEqual({ title: 'Garden' });
    fireEvent.click(screen.getByRole('switch', { name: said('export.json_notes') }));
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(2));
    expect((await linkedMap()).notes).toBeUndefined();
  });

  spec('UI-123', 'holds the link beside the export while the check cannot finish, until the check is run again or the words stay out', async () => {
    __setPlaceTraits(PHONE_APP);
    vi.mocked(reviewText).mockReset().mockRejectedValue(new Error('the check did not run'));
    openShareWindow('keep', { title: 'Garden' });
    const file = await button('export.json_btn_export');
    const link = await button('delivery.copy_link');
    await screen.findByRole('alert');
    expect(file.disabled).toBe(true);
    expect(link.disabled).toBe(true);
    expect(waitsOnNotice(file)).toBe(true);
    expect(waitsOnNotice(link)).toBe(true);
    // Left out of what leaves, the unchecked words hold nothing.
    fireEvent.click(screen.getByRole('switch', { name: said('export.json_notes') }));
    await waitFor(() => expect(link.disabled).toBe(false));
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(1));
    expect((await linkedMap()).notes).toBeUndefined();
    // Carried again, they wait for the check, which now runs.
    fireEvent.click(screen.getByRole('switch', { name: said('export.json_notes') }));
    await screen.findByRole('alert');
    expect(link.disabled).toBe(true);
    vi.mocked(reviewText).mockReset().mockResolvedValue({ allowed: true });
    await pressWhenReady(said('export.review.retry'));
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(2));
    expect((await linkedMap()).notes).toEqual({ title: 'Garden' });
  });

  spec('UI-123', 'holds the link where no file is saved while the check cannot finish, until the check is run again', async () => {
    __setPlaceTraits(DESKTOP);
    vi.mocked(reviewText).mockReset().mockRejectedValue(new Error('the check did not run'));
    openShareWindow('keep', { title: 'Garden' });
    const link = await button('delivery.copy_link');
    const notice = await screen.findByRole('alert');
    expect(link.disabled).toBe(true);
    expect(waitsOnNotice(link)).toBe(true);
    expect(notice.textContent).toContain(said('export.review.unavailable_link'));
    expect(copiedText).toEqual([]);
    vi.mocked(reviewText).mockReset().mockResolvedValue({ allowed: true });
    await pressWhenReady(said('export.review.retry'));
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(1));
    expect((await linkedMap()).notes).toEqual({ title: 'Garden' });
  });

  spec('UI-123', 'offers only another try where no file is saved while the check cannot finish on a title the picture holds', async () => {
    __setPlaceTraits(DESKTOP);
    vi.mocked(reviewText).mockReset().mockRejectedValue(new Error('the check did not run'));
    openShareWindow('keep', { title: 'Garden' }, { fromPicture: true });
    const notice = await screen.findByRole('alert');
    expect(notice.textContent).toContain(said('export.review.unavailable_retry'));
    expect(notice.textContent).not.toContain(said('export.review.unavailable_link'));
    expect(screen.getByRole('button', { name: said('export.review.retry') })).toBeTruthy();
  });
});

describe('Keep working while the words change under a link press', () => {
  /** A check that answers when the test says, stops when it is overtaken, and refuses at once a
   *  title that reads as a website's address; `answer` settles the latest check started. */
  const heldCheck = () => {
    let answer: (allowed: boolean) => void = () => {};
    vi.mocked(reviewText).mockReset().mockImplementation((parts, signal) => {
      if (parts.some((part) => part.text.includes('.example.com'))) return Promise.resolve({ allowed: false, reason: 'website', fields: ['title'] });
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
        answer = (allowed) => resolve(allowed ? { allowed: true } : { allowed: false, reason: 'website', fields: ['title'] });
      });
    });
    return (allowed: boolean) => answer(allowed);
  };
  const checkedLast = () => vi.mocked(reviewText).mock.calls.at(-1)?.[0].map((part) => part.text);
  const linkedNotes = async () => {
    const link = new URL(copiedText.at(-1)!);
    const opened = await inspectMapLink(new URLSearchParams(link.hash.slice(1)).get('map')!);
    if (opened.status !== 'ready') throw new Error(`link refused: ${opened.status}`);
    return opened.preview.state.notes;
  };
  const pressLink = async () => {
    const link = await screen.findByRole('button', { name: said('delivery.copy_link') }) as HTMLButtonElement;
    await waitFor(() => expect(link.disabled).toBe(false));
    await act(async () => { fireEvent.click(link); });
    await waitFor(() => expect(checkedLast()).toEqual(['Garden']));
  };

  spec('UI-123', 'copies the link with the title as changed during the check once that title passes', async () => {
    __setPlaceTraits(DESKTOP);
    const answer = heldCheck();
    openShareWindow('keep', { title: 'Garden' });
    await pressLink();
    await act(async () => { fireEvent.change(screen.getByRole('textbox', { name: said('export.field_title') }), { target: { value: 'Gardens' } }); });
    await waitFor(() => expect(checkedLast()).toEqual(['Gardens']));
    await act(async () => { answer(true); });
    await waitFor(() => expect(copiedText).toHaveLength(1));
    expect(await linkedNotes()).toEqual({ title: 'Gardens' });
    await waitFor(() => expect(toasts).toContain(said('delivery.link_copied')));
  });

  spec('UI-123', 'leaves the refusal standing when the title changed during the check does not pass', async () => {
    __setPlaceTraits(DESKTOP);
    const answer = heldCheck();
    openShareWindow('keep', { title: 'Garden' });
    await pressLink();
    await act(async () => { fireEvent.change(screen.getByRole('textbox', { name: said('export.field_title') }), { target: { value: 'garden.example.com' } }); });
    await act(async () => { answer(true); });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(translateFor('en', 'export.review.content', { fields: said('export.field_title') })));
    expect(copiedText).toEqual([]);
  });

  spec('UI-123', 'copies the link without the title once Title and description is turned off during the check', async () => {
    __setPlaceTraits(DESKTOP);
    heldCheck();
    openShareWindow('keep', { title: 'Garden' });
    await pressLink();
    fireEvent.click(screen.getByRole('switch', { name: said(SECTION_LABELS.notes) }));
    await waitFor(() => expect(copiedText).toHaveLength(1));
    expect(await linkedNotes()).toBeUndefined();
    await waitFor(() => expect(toasts).toContain(said('delivery.link_copied')));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Copy map link under the map check an export runs', () => {
  type Verdict = { status: 'blocked'; kind: 'image' } | { status: 'clear' } | { status: 'unavailable' };
  const BLOCKED: Verdict = { status: 'blocked', kind: 'image' };
  /** The map check answers the link's check, which reads no illustration, with `verdict` once `answer`
   *  is called, or `verdict` where it is a function of what the check reads; the picture's passes. */
  const linkCheck = (verdict: Verdict | ((views: { annotations: boolean }) => Verdict)) => {
    let answer = (): void => {};
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    mapCheck.review.mockImplementation(async (views: { illustration: boolean; annotations: boolean }, signal: AbortSignal) => {
      if (views.illustration) return { status: 'clear' };
      await Promise.race([answered, new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true }))]);
      return typeof verdict === 'function' ? verdict(views) : verdict;
    });
    return () => answer();
  };
  /** From now on a check of the link's map never answers, as one that a press would wait on. */
  const checksHang = () => mapCheck.review.mockImplementation(async (views: { illustration: boolean }) => (
    views.illustration ? { status: 'clear' } : new Promise(() => {})));
  /** Every check of the map answers `verdict` once `answer` is called: with no illustration chosen, the
   *  picture's check and the link's read the same pictures. */
  const mapCheckAnswers = (verdict: Verdict) => {
    let answer = (): void => {};
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    mapCheck.review.mockImplementation(async () => { await answered; return verdict; });
    return () => answer();
  };
  /** Whether the window says `key`'s words in a status: its check line, or the preview's. */
  const lineSays = (key: Parameters<typeof said>[0]) => screen.queryAllByRole('status')
    .some((el) => el.textContent?.includes(said(key)) || el.getAttribute('aria-label') === said(key));
  const button = (name: string) => screen.findByRole('button', { name }) as Promise<HTMLButtonElement>;
  /** Waits until the check line says `key`'s words and every button named in `names` is unavailable. */
  const heldWith = async (key: Parameters<typeof said>[0], ...names: string[]) => {
    const buttons = await Promise.all(names.map(button));
    await waitFor(() => expect(lineSays(key)).toBe(true));
    for (const held of buttons) expect(held.disabled).toBe(true);
  };
  beforeEach(() => { mapCheck.review.mockClear(); forgetMapReview(); });
  afterEach(() => { mapCheck.review.mockImplementation(mapCheck.real); });

  spec('UI-123', 'For a friend holds Copy map link while its map check runs and while the check holds the map, as Copy picture is held, the check line saying why', async () => {
    __setPlaceTraits(DESKTOP);
    const answer = mapCheckAnswers(BLOCKED);
    openShareWindow('friend');
    await heldWith('export.map_check.checking', said('delivery.copy_picture'), said('delivery.copy_link'));
    await act(async () => { answer(); });
    await heldWith('export.map_check.blocked', said('delivery.copy_picture'), said('delivery.copy_link'));
    expect(screen.getByRole('button', { name: said('export.review.retry') })).toBeTruthy();
    fireEvent.click(await button(said('delivery.copy_link')));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(copiedText).toEqual([]);
    expect(toasts).toEqual([]);
  });

  spec('UI-123', 'For a friend leaves Copy map link available where the check could not finish, and copies it with the check line standing', async () => {
    __setPlaceTraits(DESKTOP);
    mapCheckAnswers({ status: 'unavailable' })();
    openShareWindow('friend');
    await waitFor(() => expect(lineSays('export.map_check.unavailable')).toBe(true));
    checksHang();
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(1));
    await waitFor(() => expect(toasts).toEqual([said('delivery.link_copied'), said('export.map_check.unavailable')]));
  });

  spec('UI-123', 'Keep working where no file is saved holds Copy map link while the check runs and while it holds the planning annotations, until Planning annotations is turned off', async () => {
    __setPlaceTraits(DESKTOP);
    const answer = linkCheck((views) => (views.annotations ? BLOCKED : { status: 'clear' }));
    openShareWindow('keep');
    await heldWith('export.map_check.checking', said('delivery.copy_link'));
    await act(async () => { answer(); });
    await heldWith('export.map_check.blocked', said('delivery.copy_link'));
    fireEvent.click(screen.getByRole('switch', { name: said(SECTION_LABELS.annotations) }));
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(1));
    await waitFor(() => expect(toasts).toEqual([said('delivery.link_copied')]));
  });

  spec('UI-123', 'Keep working beside the export holds the export and Copy map link while the check runs and while it holds the map', async () => {
    __setPlaceTraits(PHONE_APP);
    const answer = linkCheck(BLOCKED);
    openShareWindow('keep');
    await heldWith('export.map_check.checking', said('export.json_btn_export'), said('delivery.copy_link'));
    await act(async () => { answer(); });
    await heldWith('export.map_check.blocked', said('export.json_btn_export'), said('delivery.copy_link'));
    expect(copiedText).toEqual([]);
  });

  spec('UI-123', 'Keep working beside the export leaves both available where the check could not finish, the check line saying so', async () => {
    __setPlaceTraits(PHONE_APP);
    linkCheck({ status: 'unavailable' })();
    openShareWindow('keep');
    await waitFor(() => expect(lineSays('export.map_check.unavailable')).toBe(true));
    await waitFor(async () => expect((await button(said('export.json_btn_export'))).disabled).toBe(false));
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(1));
  });

  spec('UI-20', 'Keep working in a browser checks the map as it opens and holds the export while the check runs and while it holds the map', async () => {
    const answer = linkCheck(BLOCKED);
    openShareWindow('keep');
    await heldWith('export.map_check.checking', said('export.json_btn_export'));
    expect(screen.queryByRole('button', { name: said('delivery.copy_link') })).toBeNull();
    await act(async () => { answer(); });
    await heldWith('export.map_check.blocked', said('export.json_btn_export'));
  });

  spec('UI-123', 'checks the map as Save and share opens where it offers the link, so a press after the check answered copies with no check of its own', async () => {
    __setPlaceTraits(DESKTOP);
    linkCheck({ status: 'clear' })();
    openShareWindow('keep');
    await waitFor(() => expect(mapCheck.review.mock.calls.some(([views]) => !views.illustration)).toBe(true));
    await act(async () => { await Promise.allSettled(mapCheck.review.mock.results.map((result) => result.value)); });
    checksHang();
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(1));
  });

  spec('UI-123', 'copies the link where the check could not finish, and says so in the export\'s words', async () => {
    __setPlaceTraits(DESKTOP);
    linkCheck({ status: 'unavailable' })();
    openShareWindow('keep');
    await pressWhenReady(said('delivery.copy_link'));
    await waitFor(() => expect(copiedText).toHaveLength(1));
    await waitFor(() => expect(toasts).toEqual([said('delivery.link_copied'), said('export.map_check.unavailable')]));
  });
});
