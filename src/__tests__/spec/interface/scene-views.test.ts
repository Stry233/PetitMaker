// @vitest-environment jsdom
/** The 3D map's views: stepping through them, leaving them, what a press does in them and where a
 *  change of view lands. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act, fireEvent, renderHook } from '@testing-library/react';
import { translations } from '../../_support/locale-tables';
import { I18nProvider } from '../../../i18n/context';
import { spec } from '../../_support/spec';
import { armedEditMode, resetStore, setStoreState } from '../../_support/store';
import { TerrainType, rect, world, type SpecWorld } from '../_world';
import { plateau } from '../editing/_editing';
import { LOCALES } from '../../../core/model/locale';
import type { MacroCoord } from '../../../core/model/types';
import { keyBindings } from '../../../editor/commands/commands';
import { runCommand } from '../../../editor/commands/run';
import { newMap } from '../../../editor/operations/map';
import { editorPort } from '../../../editor/live/context';
import { startPlanetEditing, stopPlanetEditing } from '../../../editor/planet/planet-editing';
import { createDefaultRegistry } from '../../../rules';
import { heldToken, prettyCombo } from '../../../platform/input/combo';
import { installKeyTracking } from '../../../platform/input/held-keys';
import { ShortcutManager } from '../../../platform/input/shortcut-manager';
import { __resetMotionState, setReducedMotion } from '../../../platform/channels/motion-state';
import { acquireOverlayLock } from '../../../platform/channels/overlay-state';
import { setToastPresenter } from '../../../platform/channels/toast-bus';
import { ToolType } from '../../../state/editing/vocabulary';
import { PRESETS } from '../../../state/keymap/registry';
import { effectiveCombo } from '../../../state/keymap/resolve';
import { useKeybinds } from '../../../state/keymap/store';
import { TOOLBAR_CONTEXTS } from '../../../state/keymap/toolbar';
import { lensStep, type SceneView } from '../../../state/display/scene-view';
import { sessionOffers } from '../../../state/session/session-offer';
import { useEditorStore } from '../../../state/store';
import { useSceneHint } from '../../../ui/session/readings/use-scene-hint';
import { pressFactsAt } from '../../../view/interaction/pointer/press-facts';
import { WalkPointer } from '../../../view/interaction/pointer/walk-pointer';
import { CREEP_FACTOR, RUN_FACTOR, useWasdPan } from '../../../view/interaction/use-view-shortcuts';
import { teleportHeld, walkIntent } from '../../../view/interaction/walk-intent';
import { resolvePress, type PressPlan } from '../../../view/interaction/press/press-plan';
import { SCENE_VIEWS } from '../../../core/game/profile';
import { clearingAt, landEntry, openBearing, settleEntry } from '../../../view/map3d/geometry/walk/scene-view-rules';
import { anchorMiddle } from '../../../view/map3d/geometry/walk/walk-world';
import { stagedViews } from './_scene-views';
import { pointOf, standing, treeShape, walkingWorld } from './_walk';

const s = () => useEditorStore.getState();
const shift = (c: MacroCoord, dx: number, dy: number): MacroCoord => ({ x: c.x + dx, y: c.y + dy });

/** Opens `w` as the live map, shown in the 3D view with the hand. */
function open(w: SpecWorld): void {
  setStoreState({ gridState: w.state, commandExecutor: w.sandbox.executor, selection: [], viewMode: '3d', ...armedEditMode({ tool: ToolType.Hand }) });
}

let toasts: string[] = [];
let stop = (): void => {};
beforeEach(() => {
  resetStore();
  useKeybinds.getState().resetAll();
  toasts = [];
  stop = setToastPresenter((text) => { toasts.push(text); });
});
afterEach(() => { stop(); __resetMotionState(); });

