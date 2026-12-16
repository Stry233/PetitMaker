// @vitest-environment jsdom
/**
 * Selecting objects as a person does: clicks, Ctrl and bands through the map's own pointer machine
 * over a mounted canvas, and the keys through the commands they run. The map is a spec world the
 * editor store holds; a cell is ten screen pixels.
 */
import { describe, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act, fireEvent, screen as page } from '@testing-library/react';
import { useRef } from 'react';
import { spec } from '../../_support/spec';
import { world, type SpecWorld } from '../_world';
import { heldCell, placeItem, plateau } from './_editing';
import { usePointerInteraction } from '../../../view/interaction/use-pointer-interaction';
import { registerToolManager, setActiveView } from '../../../view/active-view';
import { __resetCursorController } from '../../../view/interaction/cursor-controller';
import type { ActiveView, ToolOverlay } from '../../../tools/pointer/runtime';
import { ToolManager } from '../../../tools/pointer/manager';
import { GESTURE_TIMING } from '../../../platform/input/gesture-timing';
import { holdPresses, onHoldPressChange } from '../../../view/interaction/pointer/gesture-channel';
import { editorToolWiring } from '../../../editor/session/tool-wiring';
import { COMMAND_BY_ID, type CommandContext } from '../../../editor/commands/commands';
import { useEditorStore } from '../../../state/store';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { holdEditInFlight } from '../../../state/session/edits-in-flight';
import { activeToolOf, armedItemOf, armedPicksOf } from '../../../state/editing/edit-mode';
import { toggleArmedItem, toggleItemPick } from '../../../editor/editing/object-shelf';
import { toggleAgentRegion } from '../../../editor/editing/region-brush';
import { __setBlueprintLibrary, armBlueprint, saveBlueprint } from '../../../editor/editing/blueprint';
import { createBlueprintLibrary, memoryBlueprintBackend } from '../../../io/storage/blueprint-library';
import { selectedObjectIds } from '../../../state/selection/selection';
import type { SelectionMarks } from '../../../state/selection/selection-marks';
import { ToolType } from '../../../state/editing/vocabulary';
import { armedEditMode, resetStore, setStoreState } from '../../_support/store';
import { headlessViewVerbs } from '../../_support/tool-manager';
import type { MacroCoord, PlacedObject } from '../../../core/model/types';
import { ProvSource } from '../../../core/provenance/types';
import { watchVisitorEngaged } from '../../../editor/opening/restore';
import { measureJsonSections } from '../../../editor/export/json-export';
import { readTourWatch } from '../../../ui/session/readings/tour-watch';
import { executeToolCall, type AgentToolDeps } from '../../../agent/tools';
import { installSelectionViewSync } from '../../../view/shared/overlay/selection-view-sync';
import { SelectionCard } from '../../../ui/chrome/on-map/selection/SelectionCard';
import { DragSize } from '../../../ui/chrome/on-map/pointer/DragSize';
import { I18nProvider, localizedName, translateFor } from '../../../i18n/context';

const TREE = 'tree-apple';
const STALL = 'other-medium-trading-rack';
const DAISY = 'flower-daisy';
const ROSE = 'flower-rose';
const noop = (): void => {};
const overlay = new Proxy({} as ToolOverlay, { get: () => noop });
const view = {
  projection: {
    screenToPoint: (sx: number, sy: number) => ({ x: sx / 10, y: sy / 10 }),
    cellToScreen: (x: number, y: number) => ({ x: x * 10, y: y * 10, scale: 10 }),
  },
  overlay, camera: { pan: noop, zoomStep: noop, zoomBy: noop }, ...headlessViewVerbs(),
} as unknown as ActiveView;

function Canvas() {
  const ref = useRef<HTMLDivElement>(null);
  usePointerInteraction(ref);
  return <div ref={ref} data-testid="canvas" />;
}

let canvas: HTMLElement;
let unsync: (() => void) | null = null;
const mouse = (type: string, init: MouseEventInit) => new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
const screen = (c: MacroCoord) => ({ clientX: c.x * 10 + 5, clientY: c.y * 10 + 5 });
function press(from: MacroCoord, to: MacroCoord = from): void {
  canvas.dispatchEvent(mouse('pointerdown', { button: 0, buttons: 1, ...screen(from) }));
  if (from.x !== to.x || from.y !== to.y) window.dispatchEvent(mouse('pointermove', { buttons: 1, ...screen(to) }));
  window.dispatchEvent(mouse('pointerup', { button: 0, buttons: 0, ...screen(to) }));
}
function holdCtrl(held: boolean): void {
  window.dispatchEvent(new KeyboardEvent(held ? 'keydown' : 'keyup', { ctrlKey: held, key: 'Control' }));
}
const key = (id: string) => COMMAND_BY_ID.get(id)!.run({ toggleMenu: noop } as unknown as CommandContext);
const selected = () => selectedObjectIds(useEditorStore.getState().selection);
const tool = () => activeToolOf(useEditorStore.getState());

