// @vitest-environment jsdom
/** FILE-54: the picture of the tab's map, drawn once its save has stood and kept with the map. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { tabWorld, type TabWorld } from '../../_support/tab-world';
import { installEditorSession } from '../../../editor/session/install';
import { THUMB_QUIET_MS } from '../../../editor/session/map-thumb';
import { acceptRestoreOffer } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { autosave } from '../../../editor/live/autosave';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps, liveMaps, liveTabMap } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { AUTOSAVE_DEBOUNCE_MS } from '../../../io/storage/facts';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { THUMB_MAX, mapFacts } from '../../../io/storage/maps/map-facts';
import { createTabMap } from '../../../io/storage/maps/tab-map';
import { storedSave, workingMap } from '../../_support/stored-maps';
import { jpegOfSize } from '../../_support/jpeg';
import { paintMountain } from '../../_support/autosave-steps';

/** The pictures the renderer was asked for, each naming the save it shows; the test's renderer draws none. */
const drawn = vi.hoisted(() => [] as string[]);
/** What each picture was asked as: its long side, and each encoding asked of it. `fits` is the
 *  highest quality whose text an entry takes, and `as` the text a picture is encoded to when set. */
const asked = vi.hoisted(() => ({ sides: [] as number[], encodings: [] as string[], fits: 1, long: 0, as: null as string | null }));
vi.mock('../../../view/map2d/capture/thumbnail', async (real) => ({
  ...await real<typeof import('../../../view/map2d/capture/thumbnail')>(),
  mapPicture: async (_state: unknown, side: number, opts: { version?: string | number }) => {
    drawn.push(String(opts.version));
    asked.sides.push(side);
    return {
      toDataURL: (type: string, quality: number) => {
        asked.encodings.push(`${type} ${quality}`);
        if (quality > asked.fits) return `data:image/jpeg;base64,${'A'.repeat(asked.long)}`;
        return asked.as ?? `data:image/jpeg;base64,${btoa(String(opts.version))}`;
      },
    };
  },
}));

let backend: MapBackend;
let world: TabWorld;
let stop = (): void => {};

/** Lets the owed save land. */
async function saved(): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS); });
  await autosave.settled();
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}
const quiet = () => act(async () => { await vi.advanceTimersByTimeAsync(THUMB_QUIET_MS + 50); });
const entry = () => liveMaps().entry(liveTabMap().state().id!)!;

beforeEach(async () => {
  localStorage.clear();
  vi.useFakeTimers();
  drawn.length = 0;
  Object.assign(asked, { sides: [], encodings: [], fits: 1, long: THUMB_MAX + 1, as: null });
  backend = memoryMapBackend();
  world = tabWorld();
  __setLiveMaps(createMapLibrary(backend), world.open().ports);
  newMap(editorPort, 'hexia');
  stop = installEditorSession({ frameFlashMs: 0 });
  // The page stands the tab's saved map on offer, and the visitor resumes it.
  await act(async () => { await openTabMap(); await acceptRestoreOffer(); });
});
afterEach(() => {
  stop();
  stop = () => {};
  autosave.clear();
  __setLiveMaps();
  vi.useRealTimers();
});

describe('the picture of the tab\'s map', () => {
  spec('FILE-54', 'is drawn once the map\'s save has stood a while, and kept with the map as the picture of that save', async () => {
    paintMountain(30);
    await saved();
    expect(entry().thumb, 'not as the save lands').toBeUndefined();
    await quiet();
    expect(entry()).toMatchObject({ thumbAt: entry().changedAt });
    expect(entry().thumb).toMatch(/^data:image\/jpeg/);
    expect(drawn).toHaveLength(1);

    // Edits that follow one another draw nothing between them: one picture, of the last save.
    vi.setSystemTime(Date.now() + 60_000);
    paintMountain(31);
    await saved();
    paintMountain(32);
    await saved();
    await quiet();
    expect(drawn).toHaveLength(2);
    expect(entry().thumbAt).toBe(entry().changedAt);
  });

  spec('FILE-54', 'waits while a pointer is down, so no stroke waits for it', async () => {
    paintMountain(30);
    await saved();
    act(() => { window.dispatchEvent(new MouseEvent('pointerdown')); });
    await quiet();
    await quiet();
    expect(drawn).toEqual([]);
    expect(entry().thumb).toBeUndefined();
    act(() => { window.dispatchEvent(new MouseEvent('pointerup')); });
    await quiet();
    expect(drawn).toHaveLength(1);
    expect(entry().thumbAt).toBe(entry().changedAt);
  });

  spec('FILE-54', 'is drawn at 1,024 px on the map\'s long side and kept as a JPEG of quality 0.9', async () => {
    paintMountain(30);
    await saved();
    await quiet();
    expect(asked.sides).toEqual([1024]);
    expect(asked.encodings).toEqual(['image/jpeg 0.9']);
  });

  spec('FILE-54', 'is kept at a lower quality where the first is longer than an entry takes', async () => {
    asked.fits = 0.75;
    paintMountain(30);
    await saved();
    await quiet();
    expect(entry().thumb, 'the map still has its picture').toMatch(/^data:image\/jpeg/);
    expect(entry().thumb!.length).toBeLessThanOrEqual(THUMB_MAX);
    expect(entry().thumbAt).toBe(entry().changedAt);
    expect(asked.encodings[0]).toBe('image/jpeg 0.9');
    expect(Number(asked.encodings.at(-1)!.split(' ')[1])).toBeLessThanOrEqual(0.75);
  });

  spec('FILE-54', 'is drawn again once, with no new save, where the kept picture is of the earlier small size', async () => {
    // A map an earlier build saved and pictured at 338 px, which a new tab resumes.
    stop();
    const earlier = world.open();
    const library = createMapLibrary(backend);
    const tab = createTabMap(library, earlier.ports);
    const state = workingMap('Kept small');
    expect(await tab.write(storedSave(state), mapFacts(state))).toBe('stored');
    const id = tab.state().id!;
    expect(await library.setThumb(id, jpegOfSize(338, 280), library.entry(id)!.changedAt)).toBe('stored');
    earlier.close();
    __setLiveMaps(createMapLibrary(backend), world.open().ports);
    newMap(editorPort, 'hexia');
    stop = installEditorSession({ frameFlashMs: 0 });
    await act(async () => { await openTabMap(); await acceptRestoreOffer(); });
    expect(liveTabMap().state().id).toBe(id);

    // The picture comes out small again, as a planet a few cells wide would: it is the picture of that save.
    asked.as = jpegOfSize(300, 250);
    await quiet();
    expect(drawn).toHaveLength(1);
    expect(entry().thumb).toBe(jpegOfSize(300, 250));
    await quiet();
    await quiet();
    expect(drawn, 'not drawn over and over').toHaveLength(1);
  });

  spec('FILE-54', 'draws none for a map that holds nothing, which is not kept', async () => {
    await quiet();
    expect(liveTabMap().state().status).toBe('none');
    expect(drawn).toEqual([]);
  });
});
