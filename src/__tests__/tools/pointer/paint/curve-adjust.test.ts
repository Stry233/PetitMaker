/**
 * The curve's adjust phase: after it is drawn the anchors stay, and moving one re-lays the curve.
 * A tweak produces the curve that would have been drawn at those anchors (restore, then relay): a
 * mountain curve stacks on what is under it, so the old path's cells go back to what they held.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { DrawingTool } from '../../../../tools/pointer/paint/drawing-tool';
import { EraserTool } from '../../../../tools/pointer/paint/eraser';
import {
  __resetCurveSession, curveArmingKey, getCurveSession, isCurveSessionOpen, moveCurveAnchor, setCurveHandle,
} from '../../../_support/curve-session';
import { CommandType, TerrainType, type GridState, type MacroCoord } from '../../../../core/model/types';
import { type AutoEdgeCut } from '../../../../state/editing/vocabulary';
import { CellZone } from '../../../../core/game/zones';
import { makeState, makeExecutor } from '../../../_support/map-state';
import { makeToolCtx, arm } from '../../../_support/tool-ctx';
import { categoryOf, getRoadMaterials } from '../../../../state/catalog/catalog';
import { setToastPresenter } from '../../../../platform/channels/toast-bus';
import { cell, point } from '../../../_support/grid';
import { ItemCategory } from '../../../../config/catalog/categories';

const MICRO = { x: 0, y: 0 };

function world(autoEdgeCut: AutoEdgeCut = 'off') {
  const state = makeState(40, 40);
  const executor = makeExecutor(state);
  const ctx = makeToolCtx(state, executor, 1, { autoEdgeCut });
  const tool = new DrawingTool();
  arm(ctx, { shape: 'curve', contentType: 'mountain' });
  tool.onActivate(ctx);
  return { state, executor, ctx, tool };
}

function click(tool: DrawingTool, ctx: ReturnType<typeof makeToolCtx>, c: MacroCoord) {
  tool.onPointerDown(cell(c), point(MICRO), ctx);
  tool.onPointerUp(cell(c), point(MICRO), ctx);
}

/** Draw a curve through these anchors and finish it. */
function draw(tool: DrawingTool, ctx: ReturnType<typeof makeToolCtx>, anchors: MacroCoord[]) {
  for (const a of anchors) click(tool, ctx, a);
  click(tool, ctx, anchors[anchors.length - 1]!); // double-click finishes
}

const isMountain = (state: ReturnType<typeof makeState>, x: number, y: number) =>
  state.cells[y]?.[x]?.terrain?.type === TerrainType.Mountain;
const painted = (state: ReturnType<typeof makeState>) =>
  state.cells.flat().filter((c) => c?.terrain?.type === TerrainType.Mountain).length;

afterEach(() => {
  __resetCurveSession();
});

describe('the session opens', () => {
  it('after the curve is drawn, carrying its anchors', () => {
    const { ctx, tool } = world();
    draw(tool, ctx, [{ x: 4, y: 4 }, { x: 12, y: 10 }, { x: 20, y: 4 }]);
    const s = getCurveSession();
    expect(s).not.toBeNull();
    expect(s!.anchors.map((a) => [a.x, a.y])).toEqual([[4, 4], [12, 10], [20, 4]]);
  });

  it('not while the curve is still being drawn', () => {
    // The handles would sit under the cursor, in the way of the next click.
    const { ctx, tool } = world();
    click(tool, ctx, { x: 4, y: 4 });
    click(tool, ctx, { x: 12, y: 10 });
    expect(isCurveSessionOpen()).toBe(false);
  });

  it('[EDIT-37] and closes on a click elsewhere, which does nothing but dismiss', () => {
    const { state, ctx, tool } = world();
    draw(tool, ctx, [{ x: 4, y: 4 }, { x: 12, y: 10 }]);
    const after = painted(state);
    click(tool, ctx, { x: 30, y: 30 });
    expect(isCurveSessionOpen()).toBe(false);
    expect(painted(state), 'the dismissing click is not a new anchor').toBe(after);
  });
});

