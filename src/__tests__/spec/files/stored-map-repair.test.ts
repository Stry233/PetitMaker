// @vitest-environment jsdom
/** The tab's saved map resumed into the repair's question: what stays stored when the question or the
 *  hand repair is cancelled, and what opens when the repair goes through. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { createAutosave, readRestorableAutosave } from '../../../io/storage/autosave';
import { AUTOSAVE_DEBOUNCE_MS } from '../../../io/storage/facts';
import { PREFS } from '../../../platform/storage/prefs';
import { useEditorStore } from '../../../state/store';
import { newMap } from '../../../editor/operations';
import { editorPort } from '../../../editor/live/context';
import { installEditorSession } from '../../../editor/session/install';
import { autosave } from '../../../editor/live/autosave';
import { __setLiveMaps } from '../../../editor/live/tab-map';
import { cancelRepair, repairAutomatically, repairByHand } from '../../../editor/opening/landmark-repair';
import { __setRestoreOffer, acceptRestoreOffer } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { houseInGems, seen } from './_files';
import { slotSink } from '../../_support/slot-sink';

const stored = (): string | null => localStorage.getItem(PREFS.autosave.key);
const store = () => useEditorStore.getState();
let stop = (): void => {};

beforeEach(() => {
  localStorage.clear();
  // The start question is answered, so no window of its own stands over the visit.
  localStorage.setItem(PREFS.newMapStart.key, 'original');
  vi.useFakeTimers();
  publishChosenSurfaces(false);
});
afterEach(() => {
  cancelRepair();
  __setRestoreOffer(null);
  stop();
  stop = () => {};
  autosave.clear();
  vi.useRealTimers();
  localStorage.clear();
});

describe('a saved map resumed into the repair question', () => {
  /** A visit whose saved map holds a house that grew since, so opening it asks for a repair; returns
   *  the catalog's restore and what the saved map looks like. */
  async function visitAfterTheHouseGrew(): Promise<{ restore: () => void; saved: string }> {
    const { w, grow } = houseInGems();
    createAutosave({ sink: slotSink, camera: () => undefined, history: () => undefined }).schedule(w.state);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);
    const saved = seen(readRestorableAutosave()!.state);
    const restore = grow();
    // Each visit is a page of its own: a tab starts once.
    __setLiveMaps();
    newMap(editorPort, 'hexia');
    stop = installEditorSession({ frameFlashMs: 0 });
    await openTabMap();
    expect(acceptRestoreOffer()).toBe(true);
    return { restore, saved };
  }

  spec('FILE-17', 'stays saved as it is when the question is cancelled, and the empty map of the start stays open', async () => {
    const { restore } = await visitAfterTheHouseGrew();
    try {
      const start = store().gridState;
      const record = stored();
      expect(store().repairSession?.phase).toBe('choose');
      expect(store().gridState).toBe(start);
      cancelRepair();
      expect(store().gridState).toBe(start);
      expect(store().repairSession).toBeNull();
      vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS * 10);
      expect(stored()).toBe(record);
    } finally {
      restore();
    }
  });

  spec('FILE-17', 'stays saved as it is when the hand repair it opened is cancelled', async () => {
    const { restore } = await visitAfterTheHouseGrew();
    try {
      const start = store().gridState;
      const record = stored();
      expect(repairByHand()).toBe(true);
      expect(store().gridState).not.toBe(start);
      cancelRepair();
      expect(store().gridState).toBe(start);
      vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS * 10);
      expect(stored()).toBe(record);
    } finally {
      restore();
    }
  });

  spec('FILE-17', 'opens repaired once the repair goes through, and is saved as it then stands', async () => {
    const { restore, saved } = await visitAfterTheHouseGrew();
    try {
      expect(repairAutomatically()).not.toBeNull();
      expect(store().repairSession).toBeNull();
      expect(seen(store().gridState!)).not.toBe(saved);
      vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);
      expect(seen(readRestorableAutosave()!.state)).toBe(seen(store().gridState!));
    } finally {
      restore();
    }
  });
});
