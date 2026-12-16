/**
 * A painted region is a boundary the agent cannot cross on any write path: `runStroke` and the callback
 * variant `runStrokeBody` both check every command as applied, since bridge and ramp snapping moves a
 * command during validation.
 */
import { describe, it, expect } from 'vitest';
import { runStroke } from '../../../agent/tools/stroke';
import { CommandType, TerrainType } from '../../../core/model/types';
import { CellZone } from '../../../core/game/zones';
import type { Command, GridState, MacroCoord, PlacedObject } from '../../../core/model/types';
import { executeToolCall, type AgentToolDeps } from '../../../agent/tools';
import { getAllItems, getCatalogByCategory, itemRole } from '../../../state/catalog/catalog';
import { makeState, setTerrain, setZone, makeExecutor } from '../../_support/map-state';
import { ItemCategory } from '../../../config/catalog/categories';
import { footprintCells } from '../../../core/grid/footprint';
import { getPlacedObjectSize } from '../../../state/objects/object-geometry';

/** A 4x4 region in the top-left of a 12x12 map. */
const REGION: MacroCoord[] = [];
for (let y = 1; y <= 4; y++) for (let x = 1; x <= 4; x++) REGION.push({ x, y });

function world(region: MacroCoord[], w = 12, h = 12) {
  const state = makeState(w, h);
  const executor = makeExecutor(state);
  const deps = {
    getState: () => state, getExecutor: () => executor, getRegion: () => region,
  } as unknown as AgentToolDeps;
  return { state, executor, deps };
}

const paint = (...cells: MacroCoord[]): Command => ({
  type: CommandType.PaintTerrain, cells, terrainType: TerrainType.Mountain, elevation: 1,
});

describe('with no region painted', () => {
  it('lets the agent work anywhere', () => {
    const { state, deps } = world([]);
    const r = runStroke(deps, [paint({ x: 9, y: 9 })], (n) => `ok ${n}`);
    expect(r.isError).toBe(false);
    expect(state.cells[9]![9]!.terrain).not.toBeNull();
  });
});

describe('with a region painted', () => {
  it('applies an edit wholly inside it', () => {
    const { state, deps } = world(REGION);
    const r = runStroke(deps, [paint({ x: 2, y: 2 }, { x: 3, y: 3 })], (n) => `ok ${n}`);
    expect(r.isError).toBe(false);
    expect(state.cells[2]![2]!.terrain).not.toBeNull();
  });

  it('refuses an edit that reaches outside, and applies NOTHING', () => {
    // All or nothing: a half-applied edit would make undo restore a state the user never saw.
    const { state, executor, deps } = world(REGION);
    const before = executor.historyDepth();
    const r = runStroke(deps, [paint({ x: 2, y: 2 }, { x: 9, y: 9 })], (n) => `ok ${n}`);
    expect(r.isError).toBe(true);
    expect(state.cells[2]![2]!.terrain).toBeNull();
    expect(state.cells[9]![9]!.terrain).toBeNull();
    expect(executor.historyDepth()).toBe(before);
  });

  it('rolls back EARLIER commands in the same call when a later one strays', () => {
    const { state, deps } = world(REGION);
    const r = runStroke(deps, [paint({ x: 2, y: 2 }), paint({ x: 8, y: 2 })], (n) => `ok ${n}`);
    expect(r.isError).toBe(true);
    expect(state.cells[2]![2]!.terrain).toBeNull();
  });

  it('checks the commands afterApply adds, and rolls the whole call back when one strays', () => {
    const { state, executor, deps } = world(REGION);
    const before = executor.historyDepth();
    const r = runStroke(deps, [paint({ x: 2, y: 2 })], (n) => `ok ${n}`, { afterApply: (exec) => {
      exec.execute(paint({ x: 8, y: 8 }));
    } });
    expect(r.detail?.regionBlocked).toBe(true);
    expect(r.content).toContain('(8,8)');
    expect(state.cells[2]![2]!.terrain).toBeNull();
    expect(state.cells[8]![8]!.terrain).toBeNull();
    expect(executor.historyDepth()).toBe(before);
  });

  it('tells the model where it strayed and what the bounds are, so it can re-plan', () => {
    const { deps } = world(REGION);
    const r = runStroke(deps, [paint({ x: 9, y: 7 })], (n) => `ok ${n}`);
    expect(r.content).toContain('OUT OF REGION');
    expect(r.content).toContain('(9,7)');
    expect(r.content).toContain('(1,1)-(4,4)');
  });
});