/** Open `w` in the editor with the Hand tool up, the live tool manager over it. */
function open(w: SpecWorld): void {
  setStoreState({ gridState: w.state, commandExecutor: w.sandbox.executor, selection: [], ...armedEditMode({ tool: ToolType.Hand }) });
  const manager = new ToolManager(view, w.sandbox.executor, w.state, editorToolWiring());
  registerToolManager(manager);
  unsync?.();
  unsync = useEditorStore.subscribe(() => manager.syncArming());
}

/** Two trees on open ground, opened in the editor. */
function twoTrees(): { w: SpecWorld; at: MacroCoord; a: PlacedObject; b: PlacedObject } {
  const w = world();
  const at = w.openGround(10, 6);
  const a = placeItem(w, TREE, { x: at.x + 1, y: at.y + 1 })!;
  const b = placeItem(w, TREE, { x: at.x + 5, y: at.y + 1 })!;
  open(w);
  return { w, at, a, b };
}

beforeEach(() => {
  resetStore();
  __resetCursorController();
  setActiveView(view);
  canvas = render(<Canvas />).getByTestId('canvas');
});

afterEach(() => {
  unsync?.();
  unsync = null;
  holdCtrl(false);
  cleanup();
  setActiveView(null);
  registerToolManager(null);
  __resetCursorController();
});

