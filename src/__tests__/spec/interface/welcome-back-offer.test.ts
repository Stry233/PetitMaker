// @vitest-environment jsdom
/** The welcome-back offer behind the welcome tips: what a Show me does never withdraws it. */
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { act } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { useEditorStore } from '../../../state/store';
import { installEditorSession } from '../../../editor/session/install';
import { __setRestoreOffer, publishChosenSurfaces, restoreOffer, standRestoreOffer } from '../../../editor/session/restore';
import { autosave } from '../../../editor/session/autosave';
import { editorPort } from '../../../editor/session/context';
import { newMap } from '../../../editor/operations';
import { createAutosave, readRestorableAutosave } from '../../../io/storage/autosave';
import { AUTOSAVE_DEBOUNCE_MS } from '../../../io/storage/facts';
import { PREFS } from '../../../platform/storage/prefs';
import { paintTerrainCommand } from '../../../core/model/command-build';
import { TerrainType } from '../../../core/model/types';
import { builtMap, seen } from '../files/_files';

const store = () => useEditorStore.getState();
let stop = (): void => {};

/** One edit on the open map, as a brush tap makes it. */
function paint(x: number): void {
  act(() => { expect(store().commandExecutor!.execute(paintTerrainCommand([{ x, y: 30 }], TerrainType.Mountain, 1)).success).toBe(true); });
}

beforeEach(() => {
  localStorage.clear();
  // The start question is answered, so no window of its own stands over the visit.
  localStorage.setItem(PREFS.newMapStart.key, 'original');
  vi.useFakeTimers();
  publishChosenSurfaces(false);
  __setRestoreOffer(null);
});
afterEach(() => {
  stop();
  store().setTourRunning(false);
  __setRestoreOffer(null);
  autosave.clear();
  vi.useRealTimers();
  localStorage.clear();
});

spec('UI-51', 'keeps the welcome-back offer through a try made in a Show me, and the saved session with it', () => {
  const w = builtMap();
  createAutosave({ camera: () => undefined, history: () => undefined }).schedule(w.state);
  vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);
  const built = seen(w.state);
  newMap(editorPort, 'hexia');
  standRestoreOffer();
  stop = installEditorSession({ frameFlashMs: 0 });
  act(() => store().setTourRunning(true));
  act(() => store().setTourPhase({ kind: 'show', card: 0, step: 0 }));
  act(() => store().poseTour({}));
  expect(store().tourBorrow).not.toBeNull();
  paint(30);
  expect(restoreOffer(), 'the try leaves the offer standing').not.toBeNull();
  act(() => store().finishTour());
  vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);
  expect(restoreOffer() && seen(restoreOffer()!.state)).toBe(built);
  expect(seen(readRestorableAutosave()!.state)).toBe(built);
  // The visitor's own first edit, once the tips are closed, sets to work as before.
  paint(31);
  expect(restoreOffer()).toBeNull();
});
