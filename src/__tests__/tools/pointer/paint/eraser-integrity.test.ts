import { afterEach, describe, expect, it, vi } from 'vitest';
import { bumpCellsVersion, cloneGridState } from '../../../../core/model/grid-model';
import { TerrainType, type GridState, type Command, type MacroCoord } from '../../../../core/model/types';
import { type EraserShape } from '../../../../state/editing/vocabulary';
import { placeTileCell } from '../../../../tools/pointer/paint/tile-coating';
import { createDefaultRegistry } from '../../../../rules';
import { EraserTool } from '../../../../tools/pointer/paint/eraser';
import { applyAutoEdgeCut } from '../../../../tools/trim/auto-edge-cut';
import { __resetCurveSession, getCurveSession, moveCurveAnchor, setCurveHandle } from '../../../_support/curve-session';
import { mapFingerprint } from '../../../../core/model/fingerprint';
import { makeState, setTerrain, makeExecutor } from '../../../_support/map-state';
import { makeToolCtx, arm } from '../../../_support/tool-ctx';
import { cell, point } from '../../../_support/grid';

function setup(state: GridState) {
  const registry = createDefaultRegistry();
  const executor = makeExecutor(state, registry);
  const whole = executor.beginStroke();
  const ctx = makeToolCtx(state, executor, 1, { eraserShape: 'curve' });
  const tool = new EraserTool();
  const click = (x: number, y: number) => {
    const p = { x, y };
    tool.onPointerDown(cell(p), point(p), ctx); tool.onPointerUp(cell(p), point(p), ctx);
  };
  const drag = (a: [number, number], b: [number, number], finish = true) => {
    const from = { x: a[0], y: a[1] }, to = { x: b[0], y: b[1] };
    tool.onPointerDown(cell(from), point(from), ctx); tool.onPointerMove(cell(to), point(to), ctx); tool.onPointerUp(cell(to), point(to), ctx);
    if (finish) { click(to.x, to.y); click(to.x, to.y); }
  };
  return { ctx, tool, executor, registry, click, drag, whole };
}
afterEach(__resetCurveSession);

describe('eraser curve integrity', () => {
  it('collects multiple anchors without erasing until the finishing double click', () => {
    const { state, click, executor } = flatWorld();
    const baseline = mapFingerprint(state);
    click(3, 3); click(8, 10); click(15, 5);
    expect(mapFingerprint(state)).toBe(baseline);
    expect(executor.historyDepth()).toBe(0);
    click(15, 5);
    expect(getCurveSession()?.anchors).toHaveLength(3);
    expect(state.cells[10]![8]!.terrain?.elevation).toBe(1);
    expect(executor.historyDepth()).toBe(1);
  });

  it.each(['round', 'rect'] as const)('restores cut terrain through repeated %s curve adjustments', mode => {
    const state = makeState(24, 24), cells = [];
    for (let y = 3; y < 20; y++) for (let x = 3; x < 20; x++) {
      if (x > 12 && y < 9) continue;
      setTerrain(state, x, y, TerrainType.Mountain, x < 8 ? 2 : 1); cells.push({ x, y });
    }
    const { ctx, executor, registry, drag, whole } = setup(state);
    applyAutoEdgeCut(ctx, mode, cells, []);
    whole.commit();
    expect(registry.validatePostStroke(state)).toEqual([]);
    const baseline = cloneGridState(state);
    drag([4, 6], [17, 16]);
    const original = mapFingerprint(state);
    for (const [x, y] of [[16, 12], [6, 18], [17, 16]] as const) {
      moveCurveAnchor(1, x, y, true);
      expect(getCurveSession()?.anchors[1]).toMatchObject({ x, y });
      expect(registry.validatePostStroke(state)).toEqual([]);
    }
    expect(mapFingerprint(state)).toBe(original);
    for (let i = 0; i < 4; i++) executor.undo();
    expect(state.cells).toEqual(baseline.cells);
  });
});

