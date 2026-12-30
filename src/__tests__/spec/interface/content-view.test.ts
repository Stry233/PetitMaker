// @vitest-environment jsdom
/** The content view: what each view draws in 2D, and what it keeps from the pointer and the selection. */
import '../../_support/pixi-env';
import type * as PIXI from 'pixi.js-legacy';
import { beforeEach, describe, expect } from 'vitest';
import { contentShown, type ContentView } from '../../../state/map/content-view';
import { shownOn } from '../../../state/selection/selection';
import { ToolType } from '../../../state/editing/vocabulary';
import { useEditorStore } from '../../../state/store';
import { createDefaultRegistry } from '../../../rules';
import { ObjectLayer } from '../../../view/map2d/layers/object-layer';
import { resetStore, setArmed, setStoreState } from '../../_support/store';
import { spec } from '../../_support/spec';
import { world } from '../_world';

/** A map with a tree and a road tile, and the ids of both. */
function planted() {
  const w = world(), at = w.openGround(6, 6);
  const tree = w.place('tree-fir', at.x + 1, at.y + 1).id!, road = w.place('path-tilled-soil', at.x + 4, at.y + 4).id!;
  return { w, at, tree, road };
}

/** Whether the drawing named `id` stands under `root` with nothing hidden on the way to it. */
function drawn(root: PIXI.Container, id: string): boolean {
  if (!root.visible) return false;
  return root.name === id || root.children.some((child) => 'children' in child && drawn(child as PIXI.Container, id));
}

beforeEach(resetStore);

describe('content view', () => {
  spec('UI-131', 'draws everything, the flooring, or no object, and everything for a picture', () => {
    const { w, tree, road } = planted();
    const layer = new ObjectLayer({ state: () => w.state, requestRender: () => {} });
    layer.addObjects([...w.state.objects.values()]);
    const seen = (): boolean[] => [tree, road].map((id) => drawn(layer.container, id));
    const shown = (['all', 'floor', 'terrain'] as ContentView[]).map((view) => { layer.setContentView(view); return seen(); });
    expect(shown).toEqual([[true, true], [false, true], [false, false]]);
    expect(layer.withAllContent(seen)).toEqual([true, true]);
    expect(seen()).toEqual([false, false]);
  });

  spec('UI-131', 'widens while a mode lays what it would hide', () => {
    const shown = (mode: 'object' | 'road' | 'mountain'): string => contentShown({ contentView: 'terrain', editMode: { mode } });
    expect([shown('object'), shown('road'), shown('mountain')]).toEqual(['all', 'floor', 'terrain']);
  });

  spec('UI-131', 'keeps an object it leaves out from the pointer and leaves the ground to it', () => {
    const { w, at, tree } = planted();
    const shown = shownOn({ gridState: w.state, layerVisibility: {}, contentView: 'terrain' });
    expect(shown({ kind: 'object', id: tree })).toBe(false);
    expect(shown({ kind: 'terrain', x: at.x, y: at.y })).toBe(true);
  });

  spec('UI-131', 'drops an object from the selection as it goes, by the switch or by the mode that drew it closing', () => {
    const { w, tree } = planted();
    const store = useEditorStore.getState();
    const select = (): void => { setStoreState({ selection: [{ kind: 'object', id: tree }] }); };
    store.loadMap(w.state, createDefaultRegistry());
    select();
    store.setContentView('terrain');
    expect(useEditorStore.getState().selection).toEqual([]);

    setArmed({ tool: ToolType.ObjectPlacer });
    select();
    store.setEditMode({ mode: null });
    expect(useEditorStore.getState().selection).toEqual([]);
  });

  spec('UI-131', 'shows everything on a map just opened', () => {
    const store = useEditorStore.getState();
    store.setContentView('terrain');
    store.loadMap(planted().w.state, createDefaultRegistry());
    expect(useEditorStore.getState().contentView).toBe('all');
  });
});
