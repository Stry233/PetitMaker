// @vitest-environment jsdom
/** Undo and redo as a person sees them: one gesture, one step, back and forth exactly, and a gesture
 *  a second finger turns into navigation leaves nothing behind. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { createElement, useRef } from 'react';
import { spec } from '../../_support/spec';
import { usePointerInteraction } from '../../../view/interaction/use-pointer-interaction';
import { registerToolManager, setActiveView } from '../../../view/active-view';
import type { ActiveView } from '../../../tools/pointer/runtime';
import { CommandType } from '../../../core/model/types';
import { getAllItems } from '../../../state/catalog';
import { useEditorStore } from '../../../state/store';
import { ToolManager } from '../../../tools/pointer/runtime/tool-manager';
import { makeExecutor, makeState, setTerrain } from '../../_support/map-state';
import { headlessViewVerbs, makeStubView } from '../../_support/tool-manager';
import { armedEditMode } from '../../_support/store';
import { editorToolWiring } from '../../../editor/session/tool-wiring';
import { rect, TerrainType, world } from '../_world';
import { brush, eraser, plateau, Pointer } from './_editing';
import { ToolType } from '../../../state/editing/vocabulary';

describe('undo and redo', () => {
  spec('EDIT-21', 'takes back a whole stroke in one step', () => {
    const w = world();
    const at = w.openGround(4, 4);
    const before = w.fingerprint();
    expect(w.stroke(rect(at, 4, 4), TerrainType.Mountain, 1).ok).toBe(true);
    expect(w.terrainAt(at)).toEqual({ type: TerrainType.Mountain, elevation: 1 });
    expect(w.undo()).toBe(true);
    expect(w.fingerprint()).toBe(before);
  });

  spec('EDIT-22', 'redo brings back exactly what undo took, and a new edit clears it', () => {
    const w = world();
    const at = w.openGround(6, 3);
    w.stroke(rect(at, 3, 3), TerrainType.Mountain, 1);
    const painted = w.fingerprint();
    w.undo();
    w.redo();
    expect(w.fingerprint()).toBe(painted);
    w.undo();
    w.stroke(rect({ x: at.x + 3, y: at.y }, 3, 3), TerrainType.Mountain, 1);
    const fresh = w.fingerprint();
    w.redo();
    expect(w.fingerprint()).toBe(fresh);
  });

  spec('EDIT-92', 'after more region brush strokes than undo keeps, undo still steps back through the newest sixty', () => {
    const w = world();
    const at = w.openGround(10, 8);
    w.sandbox.selectRegion({ tool: 'free', size: 1, show: () => {} });
    const painted: string[] = [];
    for (let i = 0; i < 70; i++) {
      w.sandbox.click({ x: at.x + (i % 10), y: at.y + Math.floor(i / 10) });
      painted.push(JSON.stringify(w.sandbox.region));
    }
    expect(new Set(painted).size, 'every stroke painted a new cell').toBe(70);
    for (let back = 1; back <= 60; back++) {
      expect(w.undo(), `undo ${back}`).toBe(true);
      expect(JSON.stringify(w.sandbox.region), `undo ${back}`).toBe(painted[69 - back]);
    }
  });

  spec('EDIT-23', 'a cancelled press takes back what it laid, leaves nothing to redo and keeps the strokes before it', () => {
    const w = world();
    const at = w.openGround(8, 4);
    plateau(w, at, 2, 2, 1);
    const kept = w.fingerprint();
    const press = (p: Pointer, cells: { x: number; y: number }[], laysOnPress = true) => {
      p.press(cells[0]!);
      for (const c of cells.slice(1)) p.move(c);
      if (laysOnPress) expect(w.fingerprint(), `${p.manager.getActiveTool().id} lays as it goes`).not.toBe(kept);
      p.cancel();
      expect(w.fingerprint(), `${p.manager.getActiveTool().id} cancelled`).toBe(kept);
      w.redo();
      expect(w.fingerprint(), 'nothing to redo').toBe(kept);
    };
    const row = [{ x: at.x + 3, y: at.y }, { x: at.x + 6, y: at.y }, { x: at.x + 6, y: at.y + 3 }];
    press(brush(w), row);
    press(brush(w, { shape: 'rect' }), row, false);
    press(eraser(w), [at, { x: at.x + 1, y: at.y + 1 }]);
    press(new Pointer(w, { tool: ToolType.EdgeCut }), [{ x: at.x - 1, y: at.y - 1 }]);
    press(new Pointer(w, { tool: ToolType.ObjectPlacer, armedItem: 'tree-apple' }), [{ x: at.x + 4, y: at.y + 2 }]);
    expect(w.terrainAt(at), 'the earlier stroke stays').toEqual({ type: TerrainType.Mountain, elevation: 1 });
  });
});

function Host() {
  const ref = useRef<HTMLDivElement>(null);
  usePointerInteraction(ref);
  return createElement('div', { ref, 'data-testid': 'canvas' });
}

/** Screen pixels are tenths of a map cell, so (80, 80) is map point (8, 8). */
function pointer(target: EventTarget, type: string, pointerType: string, at: [number, number], id = 1): void {
  const event = new MouseEvent(type, { bubbles: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: at[0], clientY: at[1] });
  Object.defineProperties(event, { pointerType: { value: pointerType }, pointerId: { value: id } });
  act(() => { target.dispatchEvent(event); });
}