describe.each([1, 3, 5])('width %i curve restoration', width => {
  it.each(['off', 'round', 'rect'] as const)('matches a fresh erase on 24 varied maps with %s auto trim', autoEdgeCut => {
    for (let seed = 1; seed <= 24; seed++) {
      __resetCurveSession();
      let random = seed;
      const next = () => { random = (Math.imul(random, 1664525) + 1013904223) >>> 0; return random; };
      const baseline = makeState(16, 16), cells = [];
      for (let y = 1; y < 15; y++) for (let x = 1; x < 15; x++) {
        const n = next() % 5;
        if (n) { setTerrain(baseline, x, y, TerrainType.Mountain, n % 3 + 1); cells.push({ x, y }); }
      }
      const source = setup(baseline);
      applyAutoEdgeCut(source.ctx, seed % 2 ? 'round' : 'rect', cells, []);
      source.whole.commit();
      expect(source.registry.validatePostStroke(baseline)).toEqual([]);
      const fresh = cloneGridState(baseline), expected = setup(fresh);
      Object.assign(expected.ctx, { brushSize: width, autoEdgeCut });
      expected.drag([3, 3], [12, 6]);
      __resetCurveSession();
      const original = cloneGridState(baseline), actual = setup(original);
      Object.assign(actual.ctx, { brushSize: width, autoEdgeCut });
      actual.drag([3, 3], [12, 10]);
      expect(getCurveSession()).not.toBeNull();
      const first = cloneGridState(original);
      moveCurveAnchor(1, 12, 6, true);
      expect(getCurveSession()?.anchors[1]).toMatchObject({ x: 12, y: 6 });
      expect(mapFingerprint(original), `seed ${seed}`).toBe(mapFingerprint(fresh));
      expect(actual.registry.validatePostStroke(original)).toEqual([]);
      actual.executor.undo(); expect(original.cells).toEqual(first.cells);
      actual.executor.undo(); expect(original.cells).toEqual(baseline.cells);
      actual.executor.redo(); actual.executor.redo();
      expect(original.cells).toEqual(fresh.cells);
      expect(actual.registry.validatePostStroke(original)).toEqual([]);
    }
  });
});

function flatWorld() {
  const state = makeState(20, 20);
  for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) setTerrain(state, x, y, TerrainType.Mountain, 2);
  return { state, ...setup(state) };
}

describe('curve draft lifecycle', () => {
  it('keeps the first dragged segment pending so more anchors can be added before double-clicking', () => {
    const { state, tool, ctx, executor, click } = flatWorld();
    const baseline = cloneGridState(state);
    const from = { x: 3, y: 3 }, to = { x: 8, y: 10 };
    tool.onPointerDown(cell(from), point(from), ctx);
    tool.onPointerMove(cell(to), point(to), ctx);
    tool.onPointerUp(cell(to), point(to), ctx);
    expect(tool.hasPending(ctx)).toBe(true);
    expect(getCurveSession()).toBeNull();
    expect(state.cells).toEqual(baseline.cells);
    expect(executor.historyDepth()).toBe(0);
    click(15, 5); click(16, 12);
    expect(state.cells).toEqual(baseline.cells);
    click(16, 12);
    expect(getCurveSession()?.anchors).toEqual([from, to, { x: 15, y: 5 }, { x: 16, y: 12 }]);
    expect(executor.historyDepth()).toBe(1);
    executor.undo(); expect(state.cells).toEqual(baseline.cells);
  });

  it('moves and removes draft anchors before erasing, then cancels without changing history', () => {
    const { state, tool, ctx, executor, click, drag } = flatWorld();
    const baseline = cloneGridState(state);
    click(3, 3); click(8, 10); click(15, 5);
    drag([8, 10], [9, 12], false);
    expect(tool.undoPendingStep(ctx)).toBe(true);
    click(16, 6); click(16, 6);
    expect(getCurveSession()?.anchors).toEqual([{ x: 3, y: 3 }, { x: 9, y: 12 }, { x: 16, y: 6 }]);
    expect(tool.cancelPending(ctx)).toBe(true);
    const completed = cloneGridState(state);
    click(4, 4); click(12, 12);
    tool.onPointerCancel(ctx);
    expect(state.cells).toEqual(completed.cells);
    expect(executor.historyDepth()).toBe(1);
    executor.undo(); expect(state.cells).toEqual(baseline.cells);
  });

  it('keeps the anchors before a cancelled press, and drops only the one it added', () => {
    const { tool, ctx, click } = flatWorld();
    click(3, 3); click(8, 10);
    tool.onPointerDown(cell({ x: 15, y: 5 }), point({ x: 15, y: 5 }), ctx);
    tool.onPointerCancel(ctx);
    expect(tool.hasPending(ctx)).toBe(true);
    click(8, 10);
    expect(getCurveSession()?.anchors).toEqual([{ x: 3, y: 3 }, { x: 8, y: 10 }]);
  });

  it.each(['shape', 'surface', 'map'] as const)('abandons pending anchors on a %s change', change => {
    const { state, tool, ctx, click } = flatWorld();
    const baseline = cloneGridState(state);
    click(3, 3); click(8, 10);
    if (change === 'shape') arm(ctx, { eraserShape: 'line' });
    else if (change === 'surface') arm(ctx, { contentType: 'water' });
    else ctx.state = cloneGridState(state);
    expect(tool.hasPending(ctx)).toBe(false);
    expect(state.cells).toEqual(baseline.cells);
  });

  it('requires two clicks within the finishing interval', () => {
    const clock = vi.spyOn(performance, 'now');
    try {
      const { click, executor } = flatWorld();
      clock.mockReturnValue(0); click(3, 3);
      clock.mockReturnValue(500); click(12, 10);
      clock.mockReturnValue(1000); click(12, 10);
      expect(executor.historyDepth()).toBe(0);
      clock.mockReturnValue(1250); click(12, 10);
      expect(getCurveSession()?.anchors).toHaveLength(2);
    } finally { clock.mockRestore(); }
  });
});

