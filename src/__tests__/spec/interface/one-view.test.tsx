// @vitest-environment jsdom
/** UI-125: a touch phone with a large map builds one view at a time, and each view comes
 *  back with what it carried. The 2D view is the real one on its canvas renderer; jsdom has no
 *  WebGL, so the 3D scene is a stand-in at the door the scene chunk is loaded through. */
import '../../_support/pixi-env';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { spec } from '../../_support/spec';
import { I18nProvider } from '../../../i18n/context';
import { MapViews } from '../../../ui/app/MapViews';
import { seconds } from '../../../ui/design/motion';
import { resetStore, setArmed, setStoreModal, setStoreState } from '../../_support/store';
import { makeExecutor, makeState } from '../../_support/map-state';
import { rendererLayers } from '../../_support/renderer-layers';
import { sampleNotes } from '../../_support/picture-renderer';
import { useEditorStore } from '../../../state/store';
import { standIn } from '../../../state/map/map-stand-in';
import { ToolType } from '../../../state/editing/vocabulary';
import { selectionMarks } from '../../../state/selection/selection-marks';
import { layerNumbersDrawn } from '../../../state/map/layer-utils';
import { host } from '../../../editor/host/host';
import { startEditorTools } from '../../../editor/session/editor-tools';
import { installSelectionViewSync } from '../../../view/shared/overlay/selection-view-sync';
import { getActiveToolManager, getActiveView } from '../../../view/active-view';
import { getMapRenderer } from '../../../view/map2d/scene/renderer-registry';
import { ONE_VIEW_MIN_OBJECTS } from '../../../view/shared/viewport/one-view';
import type { CameraAngle } from '../../../state/display/view-camera';
import type { GridState, PlacedObject } from '../../../core/model/types';

const device = vi.hoisted(() => ({ phone: true }));
vi.mock('../../../platform/device/touch-phone', () => ({ isTouchPhone: () => device.phone }));

const tab = vi.hoisted(() => ({ status: 'own' as 'own' | 'paused' | 'none' }));
vi.mock('../../../ui/session/readings/use-tab-map', () => ({ useTabMapStatus: () => tab.status }));

/** The 3D scene's stand-in: it keeps what the canvas host tells it and draws nothing. */
const stage = vi.hoisted(() => {
  interface Angle { az: number; el: number; dist: number; tx?: number; tz?: number }
  /** An object that takes every call, keeping the last arguments of each by name. */
  const taker = (told: Map<string, unknown[]>): object => new Proxy({}, {
    get: (_t, name) => (typeof name === 'symbol' ? undefined : (...args: unknown[]) => { told.set(name, args); }),
  });
  class Scene {
    static prepare = async (): Promise<void> => {};
    readonly told = new Map<string, unknown[]>();
    destroyed = false;
    running = true;
    angle: Angle = { az: 45, el: 50, dist: 1 };
    onPerformanceLimit: (() => void) | null = null;
    onUnrecoverableLoss: (() => void) | null = null;
    onSceneLens: ((lens: number) => void) | null = null;
    private readonly view: object;
    constructor(_host: HTMLElement, readonly map: unknown) {
      this.view = {
        projection: taker(new Map()), overlay: taker(this.told), camera: {},
        rendersState: () => this.map, onNextPaint: (cb: () => void) => cb(),
        plopObject() {}, animateRotation() {}, animateGroupRotation() {}, showLoupe() {}, hideLoupe() {},
      };
      scenes.push(this);
    }
    asEditorView(): object { return this.view; }
    getCurrentAngle(): Angle { return this.angle; }
    applyCameraAngle(angle: Angle): void { this.angle = angle; }
    adoptCamera(other: Scene): void { this.angle = other.angle; }
    pause(): void { this.running = false; }
    resume(): void { this.running = true; }
    restCanvas(): void {}
    destroy(): void { this.destroyed = true; this.running = false; }
    setShown(): void {}
    setSceneLens(): void {}
    rebakeAnnotationText(): void {}
    setSceneView(...args: unknown[]): void { this.told.set('setSceneView', args); }
    setLayerVisibility(...args: unknown[]): void { this.told.set('setLayerVisibility', args); }
    setPassiveOverlays(...args: unknown[]): void { this.told.set('setPassiveOverlays', args); }
    setContentView(...args: unknown[]): void { this.told.set('setContentView', args); }
    setAnnotations(...args: unknown[]): void { this.told.set('setAnnotations', args); }
  }
  const scenes: Scene[] = [];
  return { Scene, scenes };
});
vi.mock('../../../view/map3d/scene/preload', () => ({
  loadSceneFor: async () => ({ MapRenderer3D: stage.Scene }),
  loadScene3D: async () => ({ MapRenderer3D: stage.Scene }),
  preloadScene3D: () => {},
}));