describe('selecting objects', () => {
  spec('EDIT-24', 'a click selects an object alone, and Ctrl+click adds or removes it', () => {
    const { a, b } = twoTrees();
    press(a.position);
    expect(selected()).toEqual([a.id]);
    press(b.position);
    expect(selected()).toEqual([b.id]);
    holdCtrl(true);
    press(a.position);
    expect(selected()).toEqual([b.id, a.id]);
    press(b.position);
    expect(selected()).toEqual([a.id]);
  });

  spec('EDIT-25', 'a click on open ground clears the marks of every selected object, leaving only the picked cell marked', () => {
    // A view's marks as the overlay contract defines them: each set replaces what stood.
    let marks: string[] = [];
    const recording = new Proxy({
      setSelectionMarks: (set: SelectionMarks) => {
        marks = set.marks.map((mark) => (mark.kind === 'object' ? `object ${mark.id}` : `cell ${mark.rect.x},${mark.rect.y}`));
      },
    } as unknown as ToolOverlay, { get: (t, k) => (t as unknown as Record<string | symbol, unknown>)[k] ?? noop });
    setActiveView({ ...view, overlay: recording } as ActiveView);
    const stop = installSelectionViewSync();
    try {
      const { at, a, b } = twoTrees();
      holdCtrl(true);
      press(a.position);
      press(b.position);
      holdCtrl(false);
      expect(marks).toEqual([`object ${a.id}`, `object ${b.id}`]);
      const ground = { x: at.x + 8, y: at.y + 4 };
      press(ground);
      expect(selected()).toEqual([]);
      expect(marks).toEqual([`cell ${ground.x},${ground.y}`]);
    } finally { stop(); }
  });

  spec('EDIT-47', 'with a mouse, resting on one of the selection card\'s glyph buttons shows its name in a bubble', () => {
    const { a } = twoTrees();
    render(<I18nProvider><SelectionCard /></I18nProvider>);
    act(() => press(a.position));
    const del = page.getAllByTestId('handle-delete').at(-1)!;
    const name = del.getAttribute('aria-label')!;
    expect(page.queryByText(name)).toBeNull();
    act(() => { fireEvent.pointerEnter(del); });
    expect(page.getByText(name)).toBeTruthy();
  });

  spec('EDIT-24', 'a Ctrl+drag selects every object whose footprint the band touches', () => {
    const { at, a, b } = twoTrees();
    holdCtrl(true);
    press({ x: at.x, y: at.y + 4 }, b.position);
    expect(selected().sort()).toEqual([a.id, b.id].sort());
  });

  spec('EDIT-24', 'Ctrl+A selects every object on the map, locked ones included, and Escape clears it', () => {
    const { w } = twoTrees();
    key('selection.all');
    const all = [...w.state.objects.values()];
    expect(all.some((o) => o.locked)).toBe(true);
    expect(selected().sort()).toEqual(all.map((o) => o.id).sort());
    key('selection.deselect');
    expect(selected()).toEqual([]);
  });

  spec('EDIT-24', 'a Ctrl selection with an item armed puts the item down, Ctrl+A as a Ctrl+click does', () => {
    const { w, a } = twoTrees();
    toggleArmedItem(STALL);
    holdCtrl(true);
    press(a.position);
    holdCtrl(false);
    expect(armedItemOf(useEditorStore.getState()), 'Ctrl+click').toBeNull();
    toggleArmedItem(STALL);
    key('selection.all');
    expect(armedItemOf(useEditorStore.getState()), 'Ctrl+A').toBeNull();
    expect(tool()).toBe(ToolType.Hand);
    expect(selected()).toHaveLength(w.state.objects.size);
  });

  spec('EDIT-24', 'Escape lets go of a press still down but leaves a build landing by itself, and the selection with it', () => {
    twoTrees();
    key('selection.all');
    let build = 0, hand = 0;
    const releaseBuild = holdEditInFlight(() => { build++; }, 'build');
    const releaseHand = holdEditInFlight(() => { hand++; releaseHand(); }, 'hand');
    key('selection.deselect');
    expect(hand).toBe(1);
    expect(selected().length).toBeGreaterThan(0);
    key('selection.deselect');
    expect(build).toBe(0);
    expect(selected()).toEqual([]);
    releaseBuild();
  });

  spec('EDIT-25', 'a selection never holds terrain', () => {
    const { w, at, a } = twoTrees();
    press(a.position);
    holdCtrl(true);
    press({ x: at.x + 8, y: at.y + 4 });
    expect(useEditorStore.getState().selection).toEqual([{ kind: 'object', id: a.id }]);
    key('selection.all');
    expect(useEditorStore.getState().selection.every((r) => r.kind === 'object')).toBe(true);
    expect(selected()).toHaveLength(w.state.objects.size);
  });

  spec('EDIT-25', 'arming an item or a tool clears the selection, and one made with an item armed stands under it', () => {
    const { w, a, b } = twoTrees();
    press(a.position);
    const s = useEditorStore.getState;
    toggleArmedItem(TREE);
    expect(tool()).toBe(ToolType.ObjectPlacer);
    expect(selected(), 'arming the card clears it').toEqual([]);
    press(b.position);
    expect(selected(), 'a press the tree cannot place on selects instead').toEqual([b.id]);
    expect(w.object(b.id)).toBeDefined();
    toggleArmedItem(STALL);
    expect(selected(), 'arming another card clears it').toEqual([]);
    press(b.position);
    s().setEditMode({ arm: { kind: 'none' } });
    expect(selected(), 'putting the card down keeps it').toEqual([b.id]);
    s().setEditMode({ mode: 'mountain', arm: { kind: 'brush' } });
    expect(tool()).toBe(ToolType.TerrainBrush);
    expect(selected(), 'the brush clears it').toEqual([]);
  });

  spec('EDIT-25', 'arming an item clears a selection of several, and adding a card to the armed ones clears one made with a card armed', () => {
    const { b } = twoTrees();
    key('selection.all');
    toggleArmedItem(DAISY);
    expect(selected()).toEqual([]);
    press(b.position);
    expect(selected()).toEqual([b.id]);
    toggleItemPick(ROSE);
    expect(armedPicksOf(useEditorStore.getState())).toEqual([DAISY, ROSE]);
    expect(selected()).toEqual([]);
  });

  spec('EDIT-25', 'coming back to Objects arms the card it held again and clears a selection made meanwhile', () => {
    const { a } = twoTrees();
    toggleArmedItem(STALL);
    useEditorStore.getState().setEditMode({ mode: null });
    press(a.position);
    expect(selected()).toEqual([a.id]);
    useEditorStore.getState().setEditMode({ mode: 'object' });
    expect(armedItemOf(useEditorStore.getState())).toBe(STALL);
    expect(selected()).toEqual([]);
  });

  spec('EDIT-25', 'starting Generate\'s or the assistant\'s region clears the selection, and ending it brings none back', () => {
    const { a } = twoTrees();
    const s = useEditorStore.getState;
    press(a.position);
    s().setSelectingRegion(true, 'generator');
    expect(selected(), 'Generate\'s region').toEqual([]);
    s().setSelectingRegion(false);
    expect(selected()).toEqual([]);
    press(a.position);
    toggleAgentRegion();
    expect(selected(), 'the assistant\'s region').toEqual([]);
    toggleAgentRegion();
    expect(selected()).toEqual([]);
  });

  spec('EDIT-25', 'a menu on the selection closes when the selection ends, and a menu on another object stays', () => {
    const { w, a, b } = twoTrees();
    const s = useEditorStore.getState;
    press(a.position);
    s().setContextMenu({ x: 0, y: 0, target: { kind: 'object', id: a.id }, mode: 'pc' });
    s().setEditMode({ mode: 'mountain', arm: { kind: 'brush' } });
    expect(s().contextMenu, 'arming a brush').toBeNull();
    s().setEditMode({ mode: null });
    press(a.position);
    s().setContextMenu({ x: 0, y: 0, target: { kind: 'object', id: b.id }, mode: 'touch' });
    s().setSelection([]);
    expect(s().contextMenu, 'a menu on another object').not.toBeNull();
    s().setSelectingRegion(true, 'generator');
    expect(s().contextMenu, 'a region step takes up the presses, and any menu closes (EDIT-78)').toBeNull();
    expect(w.object(a.id)).toBeDefined();
  });

  spec('EDIT-24', 'Ctrl+A or a Ctrl+click with a blueprint armed puts the blueprint down, as it does an armed item', async () => {
    const { w, at, a } = twoTrees();
    const stop = __setBlueprintLibrary(createBlueprintLibrary(memoryBlueprintBackend()));
    try {
      const s = useEditorStore.getState;
      s().setEditMode({ mode: 'blueprint' });
      const record = await saveBlueprint({ frame: { x: at.x, y: at.y, w: 4, h: 4 }, name: 'Tree', author: null, folder: null });
      if (typeof record === 'string') throw new Error(`refused: ${record}`);
      armBlueprint(record.id);
      holdCtrl(true);
      press(a.position);
      holdCtrl(false);
      expect(s().blueprint.armed, 'Ctrl+click').toBeNull();
      expect(selected()).toEqual([a.id]);
      armBlueprint(record.id);
      key('selection.all');
      expect(s().blueprint.armed, 'Ctrl+A').toBeNull();
      expect(selected()).toHaveLength(w.state.objects.size);
    } finally { stop(); }
  });

  spec('EDIT-25', 'with the selection cleared by arming, Delete leaves the object that was selected', () => {
    const { w, a } = twoTrees();
    press(a.position);
    toggleArmedItem(STALL);
    key('selection.delete');
    expect(w.object(a.id)).toBeDefined();
  });

  spec('EDIT-24', 'with an item armed and an object selected under it, the first Escape clears the selection and the next puts the item down', () => {
    const { b } = twoTrees();
    toggleArmedItem(TREE);
    press(b.position);
    key('selection.deselect');
    expect(selected()).toEqual([]);
    expect(armedItemOf(useEditorStore.getState())).toBe(TREE);
    key('selection.deselect');
    expect(armedItemOf(useEditorStore.getState())).toBeNull();
  });

  spec('EDIT-26', 'Ctrl with a brush up selects instead of painting, then switches to the Hand tool', () => {
    for (const arm of [{ kind: 'brush' }, { kind: 'erase' }, { kind: 'trim' }] as const) {
      const { w, a } = twoTrees();
      useEditorStore.getState().setEditMode({ mode: 'mountain', arm });
      const before = w.fingerprint();
      holdCtrl(true);
      press(a.position);
      holdCtrl(false);
      expect(selected(), arm.kind).toEqual([a.id]);
      expect(tool(), arm.kind).toBe(ToolType.Hand);
      expect(w.fingerprint(), `${arm.kind} edits nothing`).toBe(before);
    }
  });

  spec('EDIT-26', 'a Ctrl band that catches nothing leaves the brush up and changes nothing', () => {
    const { w, at } = twoTrees();
    useEditorStore.getState().setEditMode({ mode: 'mountain', arm: { kind: 'brush' } });
    const before = w.fingerprint();
    holdCtrl(true);
    press({ x: at.x, y: at.y + 3 }, { x: at.x + 8, y: at.y + 5 });
    expect(selected()).toEqual([]);
    expect(tool()).toBe(ToolType.TerrainBrush);
    expect(w.fingerprint()).toBe(before);
    holdCtrl(false);
    press({ x: at.x, y: at.y + 4 });
    expect(w.fingerprint(), 'the brush still paints').not.toBe(before);
  });
});