describe('stepping through the views', () => {
  spec('UI-104', 'the next view goes free, photo, play, build and free again in the 3D view, and nowhere in the 2D view', () => {
    open(world());
    expect(s().sceneView).toBe('free');
    const seen: SceneView[] = [];
    for (let i = 0; i < 5; i++) { runCommand('view.scene_next'); seen.push(s().sceneView); }
    expect(seen).toEqual(['photo', 'play', 'build', 'free', 'photo']);
    s().setViewMode('2d');
    runCommand('view.scene_next');
    expect(s().sceneView).toBe('free');
  });

  spec('UI-104', 'the next view has a key of its own', () => {
    expect(effectiveCombo(useKeybinds.getState().overrides, 'view.scene_next')).not.toBeNull();
  });

  spec('UI-115', 'the teleport key answers while it is down on the map, on whatever key it is bound to, as the walk keys do', () => {
    const keys = renderHook(() => useWasdPan({ current: null }));
    for (const key of [effectiveCombo(useKeybinds.getState().overrides, 'view.teleport')!, 'g']) {
      expect(useKeybinds.getState().rebind('view.teleport', key).ok).toBe(true);
      expect(teleportHeld()).toBe(false);
      fireEvent.keyDown(window, { key });
      expect(teleportHeld(), key).toBe(true);
      fireEvent.keyUp(window, { key });
      expect(teleportHeld(), key).toBe(false);
    }
    keys.unmount();
  });

  spec('UI-111', 'a walk key tapped twice and held runs by the pan keys\' factor, and the slow key creeps by theirs', () => {
    // The page's clock stood in for, so the gap between two taps is the test's and not the machine's.
    let now = 1000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const keys = renderHook(() => useWasdPan({ current: null }));
    try {
      const bound = (id: string): string => effectiveCombo(useKeybinds.getState().overrides, id)!;
      const forward = bound('camera.pan_up'), right = bound('camera.pan_right');
      const tap = (key: string, held: boolean): void => { fireEvent.keyDown(window, { key }); if (!held) { fireEvent.keyUp(window, { key }); } };
      // One press walks; a second soon after, held, runs; let go, the walk rests.
      tap(forward, true);
      expect(walkIntent()).toEqual({ x: 0, y: 1 });
      fireEvent.keyUp(window, { key: forward });
      now += 100;
      tap(forward, true);
      expect(walkIntent()).toEqual({ x: 0, y: RUN_FACTOR });
      // A diagonal runs at the same pace, not faster.
      fireEvent.keyDown(window, { key: right });
      const diagonal = walkIntent();
      expect(Math.hypot(diagonal.x, diagonal.y)).toBeCloseTo(RUN_FACTOR, 9);
      fireEvent.keyUp(window, { key: right });
      fireEvent.keyUp(window, { key: forward });
      expect(walkIntent()).toEqual({ x: 0, y: 0 });
      // Two presses far apart are two walks.
      now += 5000;
      tap(forward, false);
      now += 5000;
      tap(forward, true);
      expect(walkIntent()).toEqual({ x: 0, y: 1 });
      // The slow key creeps the walk as it creeps the pan, and takes a run back.
      installKeyTracking();
      const slow = heldToken(bound('tool.constrain'));
      const slowDown = slow === 'shift';
      fireEvent.keyDown(window, { key: slow, shiftKey: slowDown });
      fireEvent.keyDown(window, { key: right, shiftKey: slowDown });
      const creep = walkIntent();
      expect(Math.hypot(creep.x, creep.y)).toBeCloseTo(CREEP_FACTOR, 9);
      for (const key of [right, forward, slow]) fireEvent.keyUp(window, { key });
    } finally {
      keys.unmount();
      clock.mockRestore();
    }
  });

  spec('UI-115', 'Ctrl with a movement key does not walk, and stops a key already walking', () => {
    const keys = renderHook(() => useWasdPan({ current: null }));
    fireEvent.keyDown(window, { key: 'z', code: 'KeyW', ctrlKey: true });
    expect(walkIntent()).toEqual({ x: 0, y: 0 });
    fireEvent.keyUp(window, { key: 'z', code: 'KeyW', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'z', code: 'KeyW' });
    expect(walkIntent()).toEqual({ x: 0, y: 1 });
    fireEvent.keyDown(window, { key: 'Control', code: 'ControlLeft', ctrlKey: true });
    expect(walkIntent()).toEqual({ x: 0, y: 0 });
    fireEvent.keyUp(window, { key: 'z', code: 'KeyW', ctrlKey: true });
    fireEvent.keyUp(window, { key: 'Control', code: 'ControlLeft' });
    keys.unmount();
  });

  spec('UI-115', 'an AZERTY Z walks on its own and runs the assigned undo chord with Ctrl or Cmd', () => {
    const store = useKeybinds.getState();
    expect(store.rebind('history.undo', 'ctrl+w').ok).toBe(true);
    const undo = vi.fn();
    const shortcuts = new ShortcutManager();
    shortcuts.register(effectiveCombo(useKeybinds.getState().overrides, 'history.undo')!, undo);
    const onKey = (e: KeyboardEvent) => shortcuts.handleKeyDown(e);
    window.addEventListener('keydown', onKey);
    const keys = renderHook(() => useWasdPan({ current: null }));
    const z = { key: 'z', code: 'KeyW' };
    try {
      for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
        fireEvent.keyDown(window, { ...z, ...modifier });
        expect(walkIntent()).toEqual({ x: 0, y: 0 });
        fireEvent.keyUp(window, { ...z, ...modifier });
      }
      expect(undo).toHaveBeenCalledTimes(2);
      fireEvent.keyDown(window, z);
      expect(walkIntent()).toEqual({ x: 0, y: 1 });
      expect(undo).toHaveBeenCalledTimes(2);
      fireEvent.keyUp(window, z);
    } finally {
      keys.unmount();
      window.removeEventListener('keydown', onKey);
    }
  });

  spec('UI-115', 'a bare pan and a chord on the same physical key can move in different directions', () => {
    expect(useKeybinds.getState().rebind('camera.pan_left', 'ctrl+w').ok).toBe(true);
    const keys = renderHook(() => useWasdPan({ current: null }));
    const w = { key: 'w', code: 'KeyW' };
    fireEvent.keyDown(window, w);
    expect(walkIntent()).toEqual({ x: 0, y: 1 });
    fireEvent.keyUp(window, w);
    fireEvent.blur(window);
    fireEvent.keyDown(window, { ...w, ctrlKey: true });
    expect(walkIntent()).toEqual({ x: -1, y: 0 });
    fireEvent.keyUp(window, { key: 'Control', code: 'ControlLeft' });
    expect(walkIntent()).toEqual({ x: 0, y: 0 });
    keys.unmount();
  });

  spec('UI-115', 'neither the teleport key nor a walk key answers from a field being typed into or under an open window', () => {
    const keys = renderHook(() => useWasdPan({ current: null }));
    const teleport = effectiveCombo(useKeybinds.getState().overrides, 'view.teleport')!;
    const forward = effectiveCombo(useKeybinds.getState().overrides, 'camera.pan_up')!;
    const asked = (): unknown => ({ teleport: teleportHeld(), walk: walkIntent() });
    const nothing = { teleport: false, walk: { x: 0, y: 0 } };
    const field = document.body.appendChild(document.createElement('input'));
    for (const key of [teleport, forward]) {
      fireEvent.keyDown(field, { key });
      expect(asked(), `${key} in a field`).toEqual(nothing);
      fireEvent.keyUp(field, { key });
    }
    field.remove();
    const close = acquireOverlayLock();
    for (const key of [teleport, forward]) {
      fireEvent.keyDown(window, { key });
      expect(asked(), `${key} under a window`).toEqual(nothing);
      fireEvent.keyUp(window, { key });
    }
    close();
    fireEvent.keyDown(window, { key: teleport });
    expect(teleportHeld()).toBe(true);
    fireEvent.keyUp(window, { key: teleport });
    keys.unmount();
  });

  spec('UI-104', 'a map that has just been opened shows the free view', () => {
    const w = world();
    open(w);
    runCommand('view.scene_next', { view: 'play' });
    expect(s().sceneView).toBe('play');
    s().loadMap(world().state, createDefaultRegistry());
    expect(s().sceneView).toBe('free');
  });
});