const FADE_MS = seconds('map.view.crossfade') * 1000;
const store = () => useEditorStore.getState();
const standing = () => stage.scenes.filter((scene) => !scene.destroyed);
const lastScene = () => stage.scenes[stage.scenes.length - 1]!;

/** A map of `count` trees, three cells apart. */
function mapOf(count: number): GridState {
  const state = makeState(160, 160);
  for (let i = 0; i < count; i++) {
    const tree: PlacedObject = { id: `t${i}`, catalogId: 'tree-apple', position: { x: 2 + (i % 50) * 3, y: 2 + Math.floor(i / 50) * 3 }, rotation: 0, elevation: 0 };
    state.objects.set(tree.id, tree);
  }
  return state;
}

/** Whether the 2D view holds a drawing of object `id`. */
const drawn2d = (id: string): boolean => rendererLayers(getMapRenderer()!).objectLayer.drawnCells(id) !== null;

let stops: Array<() => void> = [];

function mount(map: GridState) {
  setStoreState({ gridState: map, commandExecutor: makeExecutor(map) });
  stops = [installSelectionViewSync(), startEditorTools()];
  return render(<MotionConfig reducedMotion="always"><I18nProvider><MapViews /></I18nProvider></MotionConfig>);
}

/** Shows `mode` and lets the scene's build and the views' effects run; the fade is still under way. */
async function show(mode: '2d' | '3d'): Promise<void> {
  await act(async () => { store().setViewMode(mode); });
  await act(async () => {});
}

/** Lets the crossfade end. */
async function fadeOver(): Promise<void> {
  await act(async () => { vi.advanceTimersByTime(FADE_MS); });
}

async function showAndSettle(mode: '2d' | '3d'): Promise<void> {
  await show(mode);
  await fadeOver();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  resetStore();
  device.phone = true;
  tab.status = 'own';
  stage.scenes.length = 0;
});
afterEach(() => {
  cleanup();
  for (const stop of stops) stop();
  stops = [];
  vi.useRealTimers();
});