describe('moving an anchor', () => {
  it('[EDIT-37] re-lays the curve through the new position and clears the old path', () => {
    const { state, ctx, tool } = world();
    draw(tool, ctx, [{ x: 4, y: 10 }, { x: 12, y: 10 }, { x: 20, y: 10 }]);
    expect(isMountain(state, 12, 10)).toBe(true);
    moveCurveAnchor(1, 12, 20, true);
    expect(isMountain(state, 12, 20), 'the new position').toBe(true);
    expect(isMountain(state, 12, 10), 'the old one').toBe(false);
  });

  it('[EDIT-37] does not stack the mountain twice where the paths overlap', () => {
    const { state, ctx, tool } = world();
    draw(tool, ctx, [{ x: 4, y: 10 }, { x: 12, y: 10 }, { x: 20, y: 10 }]);
    const endElev = state.cells[10]?.[4]?.terrain?.elevation;
    moveCurveAnchor(1, 12, 14, true);
    expect(state.cells[10]?.[4]?.terrain?.elevation, 'an endpoint both paths cover').toBe(endElev);
  });

  it('[EDIT-37] restores what a cell held BEFORE the curve, not bare ground', () => {
    const { state, ctx, tool } = world();
    // Lay a mountain shelf first with a separate straight curve, then draw over part of it.
    draw(tool, ctx, [{ x: 2, y: 6 }, { x: 30, y: 6 }]);
    click(tool, ctx, { x: 35, y: 35 });  // dismiss, so this shelf is finished terrain
    const shelf = state.cells[6]?.[15]?.terrain?.elevation;
    expect(shelf).toBeGreaterThan(0);

    draw(tool, ctx, [{ x: 15, y: 2 }, { x: 15, y: 12 }]);   // crosses the shelf at (15,6)
    moveCurveAnchor(0, 25, 2, true);                         // swing it off the crossing
    expect(state.cells[6]?.[15]?.terrain?.elevation, 'the shelf survives').toBe(shelf);
  });

  it('previews without touching the map until the drag ends', () => {
    const { state, ctx, tool } = world();
    draw(tool, ctx, [{ x: 4, y: 10 }, { x: 12, y: 10 }]);
    const before = painted(state);
    moveCurveAnchor(1, 12, 20, false);   // mid-drag
    expect(painted(state)).toBe(before);
    expect(getCurveSession()!.anchors[1]).toMatchObject({ x: 12, y: 20 });
  });
});

describe('direction handles', () => {
  it('[EDIT-37] bend the curve without moving the anchor', () => {
    const { state, ctx, tool } = world();
    draw(tool, ctx, [{ x: 4, y: 10 }, { x: 12, y: 10 }, { x: 20, y: 10 }]);
    const straight = painted(state);
    setCurveHandle(1, 'out', 0, 5, { commit: true, mirror: true });
    expect(isMountain(state, 12, 10), 'the anchor itself is unmoved').toBe(true);
    expect(painted(state)).not.toBe(straight);
  });
});

describe('history', () => {
  it('[EDIT-37] gives each tweak its own undo step, back to the curve as first drawn', () => {
    const { state, executor, ctx, tool } = world();
    draw(tool, ctx, [{ x: 4, y: 10 }, { x: 12, y: 10 }, { x: 20, y: 10 }]);
    const afterDraw = executor.historyDepth();
    moveCurveAnchor(1, 12, 16, true);
    const afterFirst = executor.historyDepth();
    expect(afterFirst).toBeGreaterThan(afterDraw);
    moveCurveAnchor(1, 12, 22, true);
    expect(executor.historyDepth()).toBeGreaterThan(afterFirst);
    expect(isMountain(state, 12, 22)).toBe(true);

    executor.undo();                       // back to the first tweak
    expect(isMountain(state, 12, 16)).toBe(true);
    expect(isMountain(state, 12, 22)).toBe(false);
    executor.undo();                       // back to the curve as drawn
    expect(isMountain(state, 12, 10)).toBe(true);
  });

  it('redoes a tweak that was undone', () => {
    const { state, executor, ctx, tool } = world();
    draw(tool, ctx, [{ x: 4, y: 10 }, { x: 12, y: 10 }, { x: 20, y: 10 }]);
    moveCurveAnchor(1, 12, 18, true);
    executor.undo();
    expect(isMountain(state, 12, 18)).toBe(false);
    executor.redo();
    expect(isMountain(state, 12, 18)).toBe(true);
  });

  it('undoing every step leaves the map as it started', () => {
    const { state, executor, ctx, tool } = world();
    draw(tool, ctx, [{ x: 4, y: 10 }, { x: 12, y: 10 }, { x: 20, y: 10 }]);
    moveCurveAnchor(1, 12, 16, true);
    setCurveHandle(0, 'out', 3, 3, { commit: true, mirror: true });
    while (executor.historyDepth() > 0) executor.undo();
    expect(painted(state)).toBe(0);
  });
});

