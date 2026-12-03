import { describe, it, expect } from 'vitest';
import { makeState, setTerrain, makeExecutor } from '../../_support/map-state';
import { getCatalogByCategory } from '../../../state/catalog';
import { makeCtx, removePlaced, tryDecorate, tryPlace, probePlacement } from '../../../tools/placement/object';
import { crossingEndClearance, crossingEnds } from '../../../tools/placement/crossings';
import { TerrainType } from '../../../core/model/types';
import { networkCells } from '../../../tools/macros/roads/walkable';
import { readRoadStyle } from '../../../tools/macros/roads/road-style';
import { ItemCategory } from '../../../config/catalog/categories';

const floraId = getCatalogByCategory(ItemCategory.Flora)[0]!.id;
const roadId = getCatalogByCategory(ItemCategory.Road)[0]!.id;
/** A one-cell build-menu item, which stands on half cells. */
const HALF_STEP_ID = getCatalogByCategory(ItemCategory.Utility).find((i) => i.width === 1 && i.height === 1)!.id;

function ctxFor(size = 12) {
  const state = makeState(size, size);
  const exec = makeExecutor(state);
  return { state, exec, ctx: makeCtx(state, (c) => exec.execute(c), exec.getRegistry(), 42) };
}

describe('placement/object', () => {
  it('keeps surface prints out of pavement reuse, connectivity and style inference', () => {
    const { state, exec, ctx } = ctxFor();
    const style = readRoadStyle(state);
    expect(tryPlace(ctx, 'print-field-line', 4, 4)).not.toBeNull();
    expect(ctx.roads.size).toBe(0);
    expect(makeCtx(state, c => exec.execute(c), exec.getRegistry(), 42).roads.size).toBe(0);
    expect(networkCells(state, state.template.width, state.template.height).cells.size).toBe(0);
    expect(readRoadStyle(state)).toEqual(style);
    expect(tryPlace(ctx, roadId, 4, 4)).not.toBeNull();
    expect(ctx.roads.size).toBe(1);
    expect(networkCells(state, state.template.width, state.template.height).cells.size).toBe(1);
  });

  it.each([ItemCategory.Bridge, ItemCategory.Ramp])('probes snapped %s geometry without changing the map or history', kind => {
    const { state, exec, ctx } = ctxFor(20), bridge = kind === ItemCategory.Bridge;
    for (let y = 3; y < 18; y++) for (let x = bridge ? 7 : 10; x < (bridge ? 11 : 17); x++) setTerrain(
      state, x, y, bridge ? TerrainType.Water : TerrainType.Mountain, bridge ? 0 : 1,
    );
    const cells = JSON.stringify(state.cells), versions = [state.cellsVersion, state.objectsVersion];
    const id = getCatalogByCategory(kind)[0]!.id, x = bridge ? 8 : 9;
    const probe = probePlacement(ctx, id, x, 8.5);
    expect(probe).toMatchObject({ position: { x: bridge ? 6 : 8, y: 8.5 }, elevation: bridge ? 0 : 1, rotation: bridge ? 0 : 270 });
    expect(state.objects.size).toBe(0);
    expect(JSON.stringify(state.cells)).toBe(cells);
    expect([state.cellsVersion, state.objectsVersion]).toEqual(versions);
    expect(exec.historyDepth()).toBe(0);
    const placed = tryPlace(ctx, id, x, 8.5);
    expect(placed).toEqual({ ...probe, id: placed?.id });
  });

  it.each([ItemCategory.Bridge, ItemCategory.Ramp])('keeps furniture off a placed %s\'s ends until the crossing is taken back', kind => {
    const { state, ctx } = ctxFor(20), bridge = kind === ItemCategory.Bridge;
    for (let y = 3; y < 18; y++) for (let x = bridge ? 7 : 10; x < (bridge ? 11 : 17); x++) setTerrain(
      state, x, y, bridge ? TerrainType.Water : TerrainType.Mountain, bridge ? 0 : 1,
    );
    const crossing = tryPlace(ctx, getCatalogByCategory(kind)[0]!.id, bridge ? 8 : 9, 8.5)!;
    const ends = crossingEndClearance(crossing);
    // The low end, which stands on the open ground beside the crossing.
    const [end] = crossingEnds(crossing);
    expect(ends.length).toBeGreaterThan(0);
    for (const c of ends) expect(ctx.clearance.has(c.y * state.template.width + c.x), `${c.x},${c.y}`).toBe(true);
    expect(tryDecorate(ctx, HALF_STEP_ID, end.x, end.y)).toBeNull();
    removePlaced(ctx, crossing);
    expect(ctx.clearance.size).toBe(0);
    expect(tryDecorate(ctx, HALF_STEP_ID, end.x, end.y)).not.toBeNull();
  });

  it('frees only on-map end cells when a crossing at the map edge is taken back', () => {
    const { state, ctx } = ctxFor(20), W = state.template.width;
    for (let y = 3; y < 18; y++) for (let x = 1; x < 5; x++) setTerrain(state, x, y, TerrainType.Water, 0);
    const bridge = tryPlace(ctx, getCatalogByCategory(ItemCategory.Bridge)[0]!.id, 1, 8.5)!;
    const offMap = crossingEndClearance(bridge).filter((c) => c.x < 0);
    expect(offMap.length).toBeGreaterThan(0);
    // The far edge's cells a row-major index of each off-map end cell lands on, reserved by something else.
    const wrapped = offMap.map((c) => c.y * W + c.x);
    for (const i of wrapped) ctx.clearance.add(i);
    removePlaced(ctx, bridge);
    for (const i of wrapped) expect(ctx.clearance.has(i), `${i % W},${Math.floor(i / W)}`).toBe(true);
  });

  it('lays a half-step item on half cells at the height of the ground it stands on', () => {
    const { state, ctx } = ctxFor();
    for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) setTerrain(state, x, y, TerrainType.Mountain, 1);
    const placed = tryDecorate(ctx, HALF_STEP_ID, 4.5, 3.5);
    expect(placed).toMatchObject({ position: { x: 4.5, y: 3.5 }, elevation: 1 });
    expect(probePlacement(ctx, HALF_STEP_ID, 2.5, 5.5)).toMatchObject({ position: { x: 2.5, y: 5.5 }, elevation: 1 });
  });

  it('keeps a half-cell placement off every reserved or paved cell its footprint covers', () => {
    const { state, ctx } = ctxFor();
    ctx.clearance.add(4 * state.template.width + 5);
    expect(tryDecorate(ctx, HALF_STEP_ID, 4.5, 4)).toBeNull();
    ctx.roads.add(7 * state.template.width + 8);
    expect(tryDecorate(ctx, HALF_STEP_ID, 7.5, 6.5)).toBeNull();
    expect(state.objects.size).toBe(0);
    expect(tryDecorate(ctx, HALF_STEP_ID, 1.5, 1.5)).not.toBeNull();
  });

  it('places flora on flat grass and returns the object it put on the map', () => {
    const { state, ctx } = ctxFor();
    const placed = tryPlace(ctx, floraId, 5, 5);
    expect(state.objects.size).toBe(1);
    expect([...state.objects.values()][0]!.id).toBe(placed?.id);
  });
  it('returns null + places nothing when the rule rejects (water under a flat item)', () => {
    const { state, ctx } = ctxFor();
    state.cells[5]![5]!.terrain = { type: TerrainType.Water, elevation: 0 };
    expect(tryPlace(ctx, floraId, 5, 5)).toBeNull();
    expect(state.objects.size).toBe(0);
  });

  describe('a decoration never stands inside the street', () => {
    it('refuses a median cell between two parallel road strips (2 paved sides)', () => {
      const { state, ctx } = ctxFor();
      expect(tryPlace(ctx, roadId, 4, 5)).toBeTruthy();
      expect(tryPlace(ctx, roadId, 6, 5)).toBeTruthy();
      // (5,5) is a median: bare ground with pavement on both its left and right edges.
      expect(tryDecorate(ctx, floraId, 5, 5)).toBeNull();
      expect(state.objects.size).toBe(2);
    });

    it('refuses a pocket a looped road encloses on all four sides', () => {
      const { state, ctx } = ctxFor();
      for (const [x, y] of [[4, 4], [5, 4], [6, 4], [4, 5], [6, 5], [4, 6], [5, 6], [6, 6]] as const) {
        expect(tryPlace(ctx, roadId, x, y), `road@${x},${y}`).toBeTruthy();
      }
      expect(tryDecorate(ctx, floraId, 5, 5)).toBeNull();
      expect(state.objects.size).toBe(8);
    });

    it('still plants a curb-adjacent cell with exactly one paved side', () => {
      const { state, ctx } = ctxFor();
      expect(tryPlace(ctx, roadId, 5, 5)).toBeTruthy();
      // (5,4) touches pavement on one side only: beside the road, not inside it.
      expect(tryDecorate(ctx, floraId, 5, 4)).toBeTruthy();
      expect(state.objects.size).toBe(2);
    });
  });
});