/** A one-cell item placed by a click. */
const ITEM = getAllItems().find((i) => i.placementMode === 'point' && i.width === 1 && i.height === 1)!.id;

function setup(tool: ToolType) {
  const state = makeState(20, 20), executor = makeExecutor(state);
  if (tool === ToolType.Eraser) for (let x = 4; x < 16; x++) setTerrain(state, x, 8, TerrainType.Mountain, 1);
  // A block whose outer corner the edge cut can round: its NW corner is intersection (5, 5).
  if (tool === ToolType.EdgeCut) for (let y = 6; y < 9; y++) for (let x = 6; x < 9; x++) setTerrain(state, x, y, TerrainType.Mountain, 1);
  useEditorStore.setState({
    gridState: state, commandExecutor: executor, regions: {}, selectingRegion: false, selection: [],
    autoEdgeCut: 'off', eraserShape: 'free',
    ...armedEditMode({ tool, macro: null, item: tool === ToolType.ObjectPlacer ? ITEM : null, content: 'mountain' }),
  });
  const manager = new ToolManager(makeStubView(), executor, state, editorToolWiring());
  const view = {
    projection: { screenToPoint: (x: number, y: number) => ({ x: x / 10, y: y / 10 }),
      cellToScreen: (x: number, y: number) => ({ x: x * 10, y: y * 10, scale: 10 }) },
    overlay: { showGhost: vi.fn(), showGhostSpans: vi.fn(), clearGhost: vi.fn(), clearHover: vi.fn(), showHover: vi.fn(),
      clearSelection: vi.fn(), showSelection: vi.fn(), flashCommit: vi.fn(), showPlacementGhost: vi.fn() },
    camera: { pan: vi.fn(), zoomBy: vi.fn() },
    ...headlessViewVerbs(),
  } as unknown as ActiveView;
  manager.setActiveTool(tool);
  registerToolManager(manager); setActiveView(view);
  const canvas = render(createElement(Host)).getByTestId('canvas');
  const snapshot = () => JSON.stringify([state.cells, [...state.objects.keys()]]);
  const before = snapshot();
  return { state, executor, canvas, unchanged: () => snapshot() === before };
}

/** Press at (8, 8) and drag to (12, 8), leaving the stroke open. */
function openStroke(canvas: HTMLElement, pointerType: string): void {
  pointer(canvas, 'pointerdown', pointerType, [80, 80]);
  for (const x of [90, 100, 110, 120]) pointer(window, 'pointermove', pointerType, [x, 80]);
}