describe('escape', () => {
  it('[EDIT-37] puts the handles away without undoing the curve', () => {
    // The curve is real terrain by the time the handles are up; Escape dismisses them, it is not
    // an undo. Same outcome as clicking off the curve.
    const { state, ctx, tool } = world();
    draw(tool, ctx, [{ x: 4, y: 10 }, { x: 12, y: 10 }]);
    const laid = painted(state);
    expect(tool.cancelPending(ctx)).toBe(true);
    expect(isCurveSessionOpen()).toBe(false);
    expect(painted(state)).toBe(laid);
  });

  it('[EDIT-36] still abandons a curve that is only part-drawn, painting nothing', () => {
    const { state, ctx, tool } = world();
    click(tool, ctx, { x: 4, y: 10 });
    click(tool, ctx, { x: 12, y: 10 });
    expect(tool.cancelPending(ctx)).toBe(true);
    expect(painted(state)).toBe(0);
  });

  it('reports nothing pending when there is neither', () => {
    const { ctx, tool } = world();
    expect(tool.cancelPending(ctx)).toBe(false);
  });
});

describe('switching away', () => {
  /** Whether the open session is still bound to what `ctx` has armed (the session's wiring closes it
   *  the moment it is not). */
  const bound = (ctx: { arming: Parameters<typeof curveArmingKey>[0] }): boolean =>
    getCurveSession()?.armingKey === curveArmingKey(ctx.arming);

  it('puts the handles away when the shape mode changes', () => {
    // A tweak repaints through the arming the curve was drawn with, so handles surviving a mode
    // change would answer to a bar that no longer shows that curve.
    const { ctx, tool } = world();
    draw(tool, ctx, [{ x: 4, y: 10 }, { x: 12, y: 10 }]);
    expect(isCurveSessionOpen()).toBe(true);
    expect(bound(ctx)).toBe(true);
    arm(ctx, { shape: 'free' });
    expect(bound(ctx)).toBe(false);
  });

  it('and when the painted surface changes', () => {
    const { ctx, tool } = world();
    draw(tool, ctx, [{ x: 4, y: 10 }, { x: 12, y: 10 }]);
    arm(ctx, { contentType: 'water' });
    expect(bound(ctx)).toBe(false);
  });

  it('but not when the same value is written again, or the brush size or thickness moves', () => {
    const { ctx, tool } = world();
    draw(tool, ctx, [{ x: 4, y: 10 }, { x: 12, y: 10 }]);
    arm(ctx, { shape: 'curve', contentType: 'mountain', brushSize: 3, terrainThickness: 2 });
    expect(bound(ctx)).toBe(true);
  });
});

