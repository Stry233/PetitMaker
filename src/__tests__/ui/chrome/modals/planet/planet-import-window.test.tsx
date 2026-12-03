// @vitest-environment jsdom
/**
 * Import planet's window: it asks how to import, routes a planet file to Change Planet's picker and
 * a game video through the guide, the reading and its stages, Cancel, and each refusal. The read is
 * the scan session's (`editor/session/planet-scan.ts`), scripted here.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { I18nProvider, translate } from '../../../../../i18n/context';
import { useEditorStore } from '../../../../../state/store';
import { PlanetImportWindow } from '../../../../../ui/chrome/modals/planet/PlanetImportWindow';
import { createPlanetScan, type PlanetScan } from '../../../../../editor/session/planet-scan';
import { FAILURE_COPY } from '../../../../../ui/chrome/modals/planet/VideoImportGuide';
import { VIDEO_FIXES, VIDEO_GUIDE_HELP, VIDEO_STEPS, videoFixAnchor } from '../../../../../editor/help/video-guide';
import { HELP_PAGES } from '../../../../../editor/help/catalog';
import { acceptsVideo } from '../../../../../io/import/kind';
import { translations } from '../../../../../i18n/translations';
import { SCAN_FAILURES } from '../../../../../pipelines/planet-scan/errors';
import { VideoImportError, type ImportFailure, type ScanVideo, type ScanVideoOptions } from '../../../../../pipelines/planet-scan/import-video';
import type { ScanOutcome } from '../../../../../pipelines/planet-scan/run';
import type { ScanPreview } from '../../../../../pipelines/planet-scan/ground/preview';
import { seconds } from '../../../../../ui/design/motion';
import { setToastPresenter } from '../../../../../platform/channels/toast-bus';
import { planetFixture } from '../../../../_support/planet';
import { ChangePlanetModal } from '../../../../../ui/chrome/modals/planet/ChangePlanetModal';
import { newMap } from '../../../../../editor/operations/map';
import { editorPort } from '../../../../../editor/session/context';
import { setStoreState } from '../../../../_support/store';
import type { TextKey } from '../../../../../i18n/keys';

const t = (key: TextKey) => translate(key);

/** How long the planet read takes to appear in the picture, in ms. */
const FINISH_MS = seconds('scan.preview.finish') * 1000;
const PREVIEW: ScanPreview = { kind: 'coverage', x: 0, y: 0, unitW: 16, unitH: 16, cols: 2, rows: 1, classes: new Uint8Array([0b1101]), view: { x: 0, y: 0, w: 32, h: 16 } };

const OUTCOME: ScanOutcome = {
  template: planetFixture(), rimSand: [], review: [3, 4], landmark: { detected: false },
  unplaced: [], tooFar: [], blocked: [], estimated: [], coverage: 1, partial: false,
};

/** A scripted scan: each call parks until the test settles it, and records its options. */
function scripted() {
  const calls: { options: ScanVideoOptions; resolve: (o: ScanOutcome) => void; reject: (e: unknown) => void }[] = [];
  const scan: ScanVideo = (_file, options) => new Promise((resolve, reject) => {
    calls.push({ options, resolve, reject });
    options.signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')));
  });
  return { scan, calls };
}

/** Mounts the window under reduced motion unless `motion` asks for the full transitions, so a case
 *  that is not about motion waits on no animation. Its read is a session over `scan`, whose planet
 *  the planet editor takes unless `opens` says it cannot open now; `session` mounts over one kept
 *  from an earlier window. */
function mount(
  { scan, opens = () => true, session, ...props }: Partial<Parameters<typeof PlanetImportWindow>[0]> & { scan?: ScanVideo; opens?: () => boolean } = {},
  motion = false,
) {
  const onClose = vi.fn();
  const onScanned = vi.fn((_: ScanOutcome) => opens());
  const onPickFile = vi.fn();
  const read: PlanetScan = session ?? createPlanetScan(scan ?? (() => new Promise<ScanOutcome>(() => {})), onScanned);
  const utils = render(
    <MotionConfig reducedMotion={motion ? 'never' : 'always'}>
      <I18nProvider>
        <PlanetImportWindow open onClose={onClose} onPickFile={onPickFile} canEdit session={read} {...props} />
      </I18nProvider>
    </MotionConfig>,
  );
  return { ...utils, onClose, onScanned, onPickFile, session: read };
}