describe('a gesture a second finger or the browser takes back', () => {
  afterEach(() => { cleanup(); registerToolManager(null); setActiveView(null); });

  it.each([ToolType.TerrainBrush, ToolType.Eraser])('%s: a second finger turns the stroke into navigation and takes it back', (tool) => {
    const s = setup(tool);
    openStroke(s.canvas, 'touch');
    pointer(s.canvas, 'pointerdown', 'touch', [150, 150], 2);
    expect(s.unchanged()).toBe(true);
    expect(s.executor.canUndo()).toBe(false);
    for (const id of [1, 2]) pointer(window, 'pointerup', 'touch', [150, 150], id);
    expect(s.unchanged()).toBe(true);
  });

  /** Press at map point (5.2, 5.2): an empty cell for the item, the block's corner for the edge cut. */
  const press = (canvas: HTMLElement, pointerType: string): void => pointer(canvas, 'pointerdown', pointerType, [52, 52]);

  it('ObjectPlacer: the browser cancelling a waiting touch placement places nothing, and the next tap places', () => {
    const s = setup(ToolType.ObjectPlacer);
    press(s.canvas, 'touch');
    pointer(window, 'pointercancel', 'touch', [52, 52]);
    expect(s.unchanged()).toBe(true);
    expect(s.executor.canUndo()).toBe(false);
    press(s.canvas, 'touch');
    pointer(window, 'pointerup', 'touch', [52, 52]);
    expect(s.unchanged()).toBe(false);
    expect(s.executor.historyDepth()).toBe(1);
  });

  it('ObjectPlacer: a second finger on a waiting touch placement leaves nothing placed and nothing to redo', () => {
    const s = setup(ToolType.ObjectPlacer);
    press(s.canvas, 'touch');
    pointer(s.canvas, 'pointerdown', 'touch', [150, 150], 2);
    for (const id of [1, 2]) pointer(window, 'pointerup', 'touch', [150, 150], id);
    expect(s.unchanged()).toBe(true);
    expect(s.executor.canUndo()).toBe(false);
    expect(s.executor.canRedo()).toBe(false);
  });

  it('EdgeCut: a second finger takes the click back without a redo step', () => {
    const s = setup(ToolType.EdgeCut);
    press(s.canvas, 'touch');
    pointer(s.canvas, 'pointerdown', 'touch', [150, 150], 2);
    expect(s.unchanged()).toBe(true);
    expect(s.executor.canUndo()).toBe(false);
    expect(s.executor.canRedo()).toBe(false);
    for (const id of [1, 2]) pointer(window, 'pointerup', 'touch', [150, 150], id);
    expect(s.unchanged()).toBe(true);
  });

  it('a second finger on a map that already breaks a rule takes back only this touch', () => {
    const s = setup(ToolType.TerrainBrush);
    // A lone layer-4 column written straight into the grid, as a loaded save can hold, and one
    // earlier legal edit on the stack.
    setTerrain(s.state, 16, 16, TerrainType.Mountain, 4);
    s.executor.execute({ type: CommandType.PlaceObject, object: { id: 'earlier', catalogId: ITEM, position: { x: 2, y: 2 }, rotation: 0, elevation: 0 } });
    expect(s.executor.historyDepth()).toBe(1);
    press(s.canvas, 'touch');
    expect(s.executor.historyDepth()).toBe(2);
    pointer(s.canvas, 'pointerdown', 'touch', [150, 150], 2);
    for (const id of [1, 2]) pointer(window, 'pointerup', 'touch', [150, 150], id);
    expect(s.executor.historyDepth()).toBe(1);
    expect(s.state.objects.has('earlier')).toBe(true);
    expect(s.executor.canRedo()).toBe(false);
  });
});