describe('curve adjustment transactions', () => {
  it('accepts an entirely empty adjusted path, restores the old erasure, and can return to it', () => {
    const state = makeState(20, 20);
    setTerrain(state, 8, 8, TerrainType.Mountain, 1);
    const { executor, drag } = setup(state);
    const baseline = cloneGridState(state);
    drag([8, 8], [16, 8]);
    expect(state.cells[8]![8]!.terrain).toBeNull();
    const erased = cloneGridState(state);
    moveCurveAnchor(0, 8, 16, true);
    expect(getCurveSession()?.anchors[0]).toMatchObject({ x: 8, y: 16 });
    expect(getCurveSession()?.footprint).toBe(true);
    expect(state.cells).toEqual(baseline.cells);
    expect(executor.historyDepth()).toBe(2);
    moveCurveAnchor(0, 8, 17, true);
    expect(getCurveSession()?.anchors[0]).toMatchObject({ x: 8, y: 17 });
    expect(executor.historyDepth()).toBe(2);
    moveCurveAnchor(0, 8, 8, true);
    expect(state.cells).toEqual(erased.cells);
    executor.undo(); expect(state.cells).toEqual(baseline.cells);
    executor.undo(); expect(state.cells).toEqual(erased.cells);
    executor.undo(); expect(state.cells).toEqual(baseline.cells);
  });

  it('keeps an initially empty curve editable without adding map history', () => {
    const state = makeState(20, 20);
    const { executor, drag } = setup(state);
    drag([3, 3], [12, 10]);
    expect(getCurveSession()?.anchors).toHaveLength(2);
    expect(getCurveSession()?.footprint).toBe(true);
    expect(executor.historyDepth()).toBe(0);
  });

  it.each(['off', 'round', 'rect'] as const)('keeps the previous curve when a %s adjustment would remove high-tier support', mode => {
    const { state, ctx, executor, registry, drag } = flatWorld();
    for (const row of state.cells) for (const cell of row) cell.terrain!.elevation = 1;
    setTerrain(state, 10, 10, TerrainType.Mountain, 4);
    arm(ctx, { autoEdgeCut: mode });
    expect(registry.validatePostStroke(state)).toEqual([]);
    drag([3, 3], [3, 12]);
    const first = cloneGridState(state), anchors = structuredClone(getCurveSession()!.anchors);
    moveCurveAnchor(1, 9, 9, true);
    expect(state.cells).toEqual(first.cells);
    expect(getCurveSession()?.anchors).toEqual(anchors);
    expect(executor.historyDepth()).toBe(1);
    expect(executor.canRedo()).toBe(false);
    expect(registry.validatePostStroke(state)).toEqual([]);
  });

  it('rolls back a refused baseline restoration and resets the handles', () => {
    const { state, ctx, executor, drag } = flatWorld();
    setTerrain(state, 3, 3, TerrainType.Mountain, 3);
    let refuse = false, calls = 0;
    ctx.execute = (command: Command) => {
      if (refuse && ++calls === 1) return { success: false, errors: [] };
      return executor.execute(command);
    };
    drag([4, 3], [12, 10]);
    const held = cloneGridState(state), anchors = structuredClone(getCurveSession()!.anchors);
    refuse = true;
    moveCurveAnchor(1, 12, 6, true);
    expect(calls).toBe(1);
    expect(state.cells).toEqual(held.cells);
    expect(getCurveSession()?.anchors).toEqual(anchors);
    expect(executor.historyDepth()).toBe(1);
    expect(executor.canRedo()).toBe(false);
  });

  it('keeps tangent edits legal and exactly undoable', () => {
    const { state, ctx, executor, registry, drag } = flatWorld();
    arm(ctx, { autoEdgeCut: 'round' });
    drag([3, 3], [15, 10]);
    const first = cloneGridState(state);
    setCurveHandle(0, 'out', 2, 5, { commit: true, mirror: true });
    expect(registry.validatePostStroke(state)).toEqual([]);
    const adjusted = cloneGridState(state);
    expect(adjusted.cells).not.toEqual(first.cells);
    executor.undo(); expect(state.cells).toEqual(first.cells);
    executor.redo(); expect(state.cells).toEqual(adjusted.cells);
  });
});