describe('a mouse press held still draws the band', () => {
  const HOLD = GESTURE_TIMING.pc.holdMs;
  /** How long the press holds still before its ring shows. */
  const RING_AFTER = GESTURE_TIMING.pc.holdRingAfterMs;
  const down = (c: MacroCoord) => canvas.dispatchEvent(mouse('pointerdown', { button: 0, buttons: 1, ...screen(c) }));
  const move = (c: MacroCoord) => window.dispatchEvent(mouse('pointermove', { buttons: 1, ...screen(c) }));
  const up = (c: MacroCoord) => window.dispatchEvent(mouse('pointerup', { button: 0, buttons: 0, ...screen(c) }));
  const undo = () => key('history.undo');
  /** The camera's pans, which a left drag that is no band makes. */
  let pans = 0;

  beforeEach(() => {
    vi.useFakeTimers();
    pans = 0;
    setActiveView({ ...view, camera: { ...view.camera, pan: () => { pans += 1; } } } as ActiveView);
  });
  afterEach(() => { vi.useRealTimers(); });

  spec('EDIT-96', 'a ring fills while the press holds still on open ground, and the drag after it selects what the band touches as one step', () => {
    const { w, at, a, b } = twoTrees();
    const map = w.fingerprint();
    const ground = { x: at.x, y: at.y + 4 };
    down(ground);
    expect(holdPresses(), 'no ring at the press itself').toHaveLength(0);
    vi.advanceTimersByTime(RING_AFTER);
    expect(holdPresses(), 'the ring shows once the press has outlasted a click').toHaveLength(1);
    vi.advanceTimersByTime(HOLD - RING_AFTER);
    expect(holdPresses(), 'the full ring stands until the drag begins').toHaveLength(1);
    move(b.position);
    expect(holdPresses()).toHaveLength(0);
    up(b.position);
    expect(selected().sort()).toEqual([a.id, b.id].sort());
    expect(pans).toBe(0);
    undo();
    expect(selected()).toEqual([]);
    expect(w.fingerprint()).toBe(map);
  });

  spec('EDIT-96', 'a plain click on open ground shows no ring', () => {
    const { at } = twoTrees();
    const ground = { x: at.x, y: at.y + 4 };
    const shown: number[] = [];
    const off = onHoldPressChange(() => shown.push(holdPresses().length));
    down(ground);
    vi.advanceTimersByTime(RING_AFTER - 1);
    up(ground);
    vi.advanceTimersByTime(HOLD);
    off();
    expect(shown, 'no ring came or went').toEqual([]);
    expect(useEditorStore.getState().pickedCell).toEqual(ground);
  });

  spec('EDIT-96', 'a drag that begins before the ring is full moves the map and selects nothing', () => {
    const { at, b } = twoTrees();
    down({ x: at.x, y: at.y + 4 });
    vi.advanceTimersByTime(HOLD - 1);
    move(b.position);
    expect(holdPresses()).toHaveLength(0);
    vi.advanceTimersByTime(HOLD);
    up(b.position);
    expect(selected()).toEqual([]);
    expect(pans).toBeGreaterThan(0);
  });

  spec('EDIT-96', 'a release without a drag after the ring filled is the click it was', () => {
    const { at, a } = twoTrees();
    press(a.position);
    const ground = { x: at.x + 8, y: at.y + 4 };
    down(ground);
    vi.advanceTimersByTime(HOLD);
    up(ground);
    expect(holdPresses()).toHaveLength(0);
    expect(selected()).toEqual([]);
    expect(useEditorStore.getState().pickedCell).toEqual(ground);
    // The next plain drag moves the map again: the band the hold armed went with the release.
    down(ground);
    move(a.position);
    up(a.position);
    expect(selected()).toEqual([]);
    expect(pans).toBeGreaterThan(0);
  });

  spec('EDIT-96', 'a hold on an object that can be dragged shows no ring and never becomes a band', () => {
    const { a, b } = twoTrees();
    down(a.position);
    expect(holdPresses()).toHaveLength(0);
    vi.advanceTimersByTime(HOLD);
    move(b.position);
    up(b.position);
    expect(selected()).toEqual([a.id]);
  });

  spec('EDIT-96', 'a finger held still on open map draws no band', () => {
    const { at, b } = twoTrees();
    const finger = (target: EventTarget, type: string, c: MacroCoord): void => {
      const e = mouse(type, { button: 0, buttons: type === 'pointerup' ? 0 : 1, ...screen(c) });
      Object.defineProperties(e, { pointerType: { value: 'touch' }, pointerId: { value: 7 } });
      target.dispatchEvent(e);
    };
    finger(canvas, 'pointerdown', { x: at.x, y: at.y + 4 });
    expect(holdPresses()).toHaveLength(0);
    vi.advanceTimersByTime(GESTURE_TIMING.touch.holdMs);
    finger(window, 'pointermove', b.position);
    finger(window, 'pointerup', b.position);
    expect(selected()).toEqual([]);
  });
});

