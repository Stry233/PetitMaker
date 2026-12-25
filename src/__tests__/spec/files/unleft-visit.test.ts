// @vitest-environment jsdom
/** A start after a visit that ended on screen without a leave: the view it opens in, an offer that
 *  only waits, and after a second such end the Maps window with no map read. */
import { afterEach, beforeEach, describe, expect, vi, type MockInstance } from 'vitest';
import { act } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { tabWorld, type TabWorld, type WorldTab } from '../../_support/tab-world';
import { storedSave, withUndoSteps, workingMap } from '../../_support/stored-maps';
import { __resetTextVerdicts, recordTextVerdict } from '../../../state/text-check/text-verdicts';
import { slotSink } from '../../_support/slot-sink';
import { useEditorStore } from '../../../state/store';
import { installEditorSession } from '../../../editor/session/install';
import { RESTORE_AFTER_MS } from '../../../editor/opening/restore-clock';
import { __setRestoreOffer, acceptRestoreOffer, restoreDeadline, restoreOffer, showRestoreDeadline, restoreOfferKeptPicture, startAfterUnleftVisit } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { runCommand } from '../../../editor/commands/run';
import { autosave } from '../../../editor/live/autosave';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps, liveTabMap } from '../../../editor/live/tab-map';
import { loadMap, newMap } from '../../../editor/operations';
import { paintTerrainCommand } from '../../../core/model/command-build';
import { TerrainType } from '../../../core/model/types';
import { createAutosave } from '../../../io/storage/autosave';
import { AUTOSAVE_DEBOUNCE_MS } from '../../../io/storage/facts';
import { createMapLibrary, type MapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { readStoredSave } from '../../../io/storage/stored-save';
import { readMapSave } from '../../../io/import/file';
import { createTabMap, type TabMap } from '../../../io/storage/maps/tab-map';
import { PREFS } from '../../../platform/storage/prefs';
import { __resetVisitMark } from '../../../platform/device/tab/visit-mark';
import { houseInGems, seen } from './_files';
import { cancelRepair } from '../../../editor/opening/landmark-repair';
import { setToastPresenter } from '../../../platform/channels/toast-bus';

/** The words the text check refuses in these tests, and whether a save file is past the size an import reads. */
const answers = vi.hoisted(() => ({ refused: new Set<string>(), tooLarge: false }));
vi.mock('../../../editor/review/text-review', async (real) => ({
  ...await real<typeof import('../../../editor/review/text-review')>(),
  givenNameIssue: (text: string) => (answers.refused.has(text.trim()) ? Promise.resolve('refused' as const) : null),
}));
vi.mock('../../../io/save/sections', async (real) => {
  const actual = await real<typeof import('../../../io/save/sections')>();
  return { ...actual, writeSaveFile: (...args: Parameters<typeof actual.writeSaveFile>) => (answers.tooLarge ? { refused: 'too-large' as const } : actual.writeSaveFile(...args)) };
});

const store = () => useEditorStore.getState();
let backend: MapBackend;
let world: TabWorld;
let maps: MapLibrary;
let reads: MockInstance;
let stop = (): void => {};
/** The text of each file handed to the browser as a download. */
let downloaded: string[] = [];

/** Starts the editor in `tab` as a page load does, the tab's mark read as that page reads it and
 *  kept by its session from then on. */
async function start(tab: WorldTab | null): Promise<void> {
  stop();
  autosave.clear();
  __setRestoreOffer(null);
  __resetVisitMark();
  if (tab) {
    maps = createMapLibrary(backend);
    reads = vi.spyOn(maps, 'read');
    __setLiveMaps(maps, tab.ports);
  } else __setLiveMaps();
  store().setModal('maps', false);
  newMap(editorPort, 'hexia');
  stop = installEditorSession({ frameFlashMs: 0 });
  await act(async () => { await openTabMap(); });
}

/** The page ends where it stands, on screen, with no leave: nothing of it runs again, and the tab's mark stays. */
function endWithoutLeave(): void {
  stop();
  stop = () => {};
}

/** A map titled `title` saved by a tab that has closed since, with its small picture; answers its id. */
async function savedMap(title: string): Promise<string> {
  const page = world.open();
  const library = createMapLibrary(backend);
  const tab: TabMap = createTabMap(library, page.ports);
  const state = workingMap(title);
  expect(await tab.write(storedSave(state), mapFacts(state))).toBe('stored');
  const id = tab.state().id!;
  expect(await library.setThumb(id, 'data:image/jpeg;base64,AAAA', library.entry(id)!.changedAt)).toBe('stored');
  page.close();
  return id;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  // The start question is answered, so no window of its own stands over the visit.
  localStorage.setItem(PREFS.newMapStart.key, 'original');
  vi.useFakeTimers();
  publishChosenSurfaces(false);
  backend = memoryMapBackend();
  world = tabWorld();
  downloaded = [];
  // jsdom's Blob gives its text back to no one, so each file's text is kept as it is made.
  const Plain = globalThis.Blob;
  vi.stubGlobal('Blob', class extends Plain {
    constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) { super(parts, options); downloaded.push(parts.map(String).join('')); }
  });
  URL.createObjectURL = vi.fn(() => 'blob:file');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  stop();
  stop = () => {};
  autosave.clear();
  __setRestoreOffer(null);
  __setLiveMaps();
  __resetVisitMark();
  __resetTextVerdicts();
  answers.refused.clear();
  answers.tooLarge = false;
  store().setModal('maps', false);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

describe('a start after a visit that ended on screen without a leave', () => {
  spec('FILE-61', 'offers the saved map and waits: the offer never resumes by itself, and its answer still opens the map', async () => {
    const saved = await savedMap('Left yesterday');
    const tab = world.open();
    await start(tab);
    endWithoutLeave();
    await start(tab);
    expect(startAfterUnleftVisit()).toBe('offer');
    expect(restoreOffer()?.state.notes?.title).toBe('Left yesterday');
    expect(restoreOfferKeptPicture(), 'the offer shows the picture the browser keeps of the map').toBe('data:image/jpeg;base64,AAAA');
    const leave = showRestoreDeadline();
    expect(restoreDeadline().stopped, 'the offer\'s clock does not run').toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(RESTORE_AFTER_MS * 3); });
    expect(restoreOffer(), 'the offer still stands').not.toBeNull();
    expect(liveTabMap().state()).toEqual({ id: null, status: 'none' });
    await act(async () => { expect(await acceptRestoreOffer()).toBe(true); });
    leave();
    expect(liveTabMap().state()).toEqual({ id: saved, status: 'own' });
    expect(store().gridState?.notes?.title).toBe('Left yesterday');
    expect(startAfterUnleftVisit(), 'once the map is open the start has said what it had to').toBeNull();
  });

  spec('FILE-61', 'after a second such end in a row reads no saved map and opens the Maps window over the fresh map', async () => {
    await savedMap('Left yesterday');
    const tab = world.open();
    await start(tab);
    endWithoutLeave();
    await start(tab);
    expect(restoreOffer()).not.toBeNull();
    endWithoutLeave();
    await start(tab);
    expect(startAfterUnleftVisit()).toBe('maps');
    expect(restoreOffer(), 'nothing is offered').toBeNull();
    expect(reads, 'no saved map is read').not.toHaveBeenCalled();
    expect(store().modals.maps).toBe(true);
    expect(store().gridState?.notes?.title, 'the fresh map stays on screen').toBeUndefined();
    expect(liveTabMap().state()).toEqual({ id: null, status: 'none' });
  });

  /** A tab whose last two visits ended on screen without a leave, started again: the window stands. */
  async function startAfterTwoEnds(): Promise<void> {
    await savedMap('Left yesterday');
    const tab = world.open();
    await start(tab);
    endWithoutLeave();
    await start(tab);
    endWithoutLeave();
    await start(tab);
    expect(startAfterUnleftVisit()).toBe('maps');
  }

  spec('FILE-61', 'says so only until the tab has a map: a new map ends what that start says', async () => {
    await startAfterTwoEnds();
    act(() => { newMap(editorPort, 'hexia'); });
    expect(startAfterUnleftVisit()).toBeNull();
  });

  spec('FILE-61', 'says so only until the tab has a map: an imported map ends it', async () => {
    await startAfterTwoEnds();
    act(() => { loadMap(editorPort, workingMap('From a file')); });
    expect(startAfterUnleftVisit()).toBeNull();
  });

  spec('FILE-61', 'says so only until the tab has a map: the first edit of the fresh map ends it', async () => {
    await startAfterTwoEnds();
    act(() => { expect(store().commandExecutor!.execute(paintTerrainCommand([{ x: 30, y: 30 }], TerrainType.Mountain, 1)).success).toBe(true); });
    expect(startAfterUnleftVisit()).toBeNull();
  });

  spec('FILE-61', 'downloads a saved map as a map file from the Maps window without opening it, a file that opens as that map', async () => {
    const saved = await savedMap('Left yesterday');
    const stored = readStoredSave((await backend.save(saved))!)!.state;
    const tab = world.open();
    await start(tab);
    endWithoutLeave();
    await start(tab);
    endWithoutLeave();
    await start(tab);
    const result = await runCommand('maps.download', { map: saved }, { toggleMenu: () => {}, exportNotice: () => Promise.resolve(true) });
    expect(result.ok, result.ok ? '' : result.reason).toBe(true);
    expect(liveTabMap().state(), 'the map is not opened in the tab').toEqual({ id: null, status: 'none' });
    expect(store().gridState?.notes?.title, 'the fresh map stays on screen').toBeUndefined();
    expect(downloaded).toHaveLength(1);
    // Import reads the file as it reads any map file.
    const read = readMapSave(downloaded[0]!);
    expect(seen(read.loaded.state)).toBe(seen(stored));
  });

  spec('FILE-61', 'downloads the file Save and share would write: no tag the text check refused, no undo steps, no autosave mark, under a map file\'s name', async () => {
    const state = workingMap('Left yesterday');
    state.annotations = {
      items: [{ kind: 'chip', id: 'a', x: 20, y: 20, tag: 'custom:a', size: 'm', color: '#38BDF8' }, { kind: 'chip', id: 'b', x: 24, y: 20, tag: 'custom:b', size: 'm', color: '#38BDF8' }],
      visible: true, locked: false, customTags: [{ id: 'custom:a', text: 'Orchard row' }, { id: 'custom:b', text: 'North pier' }],
    };
    recordTextVerdict('Orchard row', true);
    recordTextVerdict('North pier', false);
    const page = world.open();
    const earlier: TabMap = createTabMap(createMapLibrary(backend), page.ports);
    expect(await earlier.write(storedSave(state, withUndoSteps(state, 3)), mapFacts(state))).toBe('stored');
    const saved = earlier.state().id!;
    page.close();
    expect((await backend.save(saved))!, 'the stored save holds the undo steps').toBeTruthy();
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });

    const tab = world.open();
    await start(tab);
    endWithoutLeave();
    await start(tab);
    endWithoutLeave();
    await start(tab);
    const result = await runCommand('maps.download', { map: saved }, { toggleMenu: () => {}, exportNotice: () => Promise.resolve(true) });
    expect(result.ok, result.ok ? '' : result.reason).toBe(true);
    expect(downloaded).toHaveLength(1);
    const file = downloaded[0]!;
    expect(file).toContain('Orchard row');
    expect(file, 'a refused tag stays home').not.toContain('North pier');
    expect(file, 'no undo steps').not.toContain('"history"');
    expect(file, 'no autosave mark').not.toContain('"autosave"');
    expect(names).toHaveLength(1);
    expect(names[0], 'named as a map file, never by the record\'s id').not.toContain(saved);
    expect(names[0]).toMatch(/\.json$/);
  });

  /** The download of a saved map titled and described as given, after two visits that ended without a leave. */
  async function downloadOf(title: string, description: string): Promise<{ ok: boolean; file: string | undefined }> {
    const state = workingMap(title);
    state.notes = { title, description };
    const page = world.open();
    const earlier: TabMap = createTabMap(createMapLibrary(backend), page.ports);
    expect(await earlier.write(storedSave(state), mapFacts(state))).toBe('stored');
    const saved = earlier.state().id!;
    page.close();
    const tab = world.open();
    await start(tab);
    endWithoutLeave();
    await start(tab);
    endWithoutLeave();
    await start(tab);
    const result = await runCommand('maps.download', { map: saved }, { toggleMenu: () => {}, exportNotice: () => Promise.resolve(true) });
    return { ok: result.ok, file: downloaded[0] };
  }

  spec('FILE-61', 'carries the title and description in the downloaded file where the words\' check passed both', async () => {
    const { ok, file } = await downloadOf('Harbour town', 'Boats by the pier');
    expect(ok).toBe(true);
    expect(file).toContain('Harbour town');
    expect(file).toContain('Boats by the pier');
  });

  spec('FILE-61', 'leaves both the title and the description at home where the words\' check refused one', async () => {
    answers.refused.add('Boats by the pier');
    const { ok, file } = await downloadOf('Harbour town', 'Boats by the pier');
    expect(ok).toBe(true);
    expect(file).not.toContain('Boats by the pier');
    expect(file).not.toContain('Harbour town');
  });

  spec('FILE-61', 'writes no file past the size an import reads, and says so', async () => {
    answers.tooLarge = true;
    const told: string[] = [];
    const stopToasts = setToastPresenter((text) => { told.push(text); });
    try {
      const { ok, file } = await downloadOf('Harbour town', '');
      expect(ok).toBe(false);
      expect(file).toBeUndefined();
      expect(told).toHaveLength(1);
    } finally {
      stopToasts?.();
    }
  });

  spec('FILE-61', 'stands the same waiting offer again where its resume is cancelled at the repair\'s question', async () => {
    const { w, grow } = houseInGems();
    const page = world.open();
    const earlier: TabMap = createTabMap(createMapLibrary(backend), page.ports);
    expect(await earlier.write(storedSave(w.state), mapFacts(w.state))).toBe('stored');
    page.close();
    const restore = grow();
    try {
      const tab = world.open();
      await start(tab);
      endWithoutLeave();
      await start(tab);
      expect(startAfterUnleftVisit()).toBe('offer');
      await act(async () => { expect(await acceptRestoreOffer()).toBe(true); });
      expect(store().repairSession?.phase).toBe('choose');
      await act(async () => { cancelRepair(); await vi.advanceTimersByTimeAsync(0); });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(restoreOffer(), 'the map is on offer again').not.toBeNull();
      expect(startAfterUnleftVisit(), 'and the offer is still that start\'s: it builds no picture and says so').toBe('offer');
    } finally {
      cancelRepair();
      restore();
    }
  });

  spec('FILE-61', 'keeps the download of a readable map for such a start: on any other the map is opened to be saved as a file', async () => {
    const saved = await savedMap('Left yesterday');
    await start(world.open());
    const result = await runCommand('maps.download', { map: saved }, { toggleMenu: () => {}, exportNotice: () => Promise.resolve(true) });
    expect(result.ok).toBe(false);
    expect(downloaded).toHaveLength(0);
  });

  spec('FILE-61', 'starts as any other once a visit was left, by a reload as by a closed tab', async () => {
    const saved = await savedMap('Left yesterday');
    const tab = world.open();
    await start(tab);
    endWithoutLeave();
    await start(tab);
    expect(startAfterUnleftVisit()).toBe('offer');
    // The player reloads: the page is left, and the next start is an ordinary one.
    window.dispatchEvent(new Event('pagehide'));
    endWithoutLeave();
    await start(tab);
    expect(startAfterUnleftVisit()).toBeNull();
    const leave = showRestoreDeadline();
    await act(async () => { await vi.advanceTimersByTimeAsync(RESTORE_AFTER_MS); });
    leave();
    expect(liveTabMap().state(), 'the offer resumed by itself, as on any start').toEqual({ id: saved, status: 'own' });
  });

  spec('FILE-61', 'changes no other tab\'s start: a tab beside the one that ended is offered the map as ever', async () => {
    const saved = await savedMap('Left yesterday');
    const ended = world.open();
    await start(ended);
    endWithoutLeave();
    // Another tab has its own storage, which holds nothing of the ended tab's mark.
    sessionStorage.clear();
    await start(world.open());
    expect(startAfterUnleftVisit()).toBeNull();
    const leave = showRestoreDeadline();
    await act(async () => { await vi.advanceTimersByTimeAsync(RESTORE_AFTER_MS); });
    leave();
    expect(liveTabMap().state()).toEqual({ id: saved, status: 'own' });
  });

  spec('FILE-61', 'where the browser keeps one map, offers it and waits after the first such end and after the second', async () => {
    createAutosave({ sink: slotSink, camera: () => undefined, history: () => undefined }).schedule(workingMap('Left yesterday'));
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);
    await start(null);
    expect(startAfterUnleftVisit()).toBeNull();
    for (const _end of [1, 2]) {
      endWithoutLeave();
      await start(null);
      expect(startAfterUnleftVisit()).toBe('offer');
      const leave = showRestoreDeadline();
      await act(async () => { await vi.advanceTimersByTimeAsync(RESTORE_AFTER_MS * 2); });
      leave();
      expect(restoreOffer()?.state.notes?.title, 'the offer still stands').toBe('Left yesterday');
    }
  });
});