describe('leaving a view', () => {
  spec('UI-105', 'Fit view never changes the view, and the view button steps on to the free view', () => {
    open(world());
    for (const view of ['photo', 'play', 'build'] as const) {
      runCommand('view.scene_next', { view });
      runCommand('camera.fit');
      expect(s().sceneView).toBe(view);
    }
    runCommand('view.scene_next');
    expect(s().sceneView).toBe('free');
  });

  spec('UI-105', 'switching to the 2D view ends the view', () => {
    open(world());
    runCommand('view.scene_next', { view: 'play' });
    runCommand('view.toggle');
    expect(s().viewMode).toBe('2d');
    expect(s().sceneView).toBe('free');
  });

  spec('UI-105', 'a planet opened for editing arrives in the free view and takes no other', () => {
    newMap(editorPort, 'hexia');
    s().setTourRunning(false);
    s().setViewMode('3d');
    runCommand('view.scene_next', { view: 'play' });
    expect(s().sceneView).toBe('play');
    expect(startPlanetEditing(null, false)).toBe(true);
    try {
      expect(s().sceneView).toBe('free');
      s().setViewMode('3d');
      s().setSceneView('play');
      expect(s().sceneView).toBe('free');
    } finally {
      stopPlanetEditing({ discard: true });
    }
  });

  spec('UI-105', 'the planet editor and a hand repair offer no other view, and Fit view still answers there', () => {
    for (const pose of ['planet', 'repair'] as const) {
      expect(sessionOffers(pose, 'view.scene_next'), pose).toBe(false);
      expect(sessionOffers(pose, 'view.teleport'), pose).toBe(false);
      expect(sessionOffers(pose, 'camera.fit'), pose).toBe(true);
    }
  });
});

