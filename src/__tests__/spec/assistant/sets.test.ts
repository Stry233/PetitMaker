/**
 * place_set is how the assistant furnishes a place: one set the shared composer makes lands whole, as
 * one undo step of ordinary objects, and the result says what it laid, what it left out and why.
 */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor } from '../../../state/executor';
import { mapGroups } from '../../../core/model/placed-group';
import { CHUNK_LOAD_LIMIT } from '../../../core/game/profile';
import { TerrainType, type GridState, type PlacedObject } from '../../../core/model/types';
import { FURNISHING_FRONTS, FURNITURE_SERIES } from '../../../config/catalog/furnishing';
import { isRug } from '../../../core/model/traits';
import { catalogLoadValue, getCatalogItem, getPlaceableWhere } from '../../../state/catalog';
import { getPlacedObjectSize, surfaceElevationAt } from '../../../state/object-geometry';
import { placeObjectCommand } from '../../../core/model/command-build';
import { seriesFor, SET_KINDS } from '../../../tools/sets';
import { executeToolCall, roleToolNames, TOOL_FACTS, type AgentToolDeps } from '../../../agent/tools';
import { gateLevelOf } from '../../../agent/core/tool-facts';
import { shouldGate } from '../../../agent/core/loop/gates';
import { makeState, setTerrain } from '../../_support/map-state';

const call = (name: string, input: Record<string, unknown>) => ({ id: 't1', name, input });
const DINING = { kind: 'dining', x1: 4, y1: 4, x2: 15, y2: 11, facing: 'south', theme: 'cafe' };

function world() {
  const state = makeState(40, 24);
  const exec = createExecutor(state, createDefaultRegistry());
  const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
  return { state, exec, deps };
}

const objects = (state: GridState): PlacedObject[] => [...state.objects.values()];
const partOf = (o: PlacedObject): string | undefined => getCatalogItem(o.catalogId)?.furnishing?.part;
const seriesOf = (o: PlacedObject): string | undefined => getCatalogItem(o.catalogId)?.furnishing?.series;
const isCore = (o: PlacedObject): boolean => partOf(o) === 'table' || partOf(o) === 'seat';
const terrain = (state: GridState): string => JSON.stringify(state.cells.map((row) => row.map((c) => c.terrain)));
/** A piece as it stands: its item, its anchor and its turn. */
const pose = (o: PlacedObject): string => `${o.catalogId}@${o.position.x},${o.position.y}/${o.rotation}`;
/** `o`'s mirror image about the line between columns `axis - 1` and `axis`, read off as `pose` reads a
 *  piece: a front faces the mirrored side, since the game never mirrors art; one without keeps its turn. */
function mirrored(o: PlacedObject, axis: number): string {
  const { w } = getPlacedObjectSize(o);
  const front = FURNISHING_FRONTS[getCatalogItem(o.catalogId)!.furnishing!.part];
  return pose({ ...o, position: { x: 2 * axis - o.position.x - w, y: o.position.y }, rotation: front ? (360 - o.rotation) % 360 as PlacedObject['rotation'] : o.rotation });
}