function world(shape: EraserShape, width = 1, elevation = 1) {
  const state = makeState(24, 24);
  for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) setTerrain(state, x, y, TerrainType.Mountain, elevation);
  const executor = makeExecutor(state);
  const ctx = makeToolCtx(state, executor, width, { eraserShape: shape });
  const tool = new EraserTool();
  const drag = (x1 = 4, y1 = 8, x2 = 16, y2 = 8) => {
    tool.onPointerDown(cell({ x: x1, y: y1 }), point({ x: 0, y: 0 }), ctx);
    tool.onPointerMove(cell({ x: x2, y: y2 }), point({ x: 0, y: 0 }), ctx);
    tool.onPointerUp(cell({ x: x2, y: y2 }), point({ x: 0, y: 0 }), ctx);
    if (shape === 'curve') {
      const end = { x: x2, y: y2 };
      for (let i = 0; i < 2; i++) { tool.onPointerDown(cell(end), point(end), ctx); tool.onPointerUp(cell(end), point(end), ctx); }
    }
  };
  const height = (x: number, y: number) => state.cells[y]![x]!.terrain?.elevation ?? 0;
  return { state, executor, ctx, tool, drag, height };
}

describe('eraser paths', () => {
  it('erases a line with the selected width in one undoable stroke', () => {
    const { state, executor, drag, height } = world('line', 3);
    const before = mapFingerprint(state);
    drag();
    expect(height(10, 7)).toBe(0);
    expect(height(10, 9)).toBe(0);
    expect(height(10, 6)).toBe(1);
    const after = mapFingerprint(state);
    expect(executor.historyDepth()).toBe(1);
    executor.undo(); expect(mapFingerprint(state)).toBe(before);
    executor.redo(); expect(mapFingerprint(state)).toBe(after);
  });

  it('connects sparse freehand samples and lowers overlapping cells once', () => {
    const { tool, ctx, height } = world('free', 1, 2);
    tool.onPointerDown(cell({ x: 4, y: 8 }), point({ x: 0, y: 0 }), ctx);
    tool.onPointerMove(cell({ x: 16, y: 8 }), point({ x: 0, y: 0 }), ctx);
    tool.onPointerUp(cell({ x: 4, y: 8 }), point({ x: 0, y: 0 }), ctx);
    for (let x = 4; x <= 16; x++) expect(height(x, 8)).toBe(1);
  });

  it('rolls back an interrupted freehand gesture', () => {
    const { tool, ctx, state, executor } = world('free');
    const before = mapFingerprint(state);
    tool.onPointerDown(cell({ x: 4, y: 8 }), point({ x: 0, y: 0 }), ctx);
    tool.onPointerMove(cell({ x: 16, y: 8 }), point({ x: 0, y: 0 }), ctx);
    tool.onPointerCancel(ctx);
    expect(mapFingerprint(state)).toBe(before);
    expect(executor.historyDepth()).toBe(0);
  });

  it.each(['line', 'curve'] as const)('%s respects hidden layers and the selected surface', shape => {
    const { state, ctx, drag } = world(shape);
    const before = mapFingerprint(state);
    arm(ctx, { layerVisibility: { 1: false } }); drag();
    expect(mapFingerprint(state)).toBe(before);
    if (shape === 'curve') expect(getCurveSession()?.footprint).toBe(true);
    __resetCurveSession();
    arm(ctx, { layerVisibility: {} }); arm(ctx, { contentType: 'water' }); drag();
    expect(mapFingerprint(state)).toBe(before);
    if (shape === 'curve') expect(getCurveSession()?.footprint).toBe(true);
  });
});