describe('a tweak the rules refuse', () => {
  /** A water curve well inside the map is legal at ground level; one that reaches the edge is not,
   *  because an off-map neighbour counts as a drop and V-WTR-02 wants that face capped. */
  function waterWorld() {
    const w = world();
    arm(w.ctx, { contentType: 'water' });
    return w;
  }
  const water = (state: ReturnType<typeof makeState>) =>
    state.cells.flat().filter((c) => c?.terrain?.type === TerrainType.Water).length;

  it('[EDIT-38] reverts the map AND the anchors, rather than leaving handles on a curve that is gone', () => {
    // `commitStroke` stops reverting once the state is legal, which can leave the restore standing
    // and the new curve gone; the handles must not describe a curve the map lacks.
    const { state, ctx, tool } = waterWorld();
    draw(tool, ctx, [{ x: 10, y: 20 }, { x: 20, y: 20 }]);
    const laid = water(state);
    expect(laid).toBeGreaterThan(0);
    const before = getCurveSession()!.anchors.map((a) => ({ x: a.x, y: a.y }));

    moveCurveAnchor(0, 0, 20, true);             // reaches the map edge: uncapped water

    expect(getCurveSession()!.anchors.map((a) => ({ x: a.x, y: a.y })), 'anchors').toEqual(before);
    expect(water(state), 'the curve that was there').toBe(laid);
    expect(state.cells[20]?.[10]?.terrain?.type).toBe(TerrainType.Water);
  });

  it('leaves the session usable after a refusal', () => {
    const { state, ctx, tool } = waterWorld();
    draw(tool, ctx, [{ x: 10, y: 20 }, { x: 20, y: 20 }]);
    moveCurveAnchor(0, 0, 20, true);
    expect(isCurveSessionOpen()).toBe(true);
    moveCurveAnchor(0, 12, 24, true);            // a legal one still works
    expect(getCurveSession()!.anchors[0]).toMatchObject({ x: 12, y: 24 });
    expect(state.cells[24]?.[12]?.terrain?.type).toBe(TerrainType.Water);
  });

  it('[EDIT-38] does not leave a dead entry in history for a refused tweak', () => {
    const { executor, ctx, tool } = waterWorld();
    draw(tool, ctx, [{ x: 10, y: 20 }, { x: 20, y: 20 }]);
    const depth = executor.historyDepth();
    moveCurveAnchor(0, 0, 20, true);
    expect(executor.historyDepth()).toBe(depth);
  });

  it('[EDIT-38] reverts a tweak that could lay nothing at all', () => {
    // The other failure: every command refused pre-command, so the stroke removes the standing curve
    // and lays no new one. No post-stroke violation is reported for that, only an empty result.
    const { state, ctx, tool } = world();
    draw(tool, ctx, [{ x: 6, y: 6 }, { x: 10, y: 6 }]);
    // Dragging one anchor off the map is a legal partial tweak (the in-bounds part is laid, the
    // same as drawing over the edge), so the revert must not fire for it.
    moveCurveAnchor(0, 200, 200, true);
    const partial = painted(state);
    expect(partial).toBeGreaterThan(0);
    const anchors = getCurveSession()!.anchors.map((a) => ({ x: a.x, y: a.y }));

    moveCurveAnchor(1, 240, 200, true);          // now the whole path is off the map
    expect(painted(state), 'the partial curve is still there').toBe(partial);
    expect(getCurveSession()!.anchors.map((a) => ({ x: a.x, y: a.y }))).toEqual(anchors);
  });
});

describe('tile curves', () => {
  function tileWorld() {
    const w = world();
    arm(w.ctx, { contentType: 'road' });
    return w;
  }
  const roads = (state: ReturnType<typeof makeState>) => [...state.objects.values()]
    .filter((o) => categoryOf(o) === ItemCategory.Road);

  it('adjust the same way terrain does', () => {
    const { state, ctx, tool } = tileWorld();
    draw(tool, ctx, [{ x: 4, y: 10 }, { x: 12, y: 10 }, { x: 20, y: 10 }]);
    expect(roads(state).length).toBeGreaterThan(0);
    const laid = roads(state).length;
    moveCurveAnchor(1, 12, 18, true);
    const at = (x: number, y: number) => roads(state).some((o) => o.position.x === x && o.position.y === y);
    expect(at(12, 18), 'the new position').toBe(true);
    expect(at(12, 10), 'the old one').toBe(false);
    expect(roads(state).length).toBeGreaterThan(laid * 0.5);
  });

  it('put back a road the curve paved over, rather than leaving bare ground', () => {
    // The baseline records coatings as well as terrain.
    const { state, ctx, tool } = tileWorld();
    draw(tool, ctx, [{ x: 2, y: 6 }, { x: 30, y: 6 }]);
    click(tool, ctx, { x: 35, y: 35 });                     // finish that road
    const before = roads(state).length;
    draw(tool, ctx, [{ x: 15, y: 2 }, { x: 15, y: 12 }]);   // cross it
    moveCurveAnchor(0, 25, 2, true);                        // swing the crossing away
    const stillThere = roads(state).some((o) => o.position.x === 15 && o.position.y === 6);
    expect(stillThere, 'the road that was paved over').toBe(true);
    expect(roads(state).length).toBeGreaterThanOrEqual(before);
  });

  it('undo a tile tweak step by step, back to an empty map', () => {
    const { state, executor, ctx, tool } = tileWorld();
    draw(tool, ctx, [{ x: 4, y: 10 }, { x: 14, y: 10 }]);
    moveCurveAnchor(1, 14, 18, true);
    while (executor.historyDepth() > 0) executor.undo();
    expect(roads(state)).toHaveLength(0);
  });
});

