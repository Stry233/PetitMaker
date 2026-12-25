/** Edits and waits of the map-library and assistant-session spec tests, which run under fake timers
 *  against the live editor and its autosave. */
import { act } from '@testing-library/react';
import { expect, vi } from 'vitest';
import { paintTerrainCommand } from '../../core/model/command-build';
import { TerrainType } from '../../core/model/types';
import { autosave } from '../../editor/live/autosave';
import { AUTOSAVE_DEBOUNCE_MS } from '../../io/storage/facts';
import { useEditorStore } from '../../state/store';

/** Paints a mountain at (`x`, 30) on the open map as one edit. */
export function paintMountain(x: number): void {
  act(() => { expect(useEditorStore.getState().commandExecutor!.execute(paintTerrainCommand([{ x, y: 30 }], TerrainType.Mountain, 1)).success).toBe(true); });
}

/** Lets the pending autosave fire and land. */
export async function settleAutosave(): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS); });
  await autosave.settled();
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}

/** Lets the pending autosave fire and land, then lets a further debounce pass, so a save its
 *  landing scheduled fires as well. */
export async function settleAutosaveThenDebounce(): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS); });
  await autosave.settled();
  await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS); });
}