describe('a press on the map', () => {
  /** What a press on the object `id` means in the view that is on, as the pointer machine resolves it. */
  function pressPlan(id: string, pointerType = 'mouse'): PressPlan {
    const store = s();
    const hit = store.gridState!.objects.get(id)!;
    const probe = { store, macro: hit.position, target: { hit, terrain: hit.position, pick: null }, tool: undefined, ctx: null, toolCoord: hit.position };
    return resolvePress(pressFactsAt(0, pointerType, probe as never));
  }
  const kinds = (plan: PressPlan): string[] => [...plan.down, ...plan.onTap, ...(plan.onHold ?? [])].map((i) => i.kind);
  /** What a press in a walking view may do besides looking: aim a teleport from a held finger. */
  const acts = (plan: PressPlan): string[] => kinds(plan).filter((kind) => kind !== 'aim-teleport');

  spec('UI-106', 'selects and moves nothing in the photo and the play view, with a mouse or a finger', () => {
    const w = world();
    const at = w.openGround(8, 8);
    const tree = w.place('tree-apple', at.x + 3, at.y + 3);
    expect(tree.ok).toBe(true);
    open(w);
    for (const view of ['photo', 'play'] as const) {
      runCommand('view.scene_next', { view });
      for (const pointer of ['mouse', 'touch']) {
        const plan = pressPlan(tree.id!, pointer);
        expect(acts(plan), `${view} ${pointer}`).toEqual([]);
        expect(plan.onDrag.map((i) => i.kind), `${view} ${pointer}`).toEqual(['pan-camera']);
      }
    }
  });

  spec('UI-106', 'selects in the build view as in the free view', () => {
    const w = world();
    const at = w.openGround(8, 8);
    const tree = w.place('tree-apple', at.x + 3, at.y + 3);
    open(w);
    const free = kinds(pressPlan(tree.id!));
    expect(free.length).toBeGreaterThan(0);
    runCommand('view.scene_next', { view: 'build' });
    expect(kinds(pressPlan(tree.id!))).toEqual(free);
  });
});

describe('the taken pointer', () => {
  /** The browser's pointer lock, stood in for: one element holds the pointer until it is given back. */
  function pointerLock(): () => void {
    let holder: Element | null = null;
    const tell = (): void => { document.dispatchEvent(new Event('pointerlockchange')); };
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => holder });
    Element.prototype.requestPointerLock = function request(this: Element) { holder = this; tell(); return Promise.resolve(); };
    document.exitPointerLock = () => { holder = null; tell(); };
    return () => {
      Reflect.deleteProperty(document, 'pointerLockElement');
      Reflect.deleteProperty(Element.prototype, 'requestPointerLock');
      Reflect.deleteProperty(document, 'exitPointerLock');
    };
  }

  spec('UI-116', 'a window that opens gives the pointer back, and the pointer is never taken under one', () => {
    const restore = pointerLock();
    const host = document.body.appendChild(document.createElement('div'));
    const looks: number[][] = [];
    let aims = 0;
    const walker = new WalkPointer(host, () => ({ look: (dx, dy) => { looks.push([dx, dy]); }, point: () => {}, aimAt: () => {}, aimEnd: () => { aims++; } }));
    try {
      walker.take();
      expect(walker.taken).toBe(true);
      document.dispatchEvent(new MouseEvent('mousemove', { movementX: 4, movementY: -2 }));
      expect(looks).toHaveLength(1);
      const close = acquireOverlayLock();
      expect(walker.taken).toBe(false);
      expect(aims).toBeGreaterThan(0);
      walker.take();
      expect(walker.taken).toBe(false);
      document.dispatchEvent(new MouseEvent('mousemove', { movementX: 4, movementY: -2 }));
      expect(looks).toHaveLength(1);
      close();
      walker.take();
      expect(walker.taken).toBe(true);
      walker.letGo();
      expect(walker.taken).toBe(false);
    } finally {
      walker.stop();
      host.remove();
      restore();
    }
  });
});

describe('the editing keys', () => {
  /** A world with one tree, opened with the tree selected. */
  function selected(): { w: SpecWorld; id: string } {
    const w = world();
    const at = w.openGround(8, 8);
    const tree = w.place('tree-apple', at.x + 3, at.y + 3);
    expect(tree.ok).toBe(true);
    open(w);
    s().setSelection([{ kind: 'object', id: tree.id! }]);
    return { w, id: tree.id! };
  }
  /** The key combo each command answers to, pressed as the shortcut engine presses it. */
  const press = (id: string): void => {
    const combo = effectiveCombo(useKeybinds.getState().overrides, id);
    const binding = keyBindings(useKeybinds.getState().overrides, TOOLBAR_CONTEXTS[0], { toggleMenu: () => {} }).find((b) => b.combo === combo);
    expect(binding, id).toBeDefined();
    binding!.run();
  };

  spec('UI-106', 'delete, turn, flip, cut, paste, undo and redo change nothing in the photo and the play view', () => {
    for (const view of ['photo', 'play'] as const) {
      const { w, id } = selected();
      runCommand('view.scene_next', { view });
      const before = w.fingerprint();
      for (const command of ['selection.rotate_cw', 'selection.flip', 'selection.cut', 'selection.delete', 'selection.paste', 'history.undo', 'history.redo']) {
        press(command);
        expect(w.fingerprint(), `${view} ${command}`).toBe(before);
        expect(w.object(id), `${view} ${command}`).toBeDefined();
        expect(s().selection, `${view} ${command}`).toEqual([{ kind: 'object', id }]);
      }
    }
  });

  spec('UI-106', 'the delete key deletes the selection in the build view as in the free view', () => {
    for (const view of ['free', 'build'] as const) {
      const { w, id } = selected();
      runCommand('view.scene_next', { view });
      press('selection.delete');
      expect(w.object(id), view).toBeUndefined();
    }
  });
});