describe('the band shows its size while it is dragged', () => {
  const down = (c: MacroCoord) => canvas.dispatchEvent(mouse('pointerdown', { button: 0, buttons: 1, ...screen(c) }));
  const move = (c: MacroCoord) => window.dispatchEvent(mouse('pointermove', { buttons: 1, ...screen(c) }));
  const up = (c: MacroCoord) => window.dispatchEvent(mouse('pointerup', { button: 0, buttons: 0, ...screen(c) }));
  /** The size plate's reading, or null while none stands. */
  const reading = () => page.queryByTestId('drag-size')?.textContent ?? null;
  /** The size as the plate writes a band `w` cells wide and `h` tall. */
  const written = (w: number, h: number) => translateFor('en', 'selection.band_size', { w, h });

  beforeEach(() => { render(<I18nProvider><DragSize /></I18nProvider>); });

  spec('EDIT-98', 'a plate reads the width and height in cells of the band being dragged, follows it and goes on release', () => {
    const { at, a, b } = twoTrees();
    const from = { x: at.x, y: at.y + 4 };
    holdCtrl(true);
    act(() => { down(from); });
    expect(reading(), 'no plate before the drag draws a band').toBeNull();
    act(() => { move({ x: from.x + 6, y: from.y - 3 }); });
    expect(reading()).toBe(written(7, 4));
    act(() => { move({ x: from.x + 2, y: from.y - 4 }); });
    expect(reading(), 'the plate follows the band as it is redrawn').toBe(written(3, 5));
    act(() => { up({ x: from.x + 6, y: from.y - 3 }); });
    expect(reading(), 'the plate goes with the band').toBeNull();
    expect(selected().sort()).toEqual([a.id, b.id].sort());
  });

  spec('EDIT-98', 'a plain click and a drag that moves the map show no plate', () => {
    const { at } = twoTrees();
    const ground = { x: at.x, y: at.y + 4 };
    act(() => { press(ground); });
    expect(reading()).toBeNull();
    act(() => { down(ground); move({ x: ground.x + 6, y: ground.y - 3 }); });
    expect(reading()).toBeNull();
    act(() => { up({ x: ground.x + 6, y: ground.y - 3 }); });
    expect(reading()).toBeNull();
  });

  spec('EDIT-100', 'the plate reads a rectangle dragged out with the road brush and goes when it is laid', () => {
    const w = world();
    const at = w.openGround(10, 8);
    open(w);
    setStoreState(armedEditMode({ tool: ToolType.TerrainBrush, content: 'road', shape: 'rect' }));
    act(() => { down(at); });
    expect(reading(), 'a press alone reads nothing').toBeNull();
    act(() => { move({ x: at.x + 4, y: at.y + 2 }); });
    expect(reading()).toBe(written(5, 3));
    act(() => { up({ x: at.x + 4, y: at.y + 2 }); });
    expect(reading()).toBeNull();
  });
});