describe('objects are measured by their footprint', () => {
  const cabin = (x: number, y: number): PlacedObject => ({
    id: 'o1', catalogId: 'building-bamboo-cabin', position: { x, y }, rotation: 0, elevation: 0,
  });
  /** A grass map, so a cabin stands wherever the region lets it. */
  function grassWorld(region: MacroCoord[]) {
    const made = world(region, 14, 14);
    for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) setZone(made.state, x, y, CellZone.Grass);
    return made;
  }
  const strays = (content: string) => [...content.matchAll(/\((\d+),(\d+)\)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));

  it('[ASST-11] refuses an object whose anchor is inside but whose body is outside', () => {
    const free = grassWorld([]);
    expect(runStroke(free.deps, [{ type: CommandType.PlaceObject, object: cabin(4, 4) }], (n) => `ok ${n}`).isError, 'the cabin stands there unconfined').toBe(false);

    const { state, deps } = grassWorld(REGION);
    const r = runStroke(deps, [{ type: CommandType.PlaceObject, object: cabin(4, 4) }], (n) => `ok ${n}`);
    expect(r.isError).toBe(true);
    expect(r.content).toContain('OUT OF REGION');
    expect(strays(r.content).some((c) => c.x > 4 || c.y > 4)).toBe(true);
    expect(state.objects.size).toBe(0);
  });

  it('refuses a removal outside it by footprint too, so the agent cannot reach out and delete', () => {
    const { state, deps } = grassWorld([]);
    expect(runStroke(deps, [{ type: CommandType.PlaceObject, object: cabin(6, 6) }], (n) => `ok ${n}`).isError).toBe(false);

    const confined = { ...deps, getRegion: () => REGION } as AgentToolDeps;
    const r = runStroke(confined, [{ type: CommandType.RemoveObject, objectId: 'o1' }], (n) => `ok ${n}`);
    expect(r.isError).toBe(true);
    expect(r.content).toContain('OUT OF REGION');
    expect(r.content).toContain('(6,6)');
    expect(state.objects.has('o1')).toBe(true);
  });
});

describe('a half-anchored ramp partially over the region boundary', () => {
  // A plateau with a shoulder and a water lane: a ramp anchored at (4.5, 10) snaps to { x: 4.5, y: 9 },
  // covering x = 4 to 6 and y = 9 to 10.
  function rampMap(size = 20): GridState {
    const state = makeState(size, size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) setZone(state, x, y, CellZone.Grass);
    for (let y = 0; y <= 9; y++) for (let x = 0; x < size; x++) setTerrain(state, x, y, TerrainType.Mountain, 1);
    for (let y = 10; y <= 14; y++) {
      setTerrain(state, 7, y, TerrainType.Mountain, 1);
      setTerrain(state, 4, y, TerrainType.Water, 0);
    }
    return state;
  }
  const rampCmd = (): Command => ({
    type: CommandType.PlaceObject,     object: { id: 'r1', catalogId: 'ramp-teak-stair', position: { x: 4.5, y: 10 }, rotation: 0, elevation: 0 },
  });
  function place(region: MacroCoord[]) {
    const state = rampMap();
    const executor = makeExecutor(state);
    const deps = { getState: () => state, getExecutor: () => executor, getRegion: () => region } as unknown as AgentToolDeps;
    return { state, executor, deps };
  }

  it('refuses when the snapped footprint reaches outside it, even by one half-covered column', () => {
    // Columns 1 to 5: the ramp's far column x = 6, covered by the half anchor, is just outside.
    const region: MacroCoord[] = [];
    for (let y = 1; y <= 12; y++) for (let x = 1; x <= 5; x++) region.push({ x, y });
    const { state, executor, deps } = place(region);
    const before = executor.historyDepth();
    const r = runStroke(deps, [rampCmd()], (n) => `ok ${n}`);
    expect(r.isError).toBe(true);
    expect(r.content).toContain('OUT OF REGION');
    expect(state.objects.size).toBe(0);
    expect(executor.historyDepth()).toBe(before);
  });

  it('applies once the region covers the whole half-anchored footprint', () => {
    const region: MacroCoord[] = [];
    for (let y = 1; y <= 14; y++) for (let x = 1; x <= 8; x++) region.push({ x, y });
    const { state, deps } = place(region);
    const r = runStroke(deps, [rampCmd()], (n) => `ok ${n}`);
    expect(r.isError).toBe(false);
    expect(state.objects.size).toBe(1);
    expect(state.objects.get('r1')?.position).toEqual({ x: 4.5, y: 9 });
  });
});

/* The callback variant: the same rule over what the body actually issued. */

const call = (name: string, input: Record<string, unknown>) => ({ id: 't1', name, input });

/** Any small item that turns: the region lock is what is under test, not the kind of item. */
const rotatableSmall = () => getAllItems().find((i) => itemRole(i) === 'decor' && i.rotatable && i.width <= 3 && i.height <= 3)!;

describe('build_road', () => {
  it('refuses a path that leaves the region, and lays nothing', async () => {
    const { state, executor, deps } = world(REGION);
    const before = executor.historyDepth();
    const r = await executeToolCall(call('build_road', { line: { x1: 2, y1: 2, x2: 9, y2: 2 } }), deps);
    expect(r.isError).toBe(true);
    expect(r.content).toContain('OUT OF REGION');
    expect(r.content).toContain('(1,1)-(4,4)');
    expect(state.objects.size).toBe(0);
    expect(executor.historyDepth()).toBe(before);
  });

  it('lays the same kind of path when it stays inside', async () => {
    const { state, deps } = world(REGION);
    const r = await executeToolCall(call('build_road', { line: { x1: 1, y1: 2, x2: 4, y2: 2 } }), deps);
    expect(r.isError).toBe(false);
    expect(state.objects.size).toBeGreaterThan(0);
  });
});

