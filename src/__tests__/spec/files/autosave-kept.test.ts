// @vitest-environment jsdom
/** The session kept through a sitting with no pause and a page hidden while a save is under way. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { latticeMap } from '../../_support/legal-maps';
import { createAutosave, readRestorableAutosave } from '../../../io/storage/autosave';
import { AUTOSAVE_DEBOUNCE_MS, AUTOSAVE_LONGEST_WAIT_MS } from '../../../io/storage/facts';
import { COMPRESS_RECORD_AT } from '../../../io/storage/record-codec';
import { serialize } from '../../../io/save/json-codec';
import { DEFAULT_MAP } from '../../../config/maps';
import type { GridState } from '../../../core/model/types';
import { PREFS } from '../../../platform/storage/prefs';
import { builtMap, seen } from './_files';
import { slotSink } from '../../_support/slot-sink';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend } from '../../../io/storage/maps/map-backend';
import { createTabMap } from '../../../io/storage/maps/tab-map';
import { readStoredSave } from '../../../io/storage/stored-save';
import { tabWorld } from '../../_support/tab-world';

const stored = (): string | null => localStorage.getItem(PREFS.autosave.key);

/** A compression worker that never answers, as one whose page is hidden before it does. */
class SilentWorker {
  static input: Uint8Array | null = null;
  postMessage(input: Uint8Array) { SilentWorker.input = input; }
  terminate() {}
}

/** A tab whose autosave stores through its record, as the app's does where the browser keeps several
 *  maps, with the large map stored once so the tab has a record of its own. */
async function recordPage(large: GridState) {
  const backend = memoryMapBackend();
  const world = tabWorld();
  const tab = createTabMap(createMapLibrary(backend), world.open().ports);
  const autosave = createAutosave({
    sink: { write: (save, facts, how) => tab.write(save, facts, how), made: () => tab.made(), starved: () => tab.starved() },
    camera: () => undefined, history: () => undefined,
  });
  autosave.schedule(large);
  autosave.flush();
  await autosave.settled();
  const id = tab.state().id!;
  const storedTitle = async (): Promise<string | undefined> => readStoredSave((await backend.save(id))!)?.state.notes?.title;
  return { autosave, tab, world, id, storedTitle };
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

describe('the autosaved session', () => {
  spec('FILE-16', 'is stored within the longest wait while edits follow one another with no pause', () => {
    const w = builtMap();
    const autosave = createAutosave({ sink: slotSink, camera: () => undefined, history: () => undefined });
    const at = w.openGround(12, 2);
    const gap = AUTOSAVE_DEBOUNCE_MS - 500;
    const edits = Math.ceil((2 * AUTOSAVE_LONGEST_WAIT_MS) / gap);
    const before = w.state.objects.size;
    for (let i = 0; i < edits; i++) {
      expect(w.place('decoration-amberfall-blue-gems', at.x + (i % 12), at.y + Math.floor(i / 12)).ok).toBe(true);
      autosave.schedule(w.state);
      vi.advanceTimersByTime(gap);
    }
    // The page dies here with no word from the browser: what is stored is all that comes back.
    const kept = readRestorableAutosave();
    expect(kept, 'a session is stored').not.toBeNull();
    const missing = before + edits - kept!.state.objects.size;
    expect(missing).toBeLessThanOrEqual(Math.ceil(AUTOSAVE_LONGEST_WAIT_MS / gap));
    // Nothing of this sitting is left owed to a later test's page events.
    autosave.clear();
  });

  spec('FILE-16', 'is stored at once when the page is hidden while a large save is still being compressed', () => {
    vi.stubGlobal('Worker', SilentWorker);
    const large = latticeMap(DEFAULT_MAP, 1);
    expect(serialize(large).length).toBeGreaterThan(COMPRESS_RECORD_AT);
    const autosave = createAutosave({ sink: slotSink, camera: () => undefined, history: () => undefined });
    // The map as a save written whole on the page restores it.
    autosave.schedule(large);
    autosave.flush();
    const whole = seen(readRestorableAutosave()!.state);
    localStorage.removeItem(PREFS.autosave.key);
    SilentWorker.input = null;

    autosave.schedule(large);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);
    expect(SilentWorker.input, 'the save went to the worker').not.toBeNull();
    expect(stored()).toBeNull();
    window.dispatchEvent(new Event('pagehide'));
    expect(readRestorableAutosave() && seen(readRestorableAutosave()!.state)).toBe(whole);
  });

  spec('FILE-16', 'is kept for the map at once when the page is hidden while a large save of a map kept as a record is still being compressed', async () => {
    vi.stubGlobal('Worker', SilentWorker);
    const large = latticeMap(DEFAULT_MAP, 1);
    const page = await recordPage(large);
    expect(page.world.journal()).toEqual([]);
    SilentWorker.input = null;

    large.notes = { title: 'Edited before the page hid' };
    page.autosave.schedule(large);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);
    expect(SilentWorker.input, 'the save went to the worker').not.toBeNull();
    window.dispatchEvent(new Event('pagehide'));
    // The page runs nothing further: what the journal holds by now is what the next start takes in.
    expect(page.world.journal().map(([key]) => key.split('@')[0])).toEqual([page.id]);
    await page.autosave.settled();
    expect(await page.storedTitle()).toBe('Edited before the page hid');
  });

  spec('FILE-51', 'a large save still being compressed as the tab leaves its map is stored as that map', async () => {
    vi.stubGlobal('Worker', SilentWorker);
    const large = latticeMap(DEFAULT_MAP, 1);
    const page = await recordPage(large);
    SilentWorker.input = null;

    large.notes = { title: 'Edited before the tab left' };
    page.autosave.schedule(large);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);
    expect(SilentWorker.input, 'the save went to the worker').not.toBeNull();
    // What every way of opening another map does first: hand over what is owed, then let the map go.
    page.autosave.flush();
    page.tab.release();
    await page.autosave.settled();
    expect(await page.storedTitle()).toBe('Edited before the tab left');
  });
});