describe('turning before placing', () => {
  const HOUSE = 'building-pine-cabin';

  spec('EDIT-31', 'the rotate shortcut turns the waiting item, the preview answers for the turn, and the next placement keeps it', () => {
    const w = world();
    const at = w.openGround(14, 14);
    open(w);
    useEditorStore.getState().setEditMode({ mode: 'object', arm: { kind: 'item', itemId: HOUSE } });
    const anchor = { x: at.x + 2, y: at.y + 2 };
    // The house is deeper than wide: a tree just past its last column turned keeps its spacing from it
    // unturned and is too close to it turned.
    const { height } = getCatalogItem(HOUSE)!;
    expect(placeItem(w, TREE, { x: anchor.x + height, y: anchor.y })).not.toBeNull();
    const fits = (rotation: 0 | 90) => {
      const held = heldCell(HOUSE, anchor, rotation);
      return w.sandbox.hoverPlacement(overlay, HOUSE, { x: held.x + 0.5, y: held.y + 0.5 } as never, rotation)!.valid;
    };
    expect(fits(0), 'unturned, the house fits beside the tree').toBe(true);

    key('selection.rotate_cw');
    const rotation = useEditorStore.getState().placementRotation;
    expect(rotation).toBe(90);
    expect(fits(rotation as 90), 'turned, it would reach the tree').toBe(false);

    press(heldCell(HOUSE, { x: at.x + 2, y: at.y + 8 }, 90));
    const house = [...w.state.objects.values()].find((o) => o.catalogId === HOUSE);
    expect(house?.rotation).toBe(90);
    expect(useEditorStore.getState().placementRotation, 'the turn carries over').toBe(90);
  });

  spec('EDIT-31', 'arming an item clears the selection before it, so the rotate shortcut turns the waiting item and leaves the object', () => {
    const w = world();
    const at = w.openGround(14, 14);
    const house = placeItem(w, HOUSE, { x: at.x + 2, y: at.y + 2 })!;
    open(w);
    press(house.position);
    expect(selected()).toEqual([house.id]);
    toggleArmedItem(STALL);
    expect(selected()).toEqual([]);
    key('selection.rotate_cw');
    expect(useEditorStore.getState().placementRotation).toBe(90);
    expect(w.object(house.id)?.rotation).toBe(0);
  });

  spec('EDIT-31', 'with objects selected, the rotate shortcut turns the selection instead', () => {
    const w = world();
    const at = w.openGround(14, 14);
    const house = placeItem(w, HOUSE, { x: at.x + 2, y: at.y + 2 })!;
    open(w);
    useEditorStore.getState().setEditMode({ mode: 'object', arm: { kind: 'item', itemId: 'other-medium-trading-rack' } });
    setStoreState({ selection: [{ kind: 'object', id: house.id }] });
    key('selection.rotate_cw');
    expect(w.object(house.id)?.rotation).toBe(90);
    expect(useEditorStore.getState().placementRotation).toBe(0);
  });
});