describe('curve eraser adjustment', () => {
  it('closes the session when layer locks change', () => {
    const { state, executor, drag } = world('curve', 1, 2);
    drag();
    state.lockedLayers.add(2);
    const before = mapFingerprint(state), history = executor.historyDepth();
    moveCurveAnchor(1, 16, 16, true);
    expect(mapFingerprint(state)).toBe(before);
    expect(executor.historyDepth()).toBe(history);
    expect(getCurveSession()).toBeNull();
  });

  it('closes the session without restoring hidden terrain when visibility changes', () => {
    const { state, executor, ctx, drag } = world('curve');
    const visibility: Record<number, boolean> = {};
    arm(ctx, { layerVisibility: visibility });
    drag();
    const before = mapFingerprint(state), history = executor.historyDepth();
    visibility[1] = false;
    moveCurveAnchor(1, 16, 16, true);
    expect(mapFingerprint(state)).toBe(before);
    expect(executor.historyDepth()).toBe(history);
    expect(getCurveSession()).toBeNull();
  });

  it('restores erased paving with its original object identity', () => {
    const { state, ctx, drag } = world('curve');
    arm(ctx, { contentType: 'road' });
    placeTileCell({ x: 14, y: 8 }, ctx, new Set());
    const original = [...state.objects.values()].map(obj => structuredClone(obj));
    expect(original).toHaveLength(1);
    placeTileCell({ x: 16, y: 16 }, ctx, new Set());
    drag();
    expect(state.objects.has(original[0]!.id)).toBe(false);
    moveCurveAnchor(1, 16, 16, true);
    expect(state.objects.get(original[0]!.id)).toEqual(original[0]);
    expect(state.objects.size).toBe(1);
  });

  it('closes the session after an unrelated map change', () => {
    const { state, drag } = world('curve');
    drag();
    setTerrain(state, 22, 22, TerrainType.Water, 1);
    bumpCellsVersion(state); // as every command that writes cells does
    const before = mapFingerprint(state);
    moveCurveAnchor(1, 16, 16, true);
    expect(getCurveSession()).toBeNull();
    expect(mapFingerprint(state)).toBe(before);
  });
});

const exec = (state: GridState) => makeExecutor(state);
const m = (x: number, y: number): MacroCoord => ({ x, y });

/** A flat field of layer-1 mountain, so every cell is erasable and nothing is refused for support. */
function field(w = 16, h = 16): GridState {
  const state = makeState(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) setTerrain(state, x, y, TerrainType.Mountain, 1);
  return state;
}

const cleared = (state: GridState): number => {
  let n = 0;
  for (const row of state.cells) for (const cell of row) if (!cell?.terrain) n++;
  return n;
};