/** Fakes only the window's own timers, leaving the animation frames real, so a case can step the
 *  planet read's standing time without waiting it out. */
const fakeTimeouts = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

const video = () => new File([new Uint8Array(16)], 'scan.mp4', { type: 'video/mp4' });
const choose = (file = video()) => fireEvent.change(screen.getByTestId('scan-file'), { target: { files: [file] } });

beforeEach(() => { setStoreState({ locale: 'en' }); useEditorStore.getState().setModal('planetImport', true); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('Import planet window', () => {
  it('asks how to import, and From a planet file opens the planet file picker', () => {
    const { onPickFile, onClose } = mount();
    expect(screen.getByTestId('planet-import-file').textContent).toContain(t('planet.import_file'));
    expect(screen.getByTestId('planet-import-video').textContent).toContain(t('planet.import_video'));
    expect(screen.getByTestId('planet-import-video-tag').textContent).toBe(t('app.beta'));
    expect(screen.queryByTestId('planet-import-file-tag')).toBeNull();
    fireEvent.click(screen.getByTestId('planet-import-file'));
    expect(onClose).toHaveBeenCalled();
    expect(onPickFile).toHaveBeenCalled();
  });

  it('From a game video opens the guide with the protocol and a muted, looping example', async () => {
    mount({}, true);
    fireEvent.click(screen.getByTestId('planet-import-video'));
    const steps = await screen.findByTestId('scan-steps');
    expect([...steps.querySelectorAll('li')].map((li) => li.textContent)).toEqual(VIDEO_STEPS.map((key) => t(key)));
    fireEvent.click(screen.getByTestId('scan-guide-help'));
    expect(useEditorStore.getState().helpTarget).toEqual({ page: 'planet', anchor: 'planet-video' });
    expect(useEditorStore.getState().modals.help).toBe(true);
    expect(screen.getByTestId('planet-import-beta').textContent).toBe(t('app.beta'));
    const example = screen.getByTestId('scan-example-video') as HTMLVideoElement;
    expect(example.muted).toBe(true);
    expect(example.loop).toBe(true);
    expect(example.autoplay).toBe(true);
    expect(example.getAttribute('poster')).toBeTruthy();
    expect(example.querySelectorAll('source')).toHaveLength(2);
    expect(screen.queryByTestId('scan-example-play')).toBeNull();
  });

  it('rests the example on its poster under reduced motion and plays it when asked', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    mount();
    fireEvent.click(screen.getByTestId('planet-import-video'));
    const example = await screen.findByTestId('scan-example-video') as HTMLVideoElement;
    expect(example.autoplay).toBe(false);
    expect(example.getAttribute('preload')).toBe('none');
    fireEvent.click(screen.getByTestId('scan-example-play'));
    expect(play).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByTestId('scan-example-play')).toBeNull());
  });

  it('waits for the planet editor before it offers the video import', () => {
    mount({ canEdit: false });
    expect((screen.getByTestId('planet-import-video') as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the stages as the reading goes, and hands the planet to the editor', async () => {
    const { scan, calls } = scripted();
    const { onScanned, onClose } = mount({ scan }, true);
    fireEvent.click(screen.getByTestId('planet-import-video'));
    await screen.findByTestId('scan-file');
    choose();
    await screen.findByTestId('scan-progress');
    const stage = (s: string) => screen.getByTestId(`scan-stage-${s}`).getAttribute('data-state');
    expect([stage('reading'), stage('tracking'), stage('ground')]).toEqual(['active', 'pending', 'pending']);
    expect(screen.getByTestId('scan-picture')).toBeTruthy();
    act(() => calls[0]!.options.onProgress!({ stage: 'reading', share: 0.5, preview: PREVIEW }));
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50');
    act(() => calls[0]!.options.onProgress!({ stage: 'tracking', share: null }));
    expect([stage('reading'), stage('tracking'), stage('ground')]).toEqual(['done', 'active', 'pending']);
    expect(screen.queryByRole('progressbar')).toBeNull();
    act(() => calls[0]!.options.onProgress!({ stage: 'ground', share: 0.25, preview: { ...PREVIEW, kind: 'ground', chunk: 16 } }));
    expect([stage('reading'), stage('tracking'), stage('ground')]).toEqual(['done', 'done', 'active']);
    // The planet read stands in the picture for a moment, then opens.
    fakeTimeouts();
    await act(async () => { calls[0]!.resolve(OUTCOME); });
    expect(screen.getByTestId('scan-finished')).toBeTruthy();
    expect([stage('reading'), stage('tracking'), stage('ground')]).toEqual(['done', 'done', 'done']);
    await act(() => vi.advanceTimersByTimeAsync(2 * FINISH_MS - 1));
    expect(onScanned).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(onScanned).toHaveBeenCalledWith(OUTCOME);
    expect(onClose).toHaveBeenCalled();
  });

  it('offers the common recording containers by name in the picker, Matroska among them', async () => {
    mount();
    fireEvent.click(screen.getByTestId('planet-import-video'));
    const accept = (await screen.findByTestId('scan-file')).getAttribute('accept')!.split(',');
    expect(accept).toEqual(expect.arrayContaining(['video/*', '.mp4', '.mov', '.m4v', '.mkv', '.webm']));
  });

  it('takes a dropped recording the picker would offer, by type or by extension, and leaves other files', async () => {
    const { scan, calls } = scripted();
    mount({ scan });
    fireEvent.click(screen.getByTestId('planet-import-video'));
    await screen.findByTestId('scan-file');
    const drop = (files: File[]) => fireEvent.drop(screen.getByText(t('planet.scan_drop')), { dataTransfer: { files } });
    const refusals: string[] = [];
    const unregister = setToastPresenter((text) => { refusals.push(text); });
    drop([new File(['x'], 'notes.txt', { type: 'text/plain' })]);
    expect(calls).toHaveLength(0);
    // One file is read at a time: the next drop waits for the refusal.
    await waitFor(() => expect(refusals).toEqual([t('planet.import_unknown')]));
    unregister();
    // macOS hands Matroska files over without a type.
    const mkv = new File([new Uint8Array(16)], 'Scan.MKV', { type: '' });
    drop([new File(['x'], 'notes.txt', { type: 'text/plain' }), mkv]);
    await screen.findByTestId('scan-progress');
    expect(calls).toHaveLength(1);
  });

  it('accepts recordings by video type or by container extension', () => {
    const file = (name: string, type = '') => new File([], name, { type });
    expect([file('a.mp4'), file('a.mov'), file('a.m4v'), file('a.mkv'), file('a.webm'), file('clip', 'video/x-matroska')].every(acceptsVideo)).toBe(true);
    expect([file('a.txt', 'text/plain'), file('a.png', 'image/png'), file('mkv')].some(acceptsVideo)).toBe(false);
  });

  it('opens the planet read at once under reduced motion', async () => {
    const { scan, calls } = scripted();
    const { onScanned } = mount({ scan });
    fireEvent.click(screen.getByTestId('planet-import-video'));
    await screen.findByTestId('scan-file');
    choose();
    await screen.findByTestId('scan-progress');
    await act(async () => { calls[0]!.resolve(OUTCOME); });
    expect(onScanned).toHaveBeenCalledWith(OUTCOME);
  });

  it('keeps the planet read from opening when Cancel is pressed while it stands', async () => {
    const { scan, calls } = scripted();
    const { onScanned } = mount({ scan }, true);
    fireEvent.click(screen.getByTestId('planet-import-video'));
    await screen.findByTestId('scan-file');
    choose();
    await screen.findByTestId('scan-progress');
    fakeTimeouts();
    await act(async () => { calls[0]!.resolve(OUTCOME); });
    expect(screen.getByTestId('scan-finished')).toBeTruthy();
    fireEvent.click(screen.getByTestId('planet-import-cancel'));
    await act(() => vi.advanceTimersByTimeAsync(2 * FINISH_MS + 100));
    expect(onScanned).not.toHaveBeenCalled();
    vi.useRealTimers();
    await screen.findByTestId('scan-file');
  });

  it.each(Object.keys(FAILURE_COPY) as ImportFailure[])('brings the guide back with the reason for %s', async (reason) => {
    const { scan, calls } = scripted();
    const { onScanned } = mount({ scan });
    fireEvent.click(screen.getByTestId('planet-import-video'));
    await screen.findByTestId('scan-file');
    choose();
    await screen.findByTestId('scan-progress');
    await act(async () => { calls[0]!.reject(new VideoImportError(reason)); });
    const shown = await screen.findByTestId('scan-failure');
    expect(shown.textContent).toBe(t(FAILURE_COPY[reason]) + t('planet.video_fix_link'));
    expect(screen.getByTestId('scan-steps')).toBeTruthy();
    fireEvent.click(screen.getByTestId('scan-failure-help'));
    expect(useEditorStore.getState().helpTarget).toEqual({ page: 'planet', anchor: videoFixAnchor(reason) });
    expect(onScanned).not.toHaveBeenCalled();
  });

  it('cancels the reading, and a second video reads afresh', async () => {
    const { scan, calls } = scripted();
    const { onScanned } = mount({ scan });
    fireEvent.click(screen.getByTestId('planet-import-video'));
    await screen.findByTestId('scan-file');
    choose();
    await screen.findByTestId('scan-progress');
    fireEvent.click(screen.getByTestId('planet-import-cancel'));
    expect(calls[0]!.options.signal.aborted).toBe(true);
    await screen.findByTestId('scan-file');
    expect(screen.queryByTestId('scan-failure')).toBeNull();
    choose();
    await screen.findByTestId('scan-progress');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.options.signal.aborted).toBe(false);
    await act(async () => { calls[1]!.resolve(OUTCOME); });
    expect(onScanned).toHaveBeenCalledTimes(1);
  });

  it('cancels a reading when the window closes', async () => {
    const { scan, calls } = scripted();
    const { onClose } = mount({ scan });
    fireEvent.click(screen.getByTestId('planet-import-video'));
    await screen.findByTestId('scan-file');
    choose();
    await screen.findByTestId('scan-progress');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls[0]!.options.signal.aborted).toBe(true);
  });
});