describe('a path that clips ground it may not build on', () => {
  /** A map with a strip of sea straight down the middle. */
  function zonedWorld() {
    const w = world();
    for (let y = 0; y < 40; y++) {
      for (let x = 18; x <= 22; x++) {
        w.state.template.zones[y]![x] = CellZone.Void;
        w.state.cells[y]![x]!.zone = CellZone.Void;
      }
    }
    return w;
  }

  it('lays the part it can, instead of nothing at all', () => {
    // One command per elevation is refused whole if any cell is, so a clipping path retries per cell.
    const { state, ctx, tool } = zonedWorld();
    draw(tool, ctx, [{ x: 10, y: 20 }, { x: 30, y: 20 }]);
    expect(painted(state)).toBeGreaterThan(0);
    expect(isMountain(state, 10, 20), 'the near side').toBe(true);
    expect(isMountain(state, 30, 20), 'the far side').toBe(true);
    expect(isMountain(state, 20, 20), 'the sea it crosses').toBe(false);
  });

  it('keeps the handles, because the curve IS on the map', () => {
    const { ctx, tool } = zonedWorld();
    draw(tool, ctx, [{ x: 10, y: 20 }, { x: 30, y: 20 }]);
    expect(isCurveSessionOpen()).toBe(true);
  });

  it('adjusts across the strip without clearing the curve', () => {
    const { state, ctx, tool } = zonedWorld();
    draw(tool, ctx, [{ x: 10, y: 20 }, { x: 30, y: 20 }]);
    moveCurveAnchor(1, 30, 28, true);
    expect(painted(state), 'still a curve').toBeGreaterThan(0);
    expect(isMountain(state, 30, 28), 'the moved anchor').toBe(true);
    expect(isMountain(state, 20, 20), 'never the sea').toBe(false);
    expect(getCurveSession()!.anchors[1], 'the anchors followed').toMatchObject({ x: 30, y: 28 });
  });

  it('clears the OLD curve when adjusting, even where it crossed the sea', () => {
    // The baseline includes the forbidden cells the curve asked for, and one of those refuses a
    // batched restore whole, leaving both curves standing; the restore therefore splits per cell.
    const { state, ctx, tool } = zonedWorld();
    draw(tool, ctx, [{ x: 10, y: 20 }, { x: 30, y: 20 }]);
    const laid = painted(state);
    moveCurveAnchor(0, 10, 30, true);
    expect(isMountain(state, 10, 20), 'where the old curve started').toBe(false);
    expect(isMountain(state, 10, 30), 'where it starts now').toBe(true);
    expect(painted(state)).toBeLessThan(laid * 1.6);
  });

  it('does not strip a road it cannot replace', () => {
    // The tile brush removes the coating under it before laying its own. If the placement is then
    // refused, the removal has already deleted a road nothing is going to put back.
    const { state, ctx, tool } = zonedWorld();
    arm(ctx, { contentType: 'road' });
    draw(tool, ctx, [{ x: 8, y: 20 }, { x: 16, y: 20 }]);
    click(tool, ctx, { x: 8, y: 34 });                 // dismiss
    const roads = () => [...state.objects.values()].filter((o) => categoryOf(o) === ItemCategory.Road);
    const before = roads().length;
    expect(before).toBeGreaterThan(0);

    // A second tile curve that runs over the first and on into the sea.
    draw(tool, ctx, [{ x: 12, y: 20 }, { x: 26, y: 20 }]);
    const paved = roads().some((o) => o.position.x >= 18 && o.position.x <= 22);
    expect(paved, 'nothing paved in the sea').toBe(false);
    expect(roads().length, 'the road that was there survives').toBeGreaterThanOrEqual(before);
  });
});


