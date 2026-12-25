/** Whether the map is as it was last exported. */
import { describe, it, expect } from 'vitest';
import { hasUnsavedEdits } from '../../../state/slices/engine';
import { useEditorStore } from '../../../state/store';
import { createDefaultRegistry } from '../../../rules';
import { parkLiveEditor, restoreParkedMap } from '../../../editor/live/context';
import { paintCmd } from '../../_support/map-state';
import { workingMap } from '../../_support/stored-maps';
import { firstInland } from '../../_support/legal-maps';
import { DEFAULT_MAP } from '../../../config/maps';
import { TerrainType } from '../../../core/model/types';

describe('hasUnsavedEdits', () => {
  it('counts a map never exported since it opened, and edits off the export mark', () => {
    expect(hasUnsavedEdits(0, null)).toBe(true);
    expect(hasUnsavedEdits(undefined, null)).toBe(true);
    expect(hasUnsavedEdits(0, 0)).toBe(false);
    expect(hasUnsavedEdits(3, null)).toBe(true);
    expect(hasUnsavedEdits(3, 3)).toBe(false);
    expect(hasUnsavedEdits(4, 3)).toBe(true);
  });
});

describe('the export mark', () => {
  const store = () => useEditorStore.getState();
  /** Opens a map, makes one edit on it and marks it exported. */
  function exportedMap(): void {
    store().loadMap(workingMap(), createDefaultRegistry());
    const { x, y } = firstInland(DEFAULT_MAP);
    expect(store().commandExecutor!.execute(paintCmd([{ x: x + 4, y }], TerrainType.Mountain, 1)).success).toBe(true);
    store().markExported();
    expect(hasUnsavedEdits(store().commandExecutor!.historyDepth(), store().exportedAt)).toBe(false);
  }

  it('is not carried over to the next map that opens', () => {
    exportedMap();
    store().loadMap(workingMap('Another map'), createDefaultRegistry());
    expect(store().exportedAt).toBeNull();
  });

  it('stays with a map set aside for a planet session and brought back', () => {
    exportedMap();
    const mark = store().exportedAt;
    const parked = parkLiveEditor(null, null)!;
    store().loadMap(workingMap('The planet canvas'), createDefaultRegistry());
    expect(store().exportedAt).toBeNull();
    restoreParkedMap(parked);
    expect(store().exportedAt).toBe(mark);
  });
});