describe('undoing and redoing the selection', () => {
  const undo = () => key('history.undo');
  const redo = () => key('history.redo');
  const history = () => useEditorStore.getState().commandExecutor!;
  const below = (c: MacroCoord, dy: number): MacroCoord => ({ x: c.x, y: c.y + dy });

  spec('EDIT-71', 'a click that selects is one undo step of its own, and redo selects again', () => {
    const { w, a, b } = twoTrees();
    const map = w.fingerprint();
    press(a.position);
    press(b.position);
    undo();
    expect(selected()).toEqual([a.id]);
    undo();
    expect(selected()).toEqual([]);
    expect(w.fingerprint(), 'the map stays as it was').toBe(map);
    redo();
    redo();
    expect(selected()).toEqual([b.id]);
  });

  spec('EDIT-71', 'each Ctrl+click that adds or removes is a step, undone and redone in turn', () => {
    const { a, b } = twoTrees();
    press(a.position);
    holdCtrl(true);
    press(b.position);
    press(a.position);
    holdCtrl(false);
    expect(selected()).toEqual([b.id]);
    undo();
    expect(selected()).toEqual([a.id, b.id]);
    undo();
    expect(selected()).toEqual([a.id]);
    redo();
    redo();
    expect(selected()).toEqual([b.id]);
  });

  spec('EDIT-71', 'a Ctrl+drag band is one step however much it catches', () => {
    const { w, at, a, b } = twoTrees();
    const map = w.fingerprint();
    holdCtrl(true);
    press({ x: at.x, y: at.y + 4 }, b.position);
    holdCtrl(false);
    expect(selected().sort()).toEqual([a.id, b.id].sort());
    undo();
    expect(selected()).toEqual([]);
    expect(w.fingerprint()).toBe(map);
  });

  spec('EDIT-71', 'Escape and Ctrl+A are steps, and the Undo button counts them', () => {
    const { w } = twoTrees();
    key('selection.all');
    key('selection.deselect');
    expect(selected()).toEqual([]);
    undo();
    expect(selected()).toHaveLength(w.state.objects.size);
    undo();
    expect(selected()).toEqual([]);
    expect(history().canRedo()).toBe(true);
    redo();
    redo();
    expect(selected()).toEqual([]);
  });

  spec('EDIT-71', 'a selection put down by arming another tool is no step: the next undo takes back the edit before', () => {
    const { w, a, b } = twoTrees();
    press(a.position);
    useEditorStore.getState().setEditMode({ mode: 'mountain', arm: { kind: 'brush' } });
    expect(selected()).toEqual([]);
    undo();
    expect(selected()).toEqual([]);
    expect(w.object(b.id), 'the latest placement went back').toBeUndefined();
    expect(w.object(a.id)).toBeDefined();
  });

  spec('EDIT-71', 'under a brush, undoing a move leaves the brush armed and selects nothing', () => {
    const { w, a } = twoTrees();
    press(a.position);
    press(a.position, below(a.position, 3));
    useEditorStore.getState().setEditMode({ mode: 'mountain', arm: { kind: 'brush' } });
    undo();
    expect(w.object(a.id)?.position).toEqual(a.position);
    expect(tool()).toBe(ToolType.TerrainBrush);
    expect(selected()).toEqual([]);
  });

  spec('EDIT-71', 'a new selection after an undo clears what could be redone', () => {
    const { a, b } = twoTrees();
    press(a.position);
    undo();
    press(b.position);
    redo();
    expect(selected()).toEqual([b.id]);
    expect(history().canRedo()).toBe(false);
  });

  spec('EDIT-72', 'undoing a delete brings the objects back selected, and redo deletes them again', () => {
    const { w, a, b } = twoTrees();
    press(a.position);
    holdCtrl(true);
    press(b.position);
    holdCtrl(false);
    key('selection.delete');
    expect(w.object(a.id)).toBeUndefined();
    expect(selected()).toEqual([]);
    undo();
    expect(w.object(a.id)).toBeDefined();
    expect(selected()).toEqual([a.id, b.id]);
    redo();
    expect(w.object(b.id)).toBeUndefined();
    expect(selected()).toEqual([]);
  });

  spec('EDIT-97', 'a kind\'s remove control in the selection card\'s list takes that kind out as one undo step, the rest staying selected and the row\'s own press still selecting only its kind', () => {
    const { w, at, a, b } = twoTrees();
    const rose = placeItem(w, ROSE, { x: at.x + 3, y: at.y + 4 })!;
    const daisy = placeItem(w, DAISY, { x: at.x + 5, y: at.y + 4 })!;
    const map = w.fingerprint();
    const named = (key: 'selection.drop_kind' | 'selection.only_kind', item: string) =>
      page.getAllByRole('button', { name: translateFor('en', key, { name: localizedName(getCatalogItem(item)!.name, 'en') }) }).at(-1)!;
    const details = () => { act(() => { fireEvent.click(page.getAllByTestId('selection-details').at(-1)!); }); };
    render(<I18nProvider><SelectionCard /></I18nProvider>);
    act(() => {
      holdCtrl(true);
      for (const o of [a, b, rose, daisy]) press(o.position);
      holdCtrl(false);
    });
    details();
    act(() => { fireEvent.click(named('selection.drop_kind', ROSE)); });
    expect(selected()).toEqual([a.id, b.id, daisy.id]);
    expect(w.fingerprint(), 'the map stays as it was').toBe(map);
    expect(page.getAllByTestId('selection-details').at(-1)!.getAttribute('aria-expanded'), 'the details stay open').toBe('true');
    act(undo);
    expect(selected(), 'one step').toEqual([a.id, b.id, rose.id, daisy.id]);
    act(redo);
    expect(selected()).toEqual([a.id, b.id, daisy.id]);
    details();
    act(() => { fireEvent.click(named('selection.only_kind', TREE)); });
    expect(selected()).toEqual([a.id, b.id]);
  });

  spec('EDIT-30', 'Delete on one selected object or mountain cell acts at once as one undo step, by the key or the card, and Undo brings it back selected', () => {
    const { w, at, a, b } = twoTrees();
    plateau(w, { x: at.x + 1, y: at.y + 4 }, 3, 2, 2);
    render(<I18nProvider><SelectionCard /></I18nProvider>);
    act(() => press(a.position));
    const depth = history().historyDepth();
    act(() => key('selection.delete'));
    expect(w.object(a.id), 'the key').toBeUndefined();
    expect(page.queryByRole('dialog'), 'no question').toBeNull();
    expect(history().historyDepth()).toBe(depth + 1);
    act(undo);
    expect(w.object(a.id)).toBeDefined();
    expect(selected()).toEqual([a.id]);
    act(() => press(b.position));
    act(() => { fireEvent.click(page.getAllByTestId('handle-delete').at(-1)!); });
    expect(w.object(b.id), 'the card').toBeUndefined();
    expect(page.queryByRole('dialog'), 'no question').toBeNull();
    act(undo);
    expect(selected()).toEqual([b.id]);
    const cell = { x: at.x + 2, y: at.y + 4 };
    act(() => setStoreState({ selection: [{ kind: 'terrain', ...cell }] }));
    act(() => key('selection.delete'));
    expect(w.state.cells[cell.y]![cell.x]!.terrain?.elevation, 'one layer peeled').toBe(1);
    expect(page.queryByRole('dialog'), 'no question').toBeNull();
  });

  spec('EDIT-72', 'undoing a Ctrl+drag copy gives back the selection before it, and redo selects the copy again', () => {
    const { w, a } = twoTrees();
    press(a.position);
    const count = w.state.objects.size;
    holdCtrl(true);
    press(a.position, below(a.position, 3));
    holdCtrl(false);
    expect(w.state.objects.size).toBe(count + 1);
    const copy = selected();
    expect(copy).toHaveLength(1);
    expect(copy[0]).not.toBe(a.id);
    undo();
    expect(w.state.objects.size, 'one undo takes the copy back').toBe(count);
    expect(selected()).toEqual([a.id]);
    redo();
    expect(selected()).toEqual(copy);
  });

  spec('EDIT-72', 'undoing a move keeps the selection it moved, and the click that selected it is a step of its own', () => {
    const { w, a } = twoTrees();
    press(a.position);
    press(a.position, below(a.position, 3));
    expect(w.object(a.id)?.position).toEqual(below(a.position, 3));
    expect(selected()).toEqual([a.id]);
    undo();
    expect(w.object(a.id)?.position).toEqual(a.position);
    expect(selected()).toEqual([a.id]);
    undo();
    expect(selected()).toEqual([]);
  });

  spec('EDIT-73', 'a redo never selects an object that is no longer on the map', () => {
    const { w, a, b } = twoTrees();
    press(a.position);
    holdCtrl(true);
    press(b.position);
    holdCtrl(false);
    // Another path, as the assistant's, takes an object away under the selection.
    expect(w.remove(a.id).ok).toBe(true);
    undo();
    expect(w.object(a.id)).toBeDefined();
    expect(selected()).toEqual([a.id, b.id]);
    redo();
    expect(w.object(a.id)).toBeUndefined();
    expect(selected()).toEqual([b.id]);
  });

  spec('EDIT-74', 'selection steps are no map edits: the edit count, the first-edit watch and the saved step history ignore them', () => {
    const { w, a, b } = twoTrees();
    setStoreState({ eventBus: w.sandbox.bus });
    let edited = 0;
    const stop = watchVisitorEngaged(() => { edited++; });
    const depth = history().historyDepth();
    const steps = measureJsonSections('all')!.historySteps;
    const edits = readTourWatch().edits;
    press(a.position);
    holdCtrl(true);
    press(b.position);
    holdCtrl(false);
    undo();
    redo();
    key('selection.deselect');
    undo();
    expect(edited, 'the first-edit watch heard no edit').toBe(0);
    expect(history().historyDepth()).toBe(depth);
    expect(readTourWatch().edits, 'Show me counts no edit').toBe(edits);
    expect(measureJsonSections('all')!.historySteps, 'the saved step history holds the map edits only').toBe(steps);
    expect(history().getUndoEntries()).toHaveLength(depth);
    expect(selected()).toHaveLength(2);
    key('selection.delete');
    expect(history().historyDepth()).toBe(depth + 1);
    expect(edited, 'a delete is an edit').toBeGreaterThan(0);
    stop();
  });

  spec('ASST-08', 'the assistant undoes its own edit and no further than its job, and leaves a selection the user made after it', async () => {
    const { w, a, b } = twoTrees();
    const exec = history();
    const floor = exec.historyDepth();
    const deps = { getState: () => w.state, getExecutor: () => exec, getRegion: () => [], undoFloor: () => floor } as unknown as AgentToolDeps;
    // The assistant's own edit, recorded as its strokes record theirs.
    expect(exec.transaction({ source: { source: ProvSource.AiWrite, tool: 'agent' } }, () => w.remove(b.id)).ok).toBe(true);
    press(a.position);
    const held = await executeToolCall({ id: 'u0', name: 'undo', input: { steps: 5 } }, deps);
    expect(held.content).toContain('selection made by hand');
    expect(w.object(b.id), 'its edit stands beneath the selection').toBeUndefined();
    expect(selectedObjectIds(useEditorStore.getState().selection)).toEqual([a.id]);
    // The user takes their selection back, and the assistant's undo reaches its own edit.
    exec.undo();
    const first = await executeToolCall({ id: 'u1', name: 'undo', input: { steps: 5 } }, deps);
    expect(first.content).toContain('1');
    expect(w.object(b.id), 'its edit went back').toBeDefined();
    expect(exec.historyDepth()).toBe(floor);
    expect(w.object(a.id), 'the work before the job stands').toBeDefined();
  });
});