describe('with auto edge-trim on', () => {
  /** Every cell holding terrain, path or not. Auto-trim can materialise a Γ patch beside the
   *  stroke, and a patch is a real cell that reads as standable surface. */
  const terrainCells = (state: ReturnType<typeof makeState>) =>
    state.cells.flat().filter((c) => c?.terrain).length;

  it('leaves nothing behind on the old path, however far the curve is dragged', () => {
    // The trim pass sweeps the stroke and its 8-neighbour border, so a tweak must restore the border
    // patches as well as the path, or dragging back and forth piles them into a ridge.
    const { state, ctx, tool } = world('round');
    draw(tool, ctx, [{ x: 6, y: 6 }, { x: 14, y: 14 }, { x: 22, y: 6 }]);
    const first = terrainCells(state);
    for (const y of [20, 8, 24, 6, 18]) moveCurveAnchor(1, 14, y, true);
    moveCurveAnchor(1, 14, 14, true);
    expect(terrainCells(state), 'back at the original anchors, back to the original map').toBe(first);
  });

  it('does not let a leftover patch refuse the curve its own ground', () => {
    // A Γ patch left standing reads through the surface as its base, which would make the
    // 3x3-support rule turn down cells that are perfectly buildable.
    const { state, ctx, tool } = world('round');
    draw(tool, ctx, [{ x: 6, y: 10 }, { x: 14, y: 16 }, { x: 22, y: 10 }]);
    const fresh = painted(state);
    for (const y of [22, 12, 26]) moveCurveAnchor(1, 14, y, true);
    moveCurveAnchor(1, 14, 16, true);
    expect(painted(state), 'the same anchors paint the same blocks, however many tweaks got here')
      .toBe(fresh);
  });

  it('keeps a corner the user cut by hand beside the curve', () => {
    const { state, ctx, tool } = world('round');
    // A block off the path, with a corner rounded manually.
    ctx.execute({
      type: CommandType.PaintTerrain,       cells: [{ x: 30, y: 30 }], terrainType: TerrainType.Mountain, elevation: 1,
    });
    ctx.execute({
      type: CommandType.TrimCorners, x: 30, y: 30, layer: 'terrain',
      afterCorners: ['fan', 'square', 'square', 'square'],
    });
    draw(tool, ctx, [{ x: 28, y: 30 }, { x: 32, y: 34 }]);
    moveCurveAnchor(1, 34, 36, true);
    expect(state.cells[30]?.[30]?.terrain?.corners?.[0]).toBe('fan');
  });
});

/**
 * Restore fidelity: whatever the map held under the curve, an adjusted curve leaves exactly the map
 * a curve drawn at the new anchors would have left, and moving an anchor away and back returns the
 * map as first drawn. Maps compare by content; object ids are minted per placement and are left out.
 */
type Executor = ReturnType<typeof makeExecutor>;
type Content = 'mountain' | 'water' | 'road';
interface Scenario { name: string; content: Content; trim: 'off' | 'round'; eraser?: boolean; setup(ex: Executor): void }

const road = getRoadMaterials();
const block = (x0: number, y0: number, x1: number, y1: number): MacroCoord[] => {
  const out: MacroCoord[] = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out.push({ x, y });
  return out;
};
const paint = (ex: Executor, cells: MacroCoord[], elevation: number): void => {
  ex.execute({ type: CommandType.PaintTerrain, cells, terrainType: TerrainType.Mountain, elevation });
};
const lay = (ex: Executor, id: string, catalogId: string, x: number, y: number): void => {
  ex.execute({ type: CommandType.PlaceObject, object: { id, catalogId, position: { x, y }, rotation: 0, elevation: 0 } });
};

const SCENARIOS: Scenario[] = [
  { name: 'a mountain curve beside a raised block with a hand cut', content: 'mountain', trim: 'round', setup: (ex) => {
    paint(ex, block(10, 12, 12, 14), 1);
    ex.execute({ type: CommandType.TrimCorners, x: 11, y: 12, layer: 'terrain', afterCorners: ['square', 'fan', 'square', 'square'] });
  } },
  { name: 'a mountain curve crossing a laid road', content: 'mountain', trim: 'round', setup: (ex) => {
    for (let y = 5; y < 20; y++) lay(ex, `r${y}`, road[0]!.id, 12, y);
  } },
  { name: 'a tile curve over another road material', content: 'road', trim: 'round', setup: (ex) => {
    for (let x = 4; x < 22; x++) lay(ex, `r${x}`, road[1]!.id, x, 8);
  } },
  { name: 'a water curve across a mountain terrace', content: 'water', trim: 'off', setup: (ex) => {
    paint(ex, block(4, 4, 24, 16), 1);
  } },
  { name: 'an eraser curve through a raised plateau', content: 'mountain', trim: 'round', eraser: true, setup: (ex) => {
    paint(ex, block(4, 4, 24, 16), 1);
    paint(ex, block(4, 4, 24, 16), 2);
  } },
];