describe('the modes in a walking view', () => {
  /** The key each command answers to, pressed as the shortcut engine presses it. */
  const press = (id: string): void => {
    const combo = effectiveCombo(useKeybinds.getState().overrides, id);
    const binding = keyBindings(useKeybinds.getState().overrides, TOOLBAR_CONTEXTS[0], { toggleMenu: () => {} }).find((b) => b.combo === combo);
    expect(binding, id).toBeDefined();
    binding!.run();
  };
  /** A shortcut style that gives every surface and tool a key of its own. */
  const keyed = (): void => useKeybinds.getState().applyBinds(PRESETS.find((style) => style.id === 'pro')!.binds);
  const MODE_KEYS = ['surface.mountain', 'surface.river', 'surface.road', 'app.generate', 'tool.brush', 'tool.erase', 'tool.move', 'brush.bigger'];
  /** What stands open of the modes and the assistant, as one comparable value. */
  const standing = (): unknown => ({ editMode: s().editMode, assistant: s().assistantOpen });

  spec('UI-120', 'no key and no caller opens a mode, a tool or the assistant in the photo and the play view, and what stood open stands when the view is left', async () => {
    open(world());
    keyed();
    await runCommand('mode.set', { mode: 'road' });
    expect(s().editMode.mode).toBe('road');
    const before = standing();
    for (const view of ['photo', 'play'] as const) {
      await runCommand('view.scene_next', { view });
      for (const id of MODE_KEYS) { press(id); expect(standing(), `${view} ${id}`).toEqual(before); }
      for (const [id, args] of [['mode.set', { mode: 'none' }], ['mode.set', { mode: 'object' }], ['app.assistant', { on: true }]] as const) {
        expect((await runCommand(id, args)).ok, `${view} ${id}`).toBe(false);
        expect(standing(), `${view} ${id}`).toEqual(before);
      }
    }
    await runCommand('view.scene_next', { view: 'free' });
    expect(standing()).toEqual(before);
  });

  spec('UI-120', 'the views\' own keys, the 2D view and the keys that open a window answer in a walking view, and the mode keys answer in the build view', async () => {
    open(world());
    keyed();
    await runCommand('view.scene_next', { view: 'photo' });
    press('view.scene_next');
    expect(s().sceneView).toBe('play');
    press('app.export_json');
    expect(s().modals.share).toBe(true);
    s().setModal('share', false);
    press('view.toggle');
    expect(s().viewMode).toBe('2d');
    s().setViewMode('3d');
    await runCommand('view.scene_next', { view: 'build' });
    const rest = standing();
    press('surface.road');
    expect(standing()).not.toEqual(rest);
  });
});

describe('the lens and the zoom', () => {
  spec('UI-107', 'the lens steps between half, one and two times and stops at its ends', () => {
    expect([lensStep(1, 1), lensStep(2, 1), lensStep(1, -1), lensStep(0.5, -1), lensStep(1.4, 1), lensStep(1.4, -1)]).toEqual([2, 2, 0.5, 0.5, 2, 1]);
    open(world());
    s().setSceneLens(9);
    expect(s().sceneLens).toBe(2);
    s().setSceneLens(0.1);
    expect(s().sceneLens).toBe(0.5);
  });

  spec('UI-108', 'a zoom step in the play view says the view has no zoom', () => {
    open(world());
    runCommand('view.scene_next', { view: 'play' });
    runCommand('camera.zoom_in');
    runCommand('camera.zoom_out');
    expect(toasts).toHaveLength(2);
  });
});