describe('a planet the editor cannot open yet', () => {
  it('keeps the planet with the reason and opens it on a second try', async () => {
    const { scan, calls } = scripted();
    let allowed = false;
    const { onScanned, onClose } = mount({ scan, opens: () => allowed });
    fireEvent.click(screen.getByTestId('planet-import-video'));
    await screen.findByTestId('scan-file');
    choose();
    await screen.findByTestId('scan-progress');
    await act(async () => { calls[0]!.resolve(OUTCOME); });
    expect((await screen.findByTestId('scan-open-failed')).textContent).toBe(t('planet.scan_open_failed'));
    expect(onClose).not.toHaveBeenCalled();
    allowed = true;
    fireEvent.click(screen.getByTestId('planet-import-retry'));
    expect(onScanned).toHaveBeenCalledTimes(2);
    expect(onScanned).toHaveBeenLastCalledWith(OUTCOME);
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps the planet when the window closes, and the next opening offers it again', async () => {
    const { scan, calls } = scripted();
    let allowed = false;
    const first = mount({ scan, opens: () => allowed });
    fireEvent.click(screen.getByTestId('planet-import-video'));
    await screen.findByTestId('scan-file');
    choose();
    await screen.findByTestId('scan-progress');
    await act(async () => { calls[0]!.resolve(OUTCOME); });
    await screen.findByTestId('scan-open-failed');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(first.onClose).toHaveBeenCalled());
    first.unmount();
    expect(first.session.snapshot().held, 'the planet outlives its window').toBe(OUTCOME);

    const again = mount({ session: first.session });
    expect((await screen.findByTestId('scan-open-failed')).textContent).toBe(t('planet.scan_open_failed'));
    allowed = true;
    fireEvent.click(screen.getByTestId('planet-import-retry'));
    expect(first.onScanned).toHaveBeenLastCalledWith(OUTCOME);
    expect(again.onClose).toHaveBeenCalled();
    expect(first.session.snapshot().held).toBeNull();
  });
});