const ANCHORS: MacroCoord[] = [{ x: 6, y: 10 }, { x: 13, y: 6 }, { x: 20, y: 10 }];
const MOVED: MacroCoord = { x: 13, y: 11 };

/** Terrain in raster order, then objects by their own fields, sorted; ids left out. */
function content(s: GridState): string {
  const cells = s.cells.map((row) => row.map((c) => (c.terrain
    ? `${c.terrain.type}:${c.terrain.elevation}:${c.terrain.patchOnly ? 1 : 0}:${c.terrain.patchBase ?? ''}:${(c.terrain.corners ?? []).join('')}`
    : '-')).join('|'));
  const objects = [...s.objects.values()]
    .map((o) => `${o.catalogId}/${o.position.x},${o.position.y}/${o.rotation}/${o.elevation}/${(o.corners ?? []).join('')}`)
    .sort();
  return [...cells, '#', ...objects].join('\n');
}

/** A world with the scenario laid and a curve drawn through `anchors`, its adjust session open. */
function drawn(sc: Scenario, anchors: MacroCoord[]): GridState {
  __resetCurveSession();
  const state = makeState(28, 24);
  const ex = makeExecutor(state);
  sc.setup(ex);
  const ctx = makeToolCtx(state, ex, 2, { autoEdgeCut: sc.trim, contentType: sc.content, tileMaterial: road[0]!.id, eraserShape: 'curve' });
  const tool = sc.eraser ? new EraserTool() : new DrawingTool();
  if (tool instanceof DrawingTool) {
    arm(ctx, { shape: 'curve', contentType: sc.content });
  }
  tool.onActivate(ctx);
  const click = (c: MacroCoord): void => {
    tool.onPointerDown(cell(c), point({ x: 0, y: 0 }), ctx);
    tool.onPointerUp(cell(c), point({ x: 0, y: 0 }), ctx);
  };
  for (const a of anchors) click(a);
  click(anchors[anchors.length - 1]!);
  expect(getCurveSession(), 'the adjust session opens').not.toBeNull();
  return state;
}

type Check = 'same anchors' | 'moved' | 'away and back';

const CHECKS: Record<Check, { title: string; run(sc: Scenario): void }> = {
  'same anchors': {
    title: 'a tweak back onto the same anchors leaves the curve as drawn',
    run: (sc) => {
      const state = drawn(sc, ANCHORS);
      const first = content(state);
      moveCurveAnchor(1, ANCHORS[1]!.x, ANCHORS[1]!.y, true);
      expect(content(state)).toBe(first);
    },
  },
  moved: {
    title: 'a moved anchor leaves the map a curve drawn there would have left',
    run: (sc) => {
      const fresh = content(drawn(sc, [ANCHORS[0]!, MOVED, ANCHORS[2]!]));
      const state = drawn(sc, ANCHORS);
      moveCurveAnchor(1, MOVED.x, MOVED.y, true);
      expect(content(state)).toBe(fresh);
    },
  },
  'away and back': {
    title: 'moving an anchor away and back returns the map as first drawn',
    run: (sc) => {
      const state = drawn(sc, ANCHORS);
      const first = content(state);
      moveCurveAnchor(1, MOVED.x, MOVED.y, true);
      moveCurveAnchor(1, ANCHORS[1]!.x, ANCHORS[1]!.y, true);
      expect(content(state)).toBe(first);
    },
  },
};

setToastPresenter(() => {});

describe('curve adjust restore fidelity', () => {
  for (const sc of SCENARIOS) {
    describe(sc.name, () => {
      for (const { title, run } of Object.values(CHECKS)) {
        it(title, () => run(sc));
      }
    });
  }
});