describe('the guidance a walking view speaks', () => {
  /** The browser's pointer lock stood in for by one holder, which nothing holds as a test begins. */
  let holder: Element | null = null;
  const takePointer = (on: boolean): void => act(() => { holder = on ? document.body : null; document.dispatchEvent(new Event('pointerlockchange')); });
  beforeEach(() => { holder = null; Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => holder }); });
  afterEach(() => { Reflect.deleteProperty(document, 'pointerLockElement'); });
  const keymap = () => useKeybinds.getState();
  const combo = (id: string): string => prettyCombo(effectiveCombo(keymap().overrides, id));

  spec('UI-118', 'the line of a view names the walk and teleport keys as they are bound, at once after a rebind or a change of style', () => {
    open(world());
    runCommand('view.scene_next', { view: 'photo' });
    const { result } = renderHook(() => useSceneHint(), { wrapper: I18nProvider });
    const keys = () => result.current.hint!.keys;
    expect(result.current.hint!.text).toBe(translations.en['scene.hint_mouse']);
    expect(keys()['{walk}']).toEqual(['camera.pan_up', 'camera.pan_left', 'camera.pan_down', 'camera.pan_right'].map((id) => [combo(id)]));
    expect(keys()['{teleport}']).toEqual([[combo('view.teleport')]]);
    act(() => { expect(keymap().rebind('camera.pan_up', 'i').ok).toBe(true); expect(keymap().rebind('view.teleport', 'shift+g').ok).toBe(true); });
    expect(keys()['{walk}']![0]).toEqual(['I']);
    expect(keys()['{teleport}']).toEqual([['Shift', 'G']]);
    for (const style of PRESETS) {
      act(() => keymap().applyBinds(style.binds));
      expect(keys()['{walk}'], style.id).toEqual(['camera.pan_up', 'camera.pan_left', 'camera.pan_down', 'camera.pan_right'].map((id) => [combo(id)]));
      expect(keys()['{teleport}'], style.id).toEqual([[combo('view.teleport')]]);
    }
  });

  spec('UI-118', 'a walk key taken away is named by the arrow that still walks, and the line is still spoken', () => {
    open(world());
    runCommand('view.scene_next', { view: 'play' });
    const { result } = renderHook(() => useSceneHint(), { wrapper: I18nProvider });
    act(() => keymap().clear('camera.pan_left'));
    expect(result.current.hint!.keys['{walk}']![1]).toEqual([prettyCombo('arrowleft')]);
  });

  spec('UI-118', 'with the pointer taken the line names the key that gives it back, the next view and the teleport as they are bound', () => {
    open(world());
    runCommand('view.scene_next', { view: 'play' });
    const { result } = renderHook(() => useSceneHint(), { wrapper: I18nProvider });
    takePointer(true);
    expect(result.current.hint!.text).toBe(translations.en['scene.hint_taken']);
    const release = prettyCombo('escape');
    expect(result.current.hint!.keys).toEqual({ [release]: [[release]], '{next}': [[combo('view.scene_next')]], '{teleport}': [[combo('view.teleport')]] });
    // Every locale's lines mark each key as a run of its own, which is what is drawn as keys.
    const marked = (line: string): string[] => line.split('**').filter((_, i) => i % 2 === 1).sort();
    for (const locale of LOCALES) {
      for (const key of ['scene.hint_taken', 'scene.hint_taken_photo']) expect(marked(translations[locale][key]!), `${locale} ${key}`).toEqual([release, '{next}', '{teleport}'].sort());
      expect(marked(translations[locale]['scene.hint_mouse']!), locale).toEqual(['{teleport}', '{walk}']);
    }
    act(() => { expect(keymap().rebind('view.scene_next', 'n').ok).toBe(true); });
    expect(result.current.hint!.keys['{next}']).toEqual([['N']]);
    takePointer(false);
  });
});