describe('Change Planet', () => {
  it('opens Import planet as its own window, and From a planet file reaches the planet file picker', async () => {
    newMap(editorPort, 'hexia');
    act(() => { useEditorStore.getState().setModal('planetImport', false); });
    render(<MotionConfig reducedMotion="always"><I18nProvider><ChangePlanetModal open onSwitch={() => {}} onClose={() => {}} /></I18nProvider></MotionConfig>);
    const input = screen.getByTestId('planet-file') as HTMLInputElement;
    const click = vi.spyOn(input, 'click');
    fireEvent.click(screen.getByTestId('planet-import'));
    expect(useEditorStore.getState().modals.planetImport).toBe(true);
    fireEvent.click(await screen.findByTestId('planet-import-file'));
    expect(click).toHaveBeenCalled();
    expect(useEditorStore.getState().modals.planetImport).toBe(false);
  });
});

describe('the recording guide', () => {
  const page = HELP_PAGES.planet;
  const lists = page.sections.flatMap((s) => (s.kind === 'list' ? [s] : []));
  const anchors = page.sections.flatMap((s) => (s.kind === 'callout' ? [] : [s.anchor, ...(s.kind === 'list' ? s.items.flatMap((i) => (i.anchor ? [i.anchor] : [])) : [])]));

  it('shows in Help the same steps the window lists, and every fix', () => {
    const steps = lists.find((s) => s.anchor === VIDEO_GUIDE_HELP.anchor)!;
    expect(steps.ordered).toBe(true);
    expect(steps.items.map((i) => i.key)).toEqual([...VIDEO_STEPS]);
    const fixes = lists.flatMap((s) => s.items).filter((i) => i.anchor?.startsWith('planet-video-fix-'));
    expect(fixes).toEqual(VIDEO_FIXES.map(({ key, anchor }) => ({ key, anchor })));
  });

  it('links every refusal to an anchor Help has, each fix answering refusals of its own', () => {
    for (const reason of Object.keys(FAILURE_COPY) as ImportFailure[]) expect(anchors, reason).toContain(videoFixAnchor(reason));
    const answered = VIDEO_FIXES.flatMap((f) => f.failures);
    expect(new Set(answered).size).toBe(answered.length);
    for (const fix of VIDEO_FIXES) for (const reason of fix.failures) expect(videoFixAnchor(reason)).toBe(fix.anchor);
  });

  it('reads every line from the interface tables, defined in every locale', () => {
    const lines = [...lists.flatMap((s) => s.items.map((i) => i.key)), 'planet.video_guide_link', 'planet.video_fix_link'];
    for (const key of lines) expect(key in translations.en, key).toBe(true);
    for (const [locale, table] of Object.entries(translations)) for (const key of lines) expect(table[key as keyof typeof table], `${locale} ${key}`).toBeTruthy();
  });
});

describe('the video import\'s copy', () => {
  it('names a refusal for every scan failure and defines each refusal and stage in every locale', () => {
    for (const reason of SCAN_FAILURES) expect(FAILURE_COPY[reason]).toBeTruthy();
    const stages = Object.keys(translations.en).filter((key) => key.startsWith('planet.scan_stage_'));
    expect(stages.length).toBeGreaterThan(0);
    const keys = [...Object.values(FAILURE_COPY), ...stages];
    for (const [locale, table] of Object.entries(translations)) for (const key of keys) expect(table[key], `${locale} ${key}`).toBeTruthy();
  });
});