/** Drive one gesture: press at `from`, drag to `to`, release. */
function dragShape(state: GridState, shape: 'free' | 'rect' | 'circle', from: MacroCoord, to: MacroCoord, constrain = false) {
  const ctx = makeToolCtx(state, exec(state), 1, { eraserShape: shape, modifiers: { constrain, multiSelect: false } });
  const eraser = new EraserTool();
  eraser.onPointerDown(cell(from), point(from), ctx);
  eraser.onPointerMove(cell(to), point(to), ctx);
  eraser.onPointerUp(cell(to), point(to), ctx);
}

describe('EraserTool: batch shapes', () => {
  it('takes back the whole rectangle a drag encloses', () => {
    const state = field();
    dragShape(state, 'rect', m(3, 3), m(7, 6));
    expect(cleared(state)).toBe(5 * 4); // inclusive of both corners
    expect(state.cells[3]![3]!.terrain).toBeNull();
    expect(state.cells[6]![7]!.terrain).toBeNull();
    expect(state.cells[2]![3]!.terrain).not.toBeNull(); // outside
  });

  it('takes back a circle, and nothing outside it', () => {
    const state = field();
    dragShape(state, 'circle', m(8, 8), m(11, 11));
    const n = cleared(state);
    expect(n).toBeGreaterThan(0);
    expect(state.cells[8]![8]!.terrain).toBeNull();  // the centre
    expect(state.cells[8]![12]!.terrain).not.toBeNull(); // past the radius on the axis
    // A disc, not the square it was dragged out of: its corner cell survives.
    expect(state.cells[11]![11]!.terrain).not.toBeNull();
    expect(n).toBeLessThan(7 * 7);
  });

  it('is not committed until the release, so a drag can still be re-aimed', () => {
    const state = field();
    const ctx = makeToolCtx(state, exec(state), 1, { eraserShape: 'rect' });
    const eraser = new EraserTool();
    eraser.onPointerDown(cell(m(3, 3)), point(m(3, 3)), ctx);
    eraser.onPointerMove(cell(m(9, 9)), point(m(9, 9)), ctx);
    expect(cleared(state)).toBe(0); // still only a ghost
    eraser.onPointerUp(cell(m(5, 5)), point(m(5, 5)), ctx);
    expect(cleared(state)).toBe(3 * 3); // the release decides, not the travel
  });

  it('Shift squares a rectangle off, exactly as it does for the brush', () => {
    const state = field();
    dragShape(state, 'rect', m(2, 2), m(8, 4), true);
    // The longer leg wins: a 7x7 square, not the 7x3 the pointer described.
    expect(cleared(state)).toBe(7 * 7);
    expect(state.cells[8]![8]!.terrain).toBeNull();
  });

  it('the dab is untouched: it erases as it travels, under the brush', () => {
    const state = field();
    const ctx = makeToolCtx(state, exec(state), 1, { eraserShape: 'free' });
    const eraser = new EraserTool();
    eraser.onPointerDown(cell(m(4, 4)), point(m(4, 4)), ctx);
    expect(cleared(state)).toBe(1); // taken on the press, not held for the release
    eraser.onPointerMove(cell(m(5, 4)), point(m(5, 4)), ctx);
    expect(cleared(state)).toBe(2);
    eraser.onPointerUp(cell(m(5, 4)), point(m(5, 4)), ctx);
    expect(cleared(state)).toBe(2);
  });

  it('a whole shape is ONE undo step', () => {
    const state = field();
    const e = exec(state);
    const ctx = makeToolCtx(state, e, 1, { eraserShape: 'rect' });
    const before = e.historyDepth();
    const eraser = new EraserTool();
    eraser.onPointerDown(cell(m(3, 3)), point(m(3, 3)), ctx);
    eraser.onPointerMove(cell(m(6, 6)), point(m(6, 6)), ctx);
    eraser.onPointerUp(cell(m(6, 6)), point(m(6, 6)), ctx);
    expect(cleared(state)).toBe(16);
    expect(e.historyDepth()).toBe(before + 1);
  });
});
