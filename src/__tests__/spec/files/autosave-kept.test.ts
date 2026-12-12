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
import { PREFS } from '../../../platform/storage/prefs';
import { builtMap, seen } from './_files';

const stored = (): string | null => localStorage.getItem(PREFS.autosave.key);

/** A compression worker that never answers, as one whose page is hidden before it does. */
class SilentWorker {
  static input: Uint8Array | null = null;
  postMessage(input: Uint8Array) { SilentWorker.input = input; }
  terminate() {}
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
    const autosave = createAutosave({ camera: () => undefined, history: () => undefined });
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
    const autosave = createAutosave({ camera: () => undefined, history: () => undefined });
    // The map as a save written whole on the page restores it.
    autosave.schedule(large);
    autosave.flush();
    const whole = seen(readRestorableAutosave()!.state);
    autosave.clear();
    SilentWorker.input = null;

    autosave.schedule(large);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);
    expect(SilentWorker.input, 'the save went to the worker').not.toBeNull();
    expect(stored()).toBeNull();
    window.dispatchEvent(new Event('pagehide'));
    expect(readRestorableAutosave() && seen(readRestorableAutosave()!.state)).toBe(whole);
  });
});
