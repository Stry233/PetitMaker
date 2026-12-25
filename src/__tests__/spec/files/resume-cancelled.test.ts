// @vitest-environment jsdom
/** The saved session after a resume the repair's question stopped and Cancel ended. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { createAutosave } from '../../../io/storage/autosave';
import { AUTOSAVE_DEBOUNCE_MS } from '../../../io/storage/facts';
import { PREFS } from '../../../platform/storage/prefs';
import { useEditorStore } from '../../../state/store';
import { newMap } from '../../../editor/operations';
import { editorPort } from '../../../editor/live/context';
import { cancelRepair, repairAutomatically, repairByHand } from '../../../editor/opening/landmark-repair';
import { RESTORE_AFTER_MS } from '../../../editor/opening/restore-clock';
import { __setRestoreOffer, acceptRestoreOffer, restoreOffer, showRestoreDeadline } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { __setLiveMaps } from '../../../editor/live/tab-map';
import { houseInGems, seen } from './_files';
import { slotSink } from '../../_support/slot-sink';

const stored = (): string | null => localStorage.getItem(PREFS.autosave.key);
const store = () => useEditorStore.getState();

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  publishChosenSurfaces(false);
  __setRestoreOffer(null);
  // Each test is a page of its own, whose start stands the offer.
  __setLiveMaps();
});
afterEach(() => {
  cancelRepair();
  __setRestoreOffer(null);
  vi.useRealTimers();
  localStorage.clear();
});

describe('a session resumed into the repair question', () => {
  /** A session whose house grew since, so resuming it asks for a repair; returns the catalog's restore. */
  function visitAfterTheHouseGrew(): () => void {
    const { w, grow } = houseInGems();
    createAutosave({ sink: slotSink, camera: () => undefined, history: () => undefined }).schedule(w.state);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);
    const restore = grow();
    newMap(editorPort, 'hexia');
    void openTabMap();
    return restore;
  }

  spec('FILE-17', 'is on offer again when the question is cancelled, and waits for an answer', () => {
    const restore = visitAfterTheHouseGrew();
    try {
      const start = store().gridState;
      const offered = seen(restoreOffer()!.state);
      const record = stored();
      expect(acceptRestoreOffer()).toBe(true);
      expect(store().repairSession?.phase).toBe('choose');
      expect(restoreOffer()).toBeNull();
      cancelRepair();
      expect(store().gridState).toBe(start);
      expect(restoreOffer() && seen(restoreOffer()!.state)).toBe(offered);
      // On screen for longer than the offer's own wait, it does not open the question again by itself.
      const leave = showRestoreDeadline();
      vi.advanceTimersByTime(RESTORE_AFTER_MS * 2);
      leave();
      expect(store().repairSession).toBeNull();
      expect(restoreOffer()).not.toBeNull();
      expect(stored()).toBe(record);
    } finally {
      restore();
    }
  });

  spec('FILE-17', 'is on offer again when the hand repair it opened is cancelled', () => {
    const restore = visitAfterTheHouseGrew();
    try {
      const start = store().gridState;
      const offered = seen(restoreOffer()!.state);
      expect(acceptRestoreOffer()).toBe(true);
      expect(repairByHand()).toBe(true);
      expect(store().gridState).not.toBe(start);
      cancelRepair();
      expect(store().gridState).toBe(start);
      expect(restoreOffer() && seen(restoreOffer()!.state)).toBe(offered);
    } finally {
      restore();
    }
  });

  spec('FILE-17', 'is not offered a second time once the repair opened it', () => {
    const restore = visitAfterTheHouseGrew();
    try {
      const saved = restoreOffer()!.state;
      expect(acceptRestoreOffer()).toBe(true);
      expect(repairAutomatically()).not.toBeNull();
      expect(store().repairSession).toBeNull();
      expect(store().gridState).toBe(saved);
      expect(restoreOffer()).toBeNull();
    } finally {
      restore();
    }
  });
});