describe('a touch phone with a large map', () => {
  spec('UI-125', 'entering the 3D view lets go of what the 2D view drew once it has faded out, and returning draws it again', async () => {
    mount(mapOf(ONE_VIEW_MIN_OBJECTS));
    expect(drawn2d('t7')).toBe(true);
    await show('3d');
    expect(drawn2d('t7')).toBe(true);
    await fadeOver();
    expect(drawn2d('t7')).toBe(false);
    await show('2d');
    expect(drawn2d('t7')).toBe(true);
  });

  spec('UI-125', 'what was edited in the 3D view is drawn when the 2D view returns', async () => {
    const map = mapOf(ONE_VIEW_MIN_OBJECTS);
    mount(map);
    await showAndSettle('3d');
    const added: PlacedObject = { id: 'late', catalogId: 'tree-apple', position: { x: 155, y: 155 }, rotation: 0, elevation: 0 };
    act(() => {
      map.objects.set(added.id, added);
      map.objects.delete('t7');
      store().eventBus.emit('objects-changed', { added: [added], removed: ['t7'] });
    });
    expect(drawn2d('late')).toBe(false);
    await show('2d');
    expect(drawn2d('late')).toBe(true);
    expect(drawn2d('t7')).toBe(false);
    expect(drawn2d('t8')).toBe(true);
  });

  spec('UI-125', 'the 2D camera is the same in the 3D view and after returning', async () => {
    mount(mapOf(ONE_VIEW_MIN_OBJECTS));
    act(() => { host.camera.set2d({ x: -310, y: 120, zoom: 2 }); });
    const before = host.camera.get2d();
    expect(before).toBeDefined();
    await showAndSettle('3d');
    expect(host.camera.get2d()).toEqual(before);
    await showAndSettle('2d');
    expect(host.camera.get2d()).toEqual(before);
  });

  spec('UI-125', 'leaving the 3D view takes its scene down once it has faded out, and entering builds one again', async () => {
    mount(mapOf(ONE_VIEW_MIN_OBJECTS));
    await showAndSettle('3d');
    expect(standing()).toHaveLength(1);
    await show('2d');
    expect(standing()).toHaveLength(1);
    expect(lastScene().running).toBe(false);
    await fadeOver();
    expect(standing()).toHaveLength(0);
    await showAndSettle('3d');
    expect(stage.scenes).toHaveLength(2);
    expect(standing()).toEqual([lastScene()]);
    expect(lastScene().running).toBe(true);
  });

  spec('UI-125', 'a 3D view entered again before its fade ended keeps its scene', async () => {
    mount(mapOf(ONE_VIEW_MIN_OBJECTS));
    await showAndSettle('3d');
    await show('2d');
    await show('3d');
    await fadeOver();
    expect(stage.scenes).toHaveLength(1);
    expect(lastScene().destroyed).toBe(false);
    expect(lastScene().running).toBe(true);
  });

  spec('UI-125', 'a save made in the 2D view still carries the 3D camera, and the 3D view returns to it', async () => {
    mount(mapOf(ONE_VIEW_MIN_OBJECTS));
    await showAndSettle('3d');
    const turned: CameraAngle = { az: 130, el: 35, dist: 0.6, tx: 4, tz: -9 };
    lastScene().angle = turned;
    expect(host.camera.get3d()).toEqual(turned);
    await showAndSettle('2d');
    expect(host.camera.get3d()).toEqual(turned);
    await showAndSettle('3d');
    expect(stage.scenes).toHaveLength(2);
    expect(lastScene().angle).toEqual(turned);
    expect(host.camera.get3d()).toEqual(turned);
  });

  spec('UI-125', 'the selection, the armed tool, an open window and a blueprint step stand as they were after both views were rebuilt', async () => {
    const map = mapOf(ONE_VIEW_MIN_OBJECTS);
    mount(map);
    act(() => {
      setArmed({ tool: ToolType.ObjectPlacer, item: 'tree-apple' });
      setStoreModal('settings');
      setStoreState({
        selection: [{ kind: 'object', id: 't3' }],
        blueprintStep: { at: 'save', id: 41, frame: { x: 2, y: 2, w: 6, h: 4 }, start: 'strip', setAside: [], request: { tools: [], single: true, minSide: null }, pending: false },
      });
    });
    const kept = () => {
      const { selection, editMode, modals, blueprint, blueprintStep, regions } = store();
      return { selection, editMode, modals, blueprint, blueprintStep, regions };
    };
    const before = kept();
    await showAndSettle('3d');
    await showAndSettle('2d');
    await showAndSettle('3d');
    const after = kept();
    for (const key of Object.keys(before) as (keyof typeof before)[]) expect(after[key]).toBe(before[key]);
    expect(store().modals.settings).toBe(true);
  });

  spec('UI-125', 'a rebuilt 3D view shows the selection, the hidden layers, the grid lines and the notes, and the tools draw on it', async () => {
    const map = mapOf(ONE_VIEW_MIN_OBJECTS);
    map.annotations = sampleNotes();
    mount(map);
    act(() => {
      setStoreState({ selection: [{ kind: 'object', id: 't3' }], layerVisibility: { 2: false }, gridMode: 'terrain' });
    });
    await showAndSettle('3d');
    await showAndSettle('2d');
    await showAndSettle('3d');
    const scene = lastScene();
    expect(stage.scenes).toHaveLength(2);
    const s = store();
    expect(scene.told.get('setSelectionMarks')).toEqual([selectionMarks(map, s.selection, { showNumbers: layerNumbersDrawn(s), picked: s.pickedCell, frame: null })]);
    expect(scene.told.get('setLayerVisibility')).toEqual([{ 2: false }]);
    expect(scene.told.get('setPassiveOverlays')).toEqual([expect.objectContaining({ grid: 'terrain' })]);
    expect(scene.told.get('setAnnotations')?.[0]).toBe(map.annotations);
    expect(getActiveView()).toBe(scene.asEditorView());
    expect(getActiveToolManager()).not.toBeNull();
  });

  spec('UI-125', 'the 2D view returned to is the view the tools and the selection marks stood on', async () => {
    const map = mapOf(ONE_VIEW_MIN_OBJECTS);
    mount(map);
    act(() => { setStoreState({ selection: [{ kind: 'object', id: 't3' }] }); });
    const view = getActiveView()!;
    const marks = vi.spyOn(view.overlay, 'setSelectionMarks');
    await showAndSettle('3d');
    expect(getActiveView()).not.toBe(view);
    marks.mockClear();
    await show('2d');
    expect(getActiveView()).toBe(view);
    const s = store();
    expect(marks).toHaveBeenLastCalledWith(selectionMarks(map, s.selection, { showNumbers: layerNumbersDrawn(s), picked: s.pickedCell, frame: null }));
  });

  spec('UI-125', 'a map opened while the 3D view is on is drawn when the 2D view returns', async () => {
    mount(mapOf(ONE_VIEW_MIN_OBJECTS));
    await showAndSettle('3d');
    const next = mapOf(ONE_VIEW_MIN_OBJECTS + 10);
    await act(async () => { setStoreState({ gridState: next, commandExecutor: makeExecutor(next) }); });
    await act(async () => {});
    expect(drawn2d(`t${ONE_VIEW_MIN_OBJECTS + 5}`)).toBe(false);
    await show('2d');
    expect(drawn2d(`t${ONE_VIEW_MIN_OBJECTS + 5}`)).toBe(true);
  });

  spec('UI-125', 'a stand-in map and the live map under it keep the 3D camera across a rebuild', async () => {
    const map = mapOf(ONE_VIEW_MIN_OBJECTS);
    mount(map);
    await showAndSettle('3d');
    const shown = mapOf(40);
    await act(async () => { setStoreState({ mapStandIn: standIn(map, shown) }); });
    await act(async () => {});
    expect(standing()).toHaveLength(2);
    const turned: CameraAngle = { az: 200, el: 60, dist: 0.8, tx: -3, tz: 12 };
    lastScene().angle = turned;
    await showAndSettle('2d');
    expect(standing()).toHaveLength(0);
    expect(drawn2d('t7')).toBe(true);
    expect(host.camera.get3d()).toEqual(turned);
    await showAndSettle('3d');
    expect(lastScene().map).toBe(shown);
    expect(lastScene().angle).toEqual(turned);
    await act(async () => { setStoreState({ mapStandIn: null }); });
    await act(async () => {});
    expect(standing()).toEqual([lastScene()]);
    expect(lastScene().map).toBe(map);
    expect(lastScene().angle).toEqual(turned);
  });

  spec('UI-125', 'a picture of the map asked for from the 3D view is taken of the map drawn, which is let go again after it', async () => {
    mount(mapOf(ONE_VIEW_MIN_OBJECTS));
    await showAndSettle('3d');
    expect(drawn2d('t7')).toBe(false);
    let picture: HTMLCanvasElement | null = null;
    let drawnForIt = false;
    act(() => {
      picture = host.capture2d({ maxPx: 64 });
      drawnForIt = drawn2d('t7');
    });
    expect(picture).not.toBeNull();
    expect(drawnForIt).toBe(true);
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(drawn2d('t7')).toBe(false);
  });

  spec('UI-125', 'a tab whose map another tab took over lets go of nothing it had built', async () => {
    const view = mount(mapOf(ONE_VIEW_MIN_OBJECTS));
    const again = () => view.rerender(<MotionConfig reducedMotion="always"><I18nProvider><MapViews /></I18nProvider></MotionConfig>);
    // The fade is under way as the tab freezes.
    await show('3d');
    tab.status = 'paused';
    act(again);
    await fadeOver();
    expect(drawn2d('t7')).toBe(true);
    // A switch made while frozen.
    await showAndSettle('2d');
    expect(standing()).toHaveLength(1);
    expect(drawn2d('t7')).toBe(true);
    // The map taken back: the next switch is a phone's again.
    tab.status = 'own';
    act(again);
    await showAndSettle('3d');
    expect(stage.scenes).toHaveLength(1);
    expect(drawn2d('t7')).toBe(false);
  });
});

describe('every other device and map', () => {
  const bothStayBuilt = async (): Promise<void> => {
    await showAndSettle('3d');
    expect(drawn2d('t7')).toBe(true);
    await showAndSettle('2d');
    expect(standing()).toHaveLength(1);
    await showAndSettle('3d');
    expect(stage.scenes).toHaveLength(1);
    expect(lastScene().running).toBe(true);
    expect(drawn2d('t7')).toBe(true);
  };

  spec('UI-125', 'a device that is no touch phone keeps both views built on a large map', async () => {
    device.phone = false;
    mount(mapOf(ONE_VIEW_MIN_OBJECTS));
    await bothStayBuilt();
  });

  spec('UI-125', 'a phone keeps both views built on a map under 2,000 objects', async () => {
    mount(mapOf(ONE_VIEW_MIN_OBJECTS - 1));
    await bothStayBuilt();
  });
});