describe('Fit view in a view', () => {
  /** Whether two poses are one, to the camera's own precision. */
  const same = (a: { at: number[]; looks: number[]; fov: number }, b: typeof a): boolean =>
    [...a.at, ...a.looks, a.fov].every((v, i) => Math.abs(v - [...b.at, ...b.looks, b.fov][i]!) < 1e-3);

  spec('UI-109', 'in the build view Fit view returns to the distance, tilt and bearing the view opens with, over the same place', () => {
    const views = stagedViews(world());
    views.go('build');
    const opened = views.pose();
    const verbs = views.camera.cameraVerbs();
    verbs.orbit!(240, -90);
    verbs.zoomBy(2.4, 0, 0);
    views.land();
    expect(same(views.pose(), opened)).toBe(false);
    verbs.fitToMap();
    views.land();
    expect(same(views.pose(), opened)).toBe(true);
    // With reduced motion on, the next frame is already there.
    verbs.orbit!(240, -90);
    verbs.zoomBy(2.4, 0, 0);
    views.land();
    setReducedMotion(true);
    verbs.fitToMap();
    views.frame();
    expect(same(views.pose(), opened)).toBe(true);
  });

  spec('UI-107', 'in the photo view Fit view levels the look and sets the lens to one time, keeping the place and the bearing', () => {
    const views = stagedViews(world());
    views.go('photo');
    const opened = views.pose();
    const verbs = views.camera.cameraVerbs();
    verbs.pan(0, -140);
    verbs.zoomBy(1.7, 0, 0);
    views.land();
    expect(views.lensAsked()).toBeCloseTo(1.7, 5);
    expect(Math.abs(views.pose().looks[1]!)).toBeGreaterThan(0.05);
    verbs.fitToMap();
    views.land();
    expect(views.lensAsked()).toBe(1);
    expect(same(views.pose(), opened)).toBe(true);
    // A turn is kept: the view still looks level, the way it was turned.
    verbs.pan(200, -60);
    views.land();
    const turned = views.pose();
    verbs.fitToMap();
    views.land();
    const levelled = views.pose();
    expect(levelled.at).toEqual(turned.at);
    expect(levelled.looks[1]).toBeCloseTo(0, 5);
    expect(Math.atan2(levelled.looks[0]!, levelled.looks[2]!)).toBeCloseTo(Math.atan2(turned.looks[0]!, turned.looks[2]!), 4);
  });

  spec('UI-108', 'in the play view Fit view brings the camera back to rest behind the way the character faces', () => {
    const views = stagedViews(world());
    views.go('play');
    const opened = views.pose();
    const verbs = views.camera.cameraVerbs();
    verbs.orbit!(300, 120);
    views.land();
    expect(same(views.pose(), opened)).toBe(false);
    verbs.fitToMap();
    views.land();
    expect(same(views.pose(), opened)).toBe(true);
  });
});

describe('the standing mark', () => {
  spec('UI-108', 'stands in the play view alone: no other view shows it, on the way there or after arriving', () => {
    const views = stagedViews(world());
    expect(views.markShown()).toBe(false);
    for (const view of ['photo', 'play', 'build', 'free', 'build', 'play', 'photo', 'free'] as const) {
      views.set(view);
      expect(views.markShown(), `on the way to the ${view} view`).toBe(view === 'play');
      views.land();
      expect(views.markShown(), `in the ${view} view`).toBe(view === 'play');
    }
  });
});