describe('place_set', () => {
  spec('ASST-44', 'asks approval as an edit', () => {
    const level = gateLevelOf(TOOL_FACTS, 'place_set', DINING);
    expect(level).toBe('write');
    expect(shouldGate({ isWrite: level !== 'none', isWide: level === 'wide', oversight: 'strict', restApproved: false })).toBe(true);
  });

  spec('ASST-47', 'is within reach of the helpers and district leads, called on its own or from a step of several', () => {
    for (const seat of [{ subagent: true }, { district: true }] as const) expect(roleToolNames(seat)).toContain('place_set');
  });

  spec('ASST-44', 'lays the set as one undo step of ordinary objects, as if placed one by one', async () => {
    const { state, exec, deps } = world();
    const depth = exec.historyDepth();
    const done = await executeToolCall(call('place_set', DINING), deps);
    expect(done.isError, done.content).toBe(false);
    const laid = objects(state);
    expect(laid.length).toBeGreaterThan(2);
    expect(laid.map(partOf)).toContain('table');
    expect(laid.map(partOf)).toContain('seat');
    expect(exec.historyDepth()).toBe(depth + 1);
    expect(mapGroups(state)).toHaveLength(0);
    expect(done.content).toContain(`${laid.length} pieces`);
    exec.undo();
    expect(objects(state)).toHaveLength(0);
  });

  spec('ASST-44', 'lays on paved raised ground exactly what placing its pieces by hand one by one lays', async () => {
    const pave = async (deps: AgentToolDeps, state: GridState): Promise<void> => {
      for (let y = 1; y < 20; y++) for (let x = 1; x < 30; x++) setTerrain(state, x, y, TerrainType.Mountain, 1);
      const road = await executeToolCall(call('build_road', { x1: 4, y1: 7, x2: 15, y2: 7, smooth: 'off' }), deps);
      expect(road.isError, road.content).toBe(false);
    };
    const set = world();
    await pave(set.deps, set.state);
    const before = terrain(set.state);
    const done = await executeToolCall(call('place_set', DINING), set.deps);
    expect(done.isError, done.content).toBe(false);
    expect(terrain(set.state)).toBe(before);
    const byHand = world();
    await pave(byHand.deps, byHand.state);
    for (const o of objects(set.state)) {
      if (partOf(o) === undefined) continue;
      const put = byHand.exec.execute(placeObjectCommand({ ...o, elevation: surfaceElevationAt(byHand.state, o.position.x, o.position.y) }));
      expect(put.success, o.catalogId).toBe(true);
    }
    const furniture = objects(set.state).filter((o) => partOf(o) !== undefined);
    expect(furniture.length).toBeGreaterThan(2);
    for (const o of furniture) expect(o.elevation, o.catalogId).toBe(1);
    const laid = (state: GridState): string[] => objects(state).map((o) => `${pose(o)}^${o.elevation}`).sort();
    expect(laid(byHand.state)).toEqual(laid(set.state));
  });

  spec('ASST-45', 'stands on the level of its focal piece, not of the rug laid under it', async () => {
    const LOUNGE = { kind: 'lounge', x1: 4, y1: 4, x2: 19, y2: 15, facing: 'south', theme: 'home' };
    const flat = world();
    const whole = await executeToolCall(call('place_set', LOUNGE), flat.deps);
    expect(whole.isError, whole.content).toBe(false);
    const rug = objects(flat.state).find((o) => isRug(getCatalogItem(o.catalogId)));
    const table = objects(flat.state).find((o) => partOf(o) === 'low-table');
    expect(rug, whole.content).toBeDefined();
    expect(table, whole.content).toBeDefined();
    // One cell is raised that lifts the ground under the table's anchor and not under the rug's.
    const lifted = (x: number, y: number): GridState => {
      const s = world().state;
      setTerrain(s, x, y, TerrainType.Mountain, 1);
      return s;
    };
    const near = [-1, 0, 1, 2].flatMap((dy) => [-1, 0, 1, 2].map((dx) => ({ x: Math.floor(table!.position.x) + dx, y: Math.floor(table!.position.y) + dy })));
    const cell = near.find(({ x, y }) => {
      const s = lifted(x, y);
      return surfaceElevationAt(s, table!.position.x, table!.position.y) === 1 && surfaceElevationAt(s, rug!.position.x, rug!.position.y) === 0;
    });
    expect(cell, `${pose(table!)} ${pose(rug!)}`).toBeDefined();
    const { state, deps } = world();
    setTerrain(state, cell!.x, cell!.y, TerrainType.Mountain, 1);
    const done = await executeToolCall(call('place_set', LOUNGE), deps);
    expect(done.content).toContain('the set stands at elevation 1');
    expect(done.content).not.toContain('the set stands at elevation 0');
  });

  spec('ASST-44', 'changes no terrain where its frame straddles the edge of a raised plateau', async () => {
    const { state, deps } = world();
    for (let y = 0; y < 24; y++) for (let x = 0; x <= 9; x++) setTerrain(state, x, y, TerrainType.Mountain, 1);
    const before = terrain(state);
    const done = await executeToolCall(call('place_set', DINING), deps);
    expect(terrain(state), done.content).toBe(before);
    expect(done.content).not.toMatch(/not level/);
  });

  spec('ASST-43', 'lays a pair asked alike in mirrored frames, opening to opposite sides, as mirror images', async () => {
    const { state, deps } = world();
    // Mirrored about the line between columns 11 and 12. Each frame is an odd number of cells wider
    // than the set, so the spare cell must fall on mirrored sides.
    const left = await executeToolCall(call('place_set', { ...DINING, x1: 2, y1: 4, x2: 9, y2: 15, facing: 'east' }), deps);
    const west = objects(state).map((o) => o.id);
    const right = await executeToolCall(call('place_set', { ...DINING, x1: 14, y1: 4, x2: 21, y2: 15, facing: 'west' }), deps);
    expect(left.isError, left.content).toBe(false);
    expect(right.isError, right.content).toBe(false);
    const near = objects(state).filter((o) => west.includes(o.id)).map((o) => mirrored(o, 12)).sort();
    const far = objects(state).filter((o) => !west.includes(o.id)).map(pose).sort();
    expect(near.length).toBeGreaterThan(2);
    expect(far).toEqual(near);
  });

  spec('ASST-43', 'lays a pair opening to the same side as mirror images in frames with an even spare, and names an odd spare', async () => {
    const { state, deps } = world();
    // Mirrored about the line between columns 19 and 20, each frame two cells wider than the set.
    const left = await executeToolCall(call('place_set', { ...DINING, x1: 7, y1: 4, x2: 17, y2: 11 }), deps);
    const west = objects(state).map((o) => o.id);
    const right = await executeToolCall(call('place_set', { ...DINING, x1: 22, y1: 4, x2: 32, y2: 11 }), deps);
    expect(left.isError, left.content).toBe(false);
    expect(right.isError, right.content).toBe(false);
    expect(left.content).not.toMatch(/odd spare/);
    const near = objects(state).filter((o) => west.includes(o.id)).map((o) => mirrored(o, 20)).sort();
    const far = objects(state).filter((o) => !west.includes(o.id)).map(pose).sort();
    expect(near.length).toBeGreaterThan(2);
    expect(far).toEqual(near);
    const odd = await executeToolCall(call('place_set', { ...DINING, y1: 14, y2: 21, x1: 7, x2: 16 }), world().deps);
    expect(odd.isError, odd.content).toBe(false);
    expect(odd.content).toMatch(/odd spare cell .* east side/);
  });

  spec('ASST-43', 'gives the same set when it is named the series it drew unnamed', async () => {
    const { state, exec, deps } = world();
    const unnamed = await executeToolCall(call('place_set', DINING), deps);
    expect(unnamed.isError, unnamed.content).toBe(false);
    const drawn = objects(state).map(pose).sort();
    const series = seriesOf(objects(state).find((o) => partOf(o) === 'table')!)!;
    exec.undo();
    const named = await executeToolCall(call('place_set', { ...DINING, series }), deps);
    expect(named.isError, named.content).toBe(false);
    expect(objects(state).map(pose).sort()).toEqual(drawn);
  });

  spec('ASST-42', 'draws its core from the series it is given, says where its pieces come from and names the series that hold its core', async () => {
    const fits = seriesFor('dining', ['cafe']);
    const { state, deps } = world();
    const unnamed = await executeToolCall(call('place_set', DINING), deps);
    expect(unnamed.isError, unnamed.content).toBe(false);
    const other = fits.find((s) => s !== seriesOf(objects(state).find((o) => partOf(o) === 'table')!))!;
    expect(other).toBeDefined();
    const fresh = world();
    const done = await executeToolCall(call('place_set', { ...DINING, series: other }), fresh.deps);
    expect(done.isError, done.content).toBe(false);
    const core = objects(fresh.state).filter(isCore);
    expect(core.length).toBeGreaterThan(2);
    for (const o of core) expect(seriesOf(o), o.catalogId).toBe(other);
    const bySeries = new Map<string, number>();
    for (const o of objects(fresh.state)) if (seriesOf(o)) bySeries.set(seriesOf(o)!, (bySeries.get(seriesOf(o)!) ?? 0) + 1);
    for (const [from, n] of bySeries) expect(done.content).toContain(`${n} from ${from}`);
    for (const s of fits) expect(done.content).toContain(s);
  });

  spec('ASST-42', 'draws every piece its series has from that series, fills the rest with plain pieces and names the series', async () => {
    const { state, deps } = world();
    const done = await executeToolCall(call('place_set', DINING), deps);
    expect(done.isError, done.content).toBe(false);
    const drawn = [...new Set(objects(state).map(seriesOf).filter((s) => s !== undefined))];
    expect(drawn, done.content).toHaveLength(1);
    expect(done.content).toContain(`Its series: ${drawn[0]}`);
  });

  spec('ASST-43', 'lays a set given no series in the series of the furniture of its kind of place standing near it', async () => {
    const big = (): ReturnType<typeof world> => {
      const state = makeState(60, 40);
      const exec = createExecutor(state, createDefaultRegistry());
      return { state, exec, deps: { getState: () => state, getExecutor: () => exec, getRegion: () => [] } };
    };
    const named = (content: string): string | undefined => /Its series: ([\w-]+)/.exec(content)?.[1];
    const first = big();
    const dining = await executeToolCall(call('place_set', DINING), first.deps);
    const series = named(dining.content)!;
    expect(series, dining.content).toBeDefined();
    const NEAR = { x1: 4, y1: 14, x2: 40, y2: 36, facing: 'south', theme: 'cafe' };
    // A kind of set whose core the dining set's series holds, which laid alone draws another series.
    const alone = await Promise.all(SET_KINDS.filter((k) => k !== 'dining' && seriesFor(k, ['cafe']).includes(series))
      .map(async (kind) => ({ kind, drawn: named((await executeToolCall(call('place_set', { ...NEAR, kind }), big().deps)).content) })));
    const other = alone.find((a) => a.drawn !== undefined && a.drawn !== series);
    expect(other, JSON.stringify(alone)).toBeDefined();
    const before = new Set(objects(first.state).map((o) => o.id));
    const beside = await executeToolCall(call('place_set', { ...NEAR, kind: other!.kind }), first.deps);
    expect(beside.isError, beside.content).toBe(false);
    expect(named(beside.content)).toBe(series);
    const laid = objects(first.state).filter((o) => !before.has(o.id) && seriesOf(o) !== undefined);
    expect(laid.length).toBeGreaterThan(0);
    for (const o of laid) expect(seriesOf(o), o.catalogId).toBe(series);
  });

  spec('ASST-42', 'refuses a series that cannot hold the set, naming the series that can', async () => {
    const fits = seriesFor('dining', ['cafe']);
    const outside = FURNITURE_SERIES.find((s) => !fits.includes(s.id))!;
    for (const series of [outside.id, 'no-such-series']) {
      const { state, exec, deps } = world();
      const depth = exec.historyDepth();
      const done = await executeToolCall(call('place_set', { ...DINING, series }), deps);
      expect(done.isError).toBe(true);
      for (const s of fits) expect(done.content).toContain(s);
      expect(objects(state)).toHaveLength(0);
      expect(exec.historyDepth()).toBe(depth);
    }
  });

  spec('ASST-42', 'lays a smaller version where the frame cannot hold the whole set and cannot grow to it, and counts the pieces it left out', async () => {
    const { state, exec, deps } = world();
    const whole = await executeToolCall(call('place_set', DINING), deps);
    expect(whole.isError, whole.content).toBe(false);
    const all = objects(state);
    exec.undo();
    // The frame of the core alone, the table and its chairs in a row, on the map's last row so it cannot grow.
    const row = all.filter(isCore);
    const x1 = Math.floor(Math.min(...row.map((o) => o.position.x)));
    const x2 = Math.ceil(Math.max(...row.map((o) => o.position.x + getCatalogItem(o.catalogId)!.width))) - 1;
    const done = await executeToolCall(call('place_set', { ...DINING, x1, y1: 23, x2, y2: 23 }), deps);
    expect(done.isError, done.content).toBe(false);
    expect(objects(state).length).toBeLessThan(all.length);
    const left = /Left out: ([^.\n]+)\./.exec(done.content)?.[1];
    expect(left, done.content).toBeDefined();
    const counted = left!.split(', ').reduce((n, part) => n + Number(part.split(' ')[0]), 0);
    expect(counted).toBe(all.length - objects(state).length);
    expect(done.content).toMatch(/whole set needs \d+ by \d+ cells/);
  });

  spec('ASST-42', 'cuts its frame to the map before centring the set in it', async () => {
    const { state, deps } = world();
    const done = await executeToolCall(call('place_set', { ...DINING, x1: -10, x2: 9 }), deps);
    expect(done.isError, done.content).toBe(false);
    expect(objects(state).length).toBeGreaterThan(2);
    for (const o of objects(state)) expect(o.position.x, o.catalogId).toBeGreaterThanOrEqual(0);
    expect(done.content).toMatch(/cut to the map/);
  });

  spec('ASST-46', 'leaves out an outer piece the map refuses, keeps the rest whole and says which rule refused it', async () => {
    const first = world();
    await executeToolCall(call('place_set', DINING), first.deps);
    const parasol = objects(first.state).find((o) => partOf(o) === 'parasol');
    expect(parasol).toBeDefined();
    const full = objects(first.state).length;
    const { state, deps } = world();
    const blocker = await executeToolCall(call('place_object', {
      catalogId: 'flower-rose', x: Math.ceil(parasol!.position.x), y: Math.ceil(parasol!.position.y),
    }), deps);
    expect(blocker.isError, blocker.content).toBe(false);
    const done = await executeToolCall(call('place_set', DINING), deps);
    expect(done.isError, done.content).toBe(false);
    const furniture = objects(state).filter((o) => o.catalogId !== 'flower-rose');
    expect(furniture.length).toBeGreaterThan(0);
    expect(furniture.length).toBeLessThan(full);
    expect(furniture.map(partOf)).not.toContain('parasol');
    expect(furniture.filter((o) => partOf(o) === 'seat').length % 2).toBe(0);
    expect(done.content).toContain('Did not stand');
    expect(done.content).toContain(parasol!.catalogId);
    expect(done.content).toMatch(/\[V-[A-Z0-9-]+\]/);
  });

  spec('ASST-46', 'names the regional load limit where the set\'s own pieces fill the region', async () => {
    const first = world();
    await executeToolCall(call('place_set', DINING), first.deps);
    const set = objects(first.state);
    const load = (os: readonly PlacedObject[]): number => os.reduce((n, o) => n + catalogLoadValue(o.catalogId), 0);
    // Room in the region for the core and a little more, never for the whole set.
    const most = CHUNK_LOAD_LIMIT - load(set.filter(isCore)) - 1;
    const least = CHUNK_LOAD_LIMIT - load(set) + 1;
    const fillers = getPlaceableWhere((i) => i.width === 1 && i.height === 1 && catalogLoadValue(i.id) > 0)
      .sort((a, b) => catalogLoadValue(b.id) - catalogLoadValue(a.id));
    const { deps } = world();
    let filled = 0;
    for (let x = 0; filled < least; x += 2) {
      const item = fillers.find((i) => filled + catalogLoadValue(i.id) <= most)!;
      const put = await executeToolCall(call('place_object', { catalogId: item.id, x, y: 14 }), deps);
      expect(put.isError, put.content).toBe(false);
      filled += catalogLoadValue(item.id);
    }
    const done = await executeToolCall(call('place_set', DINING), deps);
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toContain('[V-CHUNK-01]');
    expect(done.content).not.toMatch(/not level/);
  });

  spec('ASST-46', 'lays nothing where not even the core stands, and says why', async () => {
    const { state, exec, deps } = world();
    const flood = await executeToolCall(call('paint_terrain', { terrain: 'water', elevation: 0, shape: 'rect', x1: 2, y1: 2, x2: 17, y2: 13 }), deps);
    expect(flood.isError, flood.content).toBe(false);
    const depth = exec.historyDepth();
    const done = await executeToolCall(call('place_set', DINING), deps);
    expect(done.isError).toBe(true);
    expect(done.content).toContain('Laid nothing');
    expect(done.content).toContain('Did not stand');
    expect(objects(state)).toHaveLength(0);
    expect(mapGroups(state)).toHaveLength(0);
    expect(exec.historyDepth()).toBe(depth);
  });

  spec('ASST-42', 'refuses a frame too small for its core that cannot grow to the set, without touching the map', async () => {
    const { state, exec, deps } = world();
    const depth = exec.historyDepth();
    const done = await executeToolCall(call('place_set', { ...DINING, x1: 39, y1: 23, x2: 39, y2: 23 }), deps);
    expect(done.isError).toBe(true);
    expect(done.content).toMatch(/needs at least \d+ by \d+ cells/);
    expect(objects(state)).toHaveLength(0);
    expect(exec.historyDepth()).toBe(depth);
  });
});