describe('paint_terrain', () => {
  it('paints under every cell of the region, whose ground is inside it', async () => {
    const { state, deps } = world(REGION);
    const r = await executeToolCall(call('paint_terrain', { rect: { x1: 1, y1: 1, x2: 4, y2: 4 }, terrain: 'mountain', elevation: 1 }), deps);
    expect(r.isError, r.content).toBe(false);
    expect(r.content).toContain('16/16');
    expect(state.cells[1]![1]!.terrain?.elevation).toBe(1);
  });

  it('refuses a cell beside the region and names it', async () => {
    const { state, deps } = world(REGION);
    const r = await executeToolCall(call('paint_terrain', { rect: { x1: 1, y1: 1, x2: 5, y2: 4 }, terrain: 'mountain', elevation: 1 }), deps);
    expect(r.isError).toBe(true);
    expect(r.content).toContain('OUT OF REGION');
    expect(r.content).toContain('reached the ground between cells (5,0)-(6,1)');
    expect(state.cells.flat().every((c) => c.terrain === null)).toBe(true);
  });
});

describe('scatter_objects', () => {
  const floraId = () => getCatalogByCategory(ItemCategory.Flora)[0]!.id;
  const scatter = { catalogIds: [] as string[], count: 8, rect: { x1: 6, y1: 6, x2: 10, y2: 10 } };

  it('scatters into that rect with no region painted', async () => {
    const { state, deps } = world([]);
    const r = await executeToolCall(call('scatter_objects', { ...scatter, catalogIds: [floraId()] }), deps);
    expect(r.isError).toBe(false);
    expect(state.objects.size).toBeGreaterThan(0);
  });

  it('refuses the same rect once the user has painted elsewhere', async () => {
    const { state, executor, deps } = world(REGION);
    const before = executor.historyDepth();
    const r = await executeToolCall(call('scatter_objects', { ...scatter, catalogIds: [floraId()] }), deps);
    expect(r.isError).toBe(true);
    expect(r.content).toContain('OUT OF REGION');
    expect(state.objects.size).toBe(0);
    expect(executor.historyDepth()).toBe(before);
  });
});

describe('rotate_object', () => {
  it('refuses to turn an object standing outside the region, leaving its facing alone', async () => {
    const { state, executor, deps } = world(REGION);
    state.objects.set('o1', {
      id: 'o1', catalogId: rotatableSmall().id, position: { x: 8, y: 8 }, rotation: 0, elevation: 0,
    });
    const before = executor.historyDepth();
    const r = await executeToolCall(call('rotate_object', { objectId: 'o1', rotation: 90 }), deps);
    expect(r.isError).toBe(true);
    expect(r.content).toContain('OUT OF REGION');
    expect(state.objects.get('o1')?.rotation).toBe(0);
    expect(executor.historyDepth()).toBe(before);
  });

  it('turns one standing inside it', async () => {
    const { state, deps } = world(REGION);
    state.objects.set('o1', {
      id: 'o1', catalogId: rotatableSmall().id, position: { x: 1, y: 1 }, rotation: 0, elevation: 0,
    });
    const r = await executeToolCall(call('rotate_object', { objectId: 'o1', rotation: 90 }), deps);
    expect(r.isError).toBe(false);
    expect(state.objects.get('o1')?.rotation).toBe(90);
  });
});

describe('place_set', () => {
  const dining = { kind: 'dining', facing: 'south', theme: 'cafe' };
  /** The cells a placed object covers, as the region guard counts them. */
  const covered = (o: PlacedObject): MacroCoord[] => {
    const { w, h } = getPlacedObjectSize(o);
    return footprintCells(o.position.x, o.position.y, w, h);
  };

  it('refuses a frame wholly outside the region, laying nothing', async () => {
    const { state, executor, deps } = world(REGION, 24, 16);
    const before = executor.historyDepth();
    const r = await executeToolCall(call('place_set', { ...dining, x1: 8, y1: 6, x2: 19, y2: 12 }), deps);
    expect(r.isError).toBe(true);
    expect(r.detail?.regionBlocked).toBe(true);
    expect(r.content).toContain('OUT OF REGION');
    expect(state.objects.size).toBe(0);
    expect(executor.historyDepth()).toBe(before);
  });

  it('lays only a version standing wholly inside a region that cuts across the frame', async () => {
    const region: MacroCoord[] = [];
    for (let y = 2; y <= 12; y++) for (let x = 2; x <= 21; x++) region.push({ x, y });
    const { state, deps } = world(region, 24, 16);
    const r = await executeToolCall(call('place_set', { ...dining, x1: 2, y1: 8, x2: 21, y2: 14 }), deps);
    expect(r.isError, r.content).toBe(false);
    expect(state.objects.size).toBeGreaterThan(0);
    const inside = new Set(region.map((c) => `${c.x},${c.y}`));
    for (const o of state.objects.values()) for (const c of covered(o)) expect(inside.has(`${c.x},${c.y}`), `${o.catalogId} at (${c.x},${c.y})`).toBe(true);
  });
});
