// @vitest-environment jsdom
/** An illustration is the picture of the map it was made from: it is never chosen for another map. */
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { tabWorld } from '../../_support/tab-world';
import { workingMap } from '../../_support/stored-maps';
import { autosave } from '../../../editor/live/autosave';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps } from '../../../editor/live/tab-map';
import { selectedVersion, versionStore } from '../../../editor/live/stylize-versions';
import { loadMap, newMap } from '../../../editor/operations';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend } from '../../../io/storage/maps/map-backend';
import { paintTerrainCommand } from '../../../core/model/command-build';
import { TerrainType } from '../../../core/model/types';
import { useEditorStore } from '../../../state/store';

let unbind = (): void => {};
/** A take of the map on screen, chosen for the share picture as the studio's job leaves it. */
const take = () => versionStore.mint({ kind: 'proc', direction: 'ink' as never, image: {} as ImageBitmap, mapEdit: versionStore.currentMapEdit() });

beforeEach(() => {
  localStorage.clear();
  __setLiveMaps(createMapLibrary(memoryMapBackend()), tabWorld().open().ports);
  newMap(editorPort, 'hexia');
  versionStore.reset();
  unbind = versionStore.bindMapEvents(useEditorStore.getState().eventBus);
});
afterEach(() => {
  unbind();
  versionStore.reset();
  autosave.clear();
  __setLiveMaps();
});

describe('an illustration of a map', () => {
  spec('FILE-55', 'is not chosen for another map opened in the tab, and leaves the shelf', () => {
    const made = take();
    expect(selectedVersion()?.id).toBe(made!.id);
    loadMap(editorPort, workingMap('Another map'));
    expect(selectedVersion()).toBeNull();
    expect(versionStore.getState().versions).toEqual([]);
  });

  spec('FILE-55', 'leaves with an edit of its map, and one begun before another map opened is not taken for that map', () => {
    const made = take();
    expect(useEditorStore.getState().commandExecutor!.execute(paintTerrainCommand([{ x: 30, y: 30 }], TerrainType.Mountain, 1)).success).toBe(true);
    expect(selectedVersion()).toBeNull();
    // A take whose job began on the map the tab left carries that map's count, and is refused.
    const begun = versionStore.currentMapEdit();
    loadMap(editorPort, workingMap('Another map'));
    expect(versionStore.mint({ kind: 'proc', direction: 'ink' as never, image: {} as ImageBitmap, mapEdit: begun })).toBeNull();
    expect(made).not.toBeNull();
  });
});