describe('where a change of view lands', () => {
  /** Open ground with a cliff two layers high along its east side, eight cells from its west edge. */
  function cliffed(): { w: SpecWorld; at: MacroCoord } {
    const w = world();
    const at = w.openGround(30, 20, 3);
    plateau(w, shift(at, 12, 0), 8, 20, 2);
    return { w, at };
  }
  /** The bearing of a camera standing east of the place it looks at, and one looking east. */
  const cameraEast = Math.PI / 2, lookingEast = -Math.PI / 2;

  spec('UI-110', 'on open ground a walking view opens at the place and heading asked', () => {
    const { w, at } = cliffed();
    const walk = walkingWorld(w);
    const here = standing(walk, w, shift(at, 3, 10));
    for (const view of ['photo', 'play'] as const) {
      expect(settleEntry(walk, [], view, here, 0.3)).toEqual({ at: here, yaw: 0.3 });
      expect(landEntry(walk, [], view, here, 0.3)).toEqual({ at: here, yaw: 0.3 });
    }
  });

  spec('UI-110', 'a view asked for under a cliff lands in the open beside it, not at the nearest place to stand', () => {
    const { w, at } = cliffed();
    const walk = walkingWorld(w);
    const under = standing(walk, w, shift(at, 11, 10));
    expect(clearingAt(walk, under)).toBeLessThan(SCENE_VIEWS.landing.clearing);
    for (const view of ['photo', 'play'] as const) {
      const start = landEntry(walk, [], view, under, 0.3);
      expect(clearingAt(walk, start.at), view).toBe(SCENE_VIEWS.landing.clearing);
      expect(walk.standFresh(start.at.x, start.at.z), view).not.toBeNull();
      expect(Math.hypot(start.at.x - under.x, start.at.z - under.z), view).toBeLessThanOrEqual(SCENE_VIEWS.landing.seek * Math.SQRT2);
      // Asked again from where it landed, nothing changes.
      expect(landEntry(walk, [], view, start.at, start.yaw), view).toEqual(start);
    }
  });

  spec('UI-110', 'a view asked for among trees lands in the clearing beside them', () => {
    const w = world();
    const at = w.openGround(30, 20, 3);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) expect(w.place('tree-apple', at.x + 4 + i * 2, at.y + 4 + j * 2).ok).toBe(true);
    const walk = walkingWorld(w, (_obj, fp) => treeShape(fp));
    const grove = pointOf(w, shift(at, 8, 8), 0, 0);
    const start = landEntry(walk, [], 'photo', grove, 0);
    expect(clearingAt(walk, start.at)).toBe(SCENE_VIEWS.landing.clearing);
    expect(Math.hypot(start.at.x - grove.x, start.at.z - grove.z)).toBeGreaterThan(1);
  });

  spec('UI-110', 'with the camera as the map was framed a walking view lands on the plaza, and after a drag where the picture looks', () => {
    const w = world();
    const plaza = anchorMiddle(w.state)!;
    expect(plaza).not.toBeNull();
    const views = stagedViews(w);
    const fromPlaza = (): number => { const lens = views.lens(); return Math.hypot(lens.x - plaza.x, lens.z - plaza.z); };
    views.go('photo');
    expect(fromPlaza()).toBeLessThan(0.01);
    // Back in the free view the camera looks at the place stood on; a drag carries it off.
    views.go('free');
    const verbs = views.camera.cameraVerbs();
    // With reduced motion a drag moves the camera at once, with no glide to wait out.
    setReducedMotion(true);
    verbs.pan(160, 0);
    const looked = { ...views.camera.pose().target };
    expect(Math.hypot(looked.x - plaza.x, looked.z - plaza.z)).toBeGreaterThan(SCENE_VIEWS.landing.seek * Math.SQRT2 + 3);
    views.go('photo');
    const lens = views.lens();
    expect(Math.hypot(lens.x - looked.x, lens.z - looked.z)).toBeLessThanOrEqual(SCENE_VIEWS.landing.seek * Math.SQRT2 + 3);
    expect(fromPlaza()).toBeGreaterThan(3);
    // Fit view frames the map again, and the next walking view is back on the plaza.
    views.go('free');
    verbs.fitToMap();
    views.go('play');
    views.go('photo');
    expect(fromPlaza()).toBeLessThan(0.01);
  });

  spec('UI-110', 'the play view turns until its camera has room behind the character', () => {
    const { w, at } = cliffed();
    const walk = walkingWorld(w);
    const here = standing(walk, w, shift(at, 11, 10));
    const start = settleEntry(walk, [], 'play', here, cameraEast);
    expect(start.at).toEqual(here);
    expect(start.yaw).not.toBe(cameraEast);
    // Where it settled it has its room: asked again from there, nothing changes.
    expect(settleEntry(walk, [], 'play', start.at, start.yaw)).toEqual(start);
  });

  spec('UI-110', 'the photo view turns until it sees two cells clear ahead', () => {
    const { w, at } = cliffed();
    const walk = walkingWorld(w);
    const here = standing(walk, w, shift(at, 11, 10));
    const start = settleEntry(walk, [], 'photo', here, lookingEast);
    expect(start.at).toEqual(here);
    expect(start.yaw).not.toBe(lookingEast);
    expect(settleEntry(walk, [], 'photo', start.at, start.yaw)).toEqual(start);
  });

  spec('UI-110', 'a landing that chooses its own heading looks the way that is clear the farthest', () => {
    const { w, at } = cliffed();
    const walk = walkingWorld(w);
    // Five cells west of the cliff, looking east at it: clear for an entry, and not the open way.
    const here = standing(walk, w, shift(at, 6, 10));
    for (const view of ['photo', 'play'] as const) {
      expect(settleEntry(walk, [], view, here, lookingEast).at, view).toEqual(here);
      const turned = openBearing(walk, [], view, here, lookingEast);
      expect(Math.cos(turned - lookingEast), view).toBeLessThan(0.9);
      // Asked again from the bearing it chose, nothing changes; and open ground keeps the bearing asked.
      expect(openBearing(walk, [], view, here, turned), view).toBe(turned);
    }
    const open = standing(walk, w, shift(at, 3, 4));
    expect(openBearing(walk, [], 'photo', open, Math.PI / 2 + 0.2)).toBe(Math.PI / 2 + 0.2);
  });

  spec('UI-110', 'a view asked for over water stands on open ground beside it', () => {
    const w = world();
    const at = w.openGround(30, 20, 3);
    expect(w.stroke(rect(shift(at, 4, 4), 6, 6), TerrainType.Water, 0).ok).toBe(true);
    const walk = walkingWorld(w);
    const pond = pointOf(w, shift(at, 6, 6));
    const stood = landEntry(walk, [], 'photo', pond, 0).at;
    expect(walk.groundAt(stood.x, stood.z)?.wet).toBe(false);
    expect(walk.standAt(stood.x, stood.z, stood.y)).not.toBeNull();
    expect(Math.hypot(stood.x - pond.x, stood.z - pond.z)).toBeLessThanOrEqual(SCENE_VIEWS.landing.seek * Math.SQRT2);
  });
});
