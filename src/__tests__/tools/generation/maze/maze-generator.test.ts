/*
 * The maze: its gates, its region and its two ends. The carve is a spanning tree, so one route joins
 * any two corridors; the probe below asks whether a walker can also leave by one end, stay outside the
 * maze, and reach the other.
 *
 * The default ends put the exit inside the maze (the panel's `defaultMazeGates`, in from the west edge
 * and out at the middle; the generator's own, in from the edge and out at the plaza), so arriving means
 * entering and no route skips the maze. Two ends a user places on the rim carry no such guarantee: they
 * are two doors onto the same outside.
 */
import { describe, it, expect } from 'vitest';
import { defaultMazeGates, generateMaze, latticeField, mazeFootprint } from '../../../../tools/generation/maze/maze-generator';
import { standingMazeWay } from '../../../../tools/generation/maze/standing-way';
import { TerrainType, CommandType } from '../../../../core/model/types';
import { type EditorEvents } from '../../../../state/editing/events';
import { CellZone, isBuildableZone } from '../../../../core/game/zones';
import type { Command, GridState, MacroCoord, MapTemplate, ValidationResult } from '../../../../core/model/types';
import { makeState, makeExecutor, setZone } from '../../../_support/map-state';
import { createGrid, getCell } from '../../../../core/model/grid-model';
import { EventBus } from '../../../../core/commands/event-bus';
import { createDefaultRegistry } from '../../../../rules';
import { createExecutor } from '../../../../state/executor';
import { resolveEnd, resolveEntrance, type MazeField } from '../../../../tools/generation/maze/maze-endpoints';
import { generateMap } from '../../../../editor/operations/generate';
import { readFileSync } from 'node:fs';
import { objectRect } from '../../../../state/objects/object-geometry';
import { landmarkTerrainCells, templateLandmarkObjects } from '../../../../core/model/planet/landmarks';
import { realSurface, surfaceElevation } from '../../../../core/domain/terrain/terrain-surface';

function simpleExecutor(state: ReturnType<typeof makeState>) {
  return (cmd: Command): ValidationResult => {
    if (cmd.type === CommandType.PaintTerrain) {
      for (const c of cmd.cells) {
        const cell = getCell(state.cells, c.x, c.y);
        if (cell) cell.terrain = { type: TerrainType.Mountain, elevation: cmd.elevation };
      }
    }
    return { success: true, errors: [] };
  };
}

/** A rect that fits the lattice exactly at every corridor width tested, so the maze footprint is this rect. */
const GATE_REGION = { x0: 2, y0: 2, x1: 18, y1: 18 };
function gateRegionCells(): MacroCoord[] {
  const cells: MacroCoord[] = [];
  for (let y = GATE_REGION.y0; y <= GATE_REGION.y1; y++)
    for (let x = GATE_REGION.x0; x <= GATE_REGION.x1; x++) cells.push({ x, y });
  return cells;
}

/** The footprint's border ring in cyclic order, so contiguous openings come out as single runs. */
function perimeter(): MacroCoord[] {
  const { x0, y0, x1, y1 } = GATE_REGION;
  const ring: MacroCoord[] = [];
  for (let x = x0; x <= x1; x++) ring.push({ x, y: y0 });
  for (let y = y0 + 1; y <= y1; y++) ring.push({ x: x1, y });
  for (let x = x1 - 1; x >= x0; x--) ring.push({ x, y: y1 });
  for (let y = y1 - 1; y > y0; y--) ring.push({ x: x0, y });
  return ring;
}

/** Maximal runs of unpainted cells around the border ring: one run per gate. */
function openings(state: ReturnType<typeof makeState>): MacroCoord[][] {
  const ring = perimeter();
  const open = ring.map(c => !getCell(state.cells, c.x, c.y)?.terrain);
  const runs: MacroCoord[][] = [];
  let run: MacroCoord[] | null = null;
  for (let i = 0; i < ring.length; i++) {
    if (!open[i]) { run = null; continue; }
    if (!run) { run = []; runs.push(run); }
    run.push(ring[i]!);
  }
  // The ring starts at a corner and a gate never touches one, so no run wraps the seam.
  return runs;
}

/** 4-way flood fill over unpainted cells from a corner outside the maze. */
function reachableFromOutside(state: ReturnType<typeof makeState>, w: number, h: number): Set<string> {
  const seen = new Set<string>(['0,0']);
  const queue: MacroCoord[] = [{ x: 0, y: 0 }];
  while (queue.length > 0) {
    const { x, y } = queue.pop()!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const key = `${nx},${ny}`;
      if (seen.has(key)) continue;
      if (getCell(state.cells, nx, ny)?.terrain) continue;
      seen.add(key);
      queue.push({ x: nx, y: ny });
    }
  }
  return seen;
}

describe('The automatic maze footprint', () => {
  it('fits across the central landmark and leaves its terrain and building intact', async () => {
    const state = makeState(64, 64);
    const footprint = mazeFootprint(state, null, 1);
    const base = { ...[...islandState().objects.values()][0]!, position: { x: 22, y: 17 } };
    state.objects.set(base.id, base);
    expect(mazeFootprint(state, null, 1)).toEqual(footprint);

    const executor = makeExecutor(state);
    const outcome = await generateMap({ state, executor, registry: executor.getRegistry() }, {
      config: { algorithm: 'maze', seed: 42, maxElevation: 1, corridorWidth: 1, region: null }, region: null,
    });
    expect(outcome.detail).toMatchObject({ kind: 'maze', standing: { footprint } });
    expect(outcome.placed).toBeGreaterThan(0);
    expect(state.objects.get(base.id)).toEqual(base);
    for (const { x, y } of landmarkTerrainCells(state)) expect(getCell(state.cells, x, y)?.terrain ?? null).toBeNull();
  });

  it('picks the largest usable lattice and keeps terrain outside it when applying the run', async () => {
    const state = makeState(33, 20);
    for (let y = 0; y < 20; y++) for (let x = 0; x < 33; x++) {
      // The first patch has more land, but the second fits more complete corridor pitches.
      const first = x >= 2 && x <= 16 && y >= 2 && y <= 10;
      const second = x >= 19 && x <= 29 && y >= 4 && y <= 14;
      if (!first && !second) setZone(state, x, y, CellZone.Beach);
    }
    const saved = { type: TerrainType.Mountain, elevation: 1 } as const;
    getCell(state.cells, 7, 7)!.terrain = { ...saved };
    const footprint = mazeFootprint(state, null, 2);
    expect(footprint).toMatchObject({ origin: { x: 20, y: 5 }, dims: { mazeW: 10, mazeH: 10 } });

    const executor = makeExecutor(state);
    const outcome = await generateMap({ state, executor, registry: executor.getRegistry() }, {
      config: { algorithm: 'maze', seed: 42, maxElevation: 1, corridorWidth: 2, region: null }, region: null,
    });
    expect(outcome.placed).toBeGreaterThan(0);
    expect(outcome.detail).toMatchObject({ kind: 'maze', standing: { footprint } });
    expect(outcome.cells).toHaveLength(100);
    expect(state.generationScope).toEqual(outcome.cells);
    expect(getCell(state.cells, 7, 7)?.terrain).toEqual(saved);
  });

  it.each([{ side: 8, locked: false }, { side: 15, locked: true }])('leaves a planet with no viable rectangle untouched ($side cells, locked $locked)', async ({ side, locked }) => {
    const state = makeState(side, side);
    if (locked) state.lockedLayers.add(1);
    const saved = { type: TerrainType.Mountain, elevation: 1 } as const;
    getCell(state.cells, 3, 3)!.terrain = { ...saved };
    const executor = makeExecutor(state);
    const outcome = await generateMap({ state, executor, registry: executor.getRegistry() }, {
      config: { algorithm: 'maze', seed: 42, maxElevation: 1, corridorWidth: 3, region: null }, region: null,
    });
    expect(outcome).toMatchObject({ placed: 0, cells: [], scopeEmpty: 'empty' });
    expect(getCell(state.cells, 3, 3)?.terrain).toEqual(saved);
    expect(executor.historyDepth()).toBe(0);
  });
});

describe('Maze gates', () => {
  it('[GEN-07] lets a walker in from outside and reach every passage', () => {
    const state = makeState(24, 24);
    const { gates } = generateMaze({ state, execute: simpleExecutor(state) }, {
      seed: 42, maxElevation: 1, corridorWidth: 1, region: gateRegionCells(), mazeGates: {
      entrance: { x: 2, y: 10 },
      exit: { x: 18, y: 10 },
    } });

    const reached = reachableFromOutside(state, 24, 24);
    for (const gate of [gates.entrance, gates.exit]) {
      expect(gate).not.toBeNull();
      expect(getCell(state.cells, gate!.x, gate!.y)?.terrain ?? null).toBeNull();
      expect(reached.has(`${gate!.x},${gate!.y}`)).toBe(true);
    }

    const passages: MacroCoord[] = [];
    for (let y = GATE_REGION.y0; y <= GATE_REGION.y1; y++)
      for (let x = GATE_REGION.x0; x <= GATE_REGION.x1; x++)
        if (!getCell(state.cells, x, y)?.terrain) passages.push({ x, y });

    expect(passages.length).toBeGreaterThan(0);
    const stranded = passages.filter(c => !reached.has(`${c.x},${c.y}`));
    expect(stranded, `unreachable passages: ${stranded.slice(0, 5).map(c => `(${c.x},${c.y})`).join(' ')}`).toEqual([]);
  });

  /** With no gates asked for and no plaza, the ends default to the longest edge-to-edge walk the carve holds. */
  it('opens exactly two ways in when none are supplied, and reports both', () => {
    const state = makeState(24, 24);
    const { gates } = generateMaze({ state, execute: simpleExecutor(state) }, { seed: 42, maxElevation: 1, corridorWidth: 1, region: gateRegionCells() });

    const runs = openings(state);
    expect(runs.length).toBe(2);
    expect(runs.every(r => r.length === 1)).toBe(true);
    // Both defaulted ends are reported, each at one of the openings.
    const cut = runs.map(r => `${r[0]!.x},${r[0]!.y}`).sort();
    expect([gates.entrance, gates.exit].map(g => `${g!.x},${g!.y}`).sort()).toEqual(cut);
    const reached = reachableFromOutside(state, 24, 24);
    expect(reached.has(`${runs[0]![0]!.x},${runs[0]![0]!.y}`)).toBe(true);
  });

  it.each([4, 8, 12])('spreads %i requested entrances across all sides, capped at eight', (entranceCount) => {
    const state = makeState(24, 24);
    const entrance = { x: 2, y: 9 };
    const exit = { x: 9, y: 9 };
    const { gates, standing: maze } = generateMaze({ state, execute: simpleExecutor(state) }, {
      seed: 42, maxElevation: 1, corridorWidth: 3, entranceCount, region: gateRegionCells(),
      mazeGates: { entrance, exit },
    });

    expect(gates).toEqual({ entrance, exit });
    const runs = openings(state);
    expect(runs).toHaveLength(Math.min(8, entranceCount));
    expect(runs.every((run) => run.length === 1)).toBe(true);
    const cells = runs.flat();
    const perSide = Math.min(8, entranceCount) / 4;
    for (const axis of ['x', 'y'] as const) {
      for (const edge of [2, 18]) expect(cells.filter((gate) => gate[axis] === edge)).toHaveLength(perSide);
    }
    expect(cells).toContainEqual(entrance);
    expect(maze?.extraEntrances).toHaveLength(Math.min(8, entranceCount) - 1);
    expect(cells).toEqual(expect.arrayContaining([...maze!.extraEntrances!]));
    const reached = reachableFromOutside(state, 24, 24);
    expect(cells.every(({ x, y }) => reached.has(`${x},${y}`))).toBe(true);
  });

  it('reallocates openings when the outside of one side is blocked', () => {
    const state = makeState(24, 24);
    for (let x = 2; x <= 18; x++) getCell(state.cells, x, 1)!.terrain = { type: TerrainType.Water, elevation: 0 };
    generateMaze({ state, execute: simpleExecutor(state) }, {
      seed: 42, maxElevation: 1, corridorWidth: 1, entranceCount: 8, region: gateRegionCells(),
      mazeGates: { entrance: { x: 2, y: 9 }, exit: { x: 9, y: 9 } },
    });

    const runs = openings(state);
    expect(runs).toHaveLength(8);
    const cells = runs.flat();
    expect(cells.every(({ y }) => y !== 2)).toBe(true);
    expect([
      cells.filter(({ x }) => x === 2).length,
      cells.filter(({ x }) => x === 18).length,
      cells.filter(({ y }) => y === 18).length,
    ].sort()).toEqual([2, 3, 3]);
  });

  it('reports the same gates for the same seed, and reports a gate the caller did not ask for as null', () => {
    const runs = [0, 1].map(() => {
      const state = makeState(24, 24);
      return generateMaze({ state, execute: simpleExecutor(state) }, { seed: 99, maxElevation: 1, corridorWidth: 1, region: gateRegionCells() }).gates;
    });
    expect(runs[0]).toEqual(runs[1]);

    const state = makeState(24, 24);
    const { gates } = generateMaze(
      { state, execute: simpleExecutor(state) },
      { seed: 99, maxElevation: 1, corridorWidth: 1, region: gateRegionCells(), mazeGates: { entrance: { x: 6, y: 5 } } },
    );
    expect(gates.exit).toBeNull();
    expect(gates.entrance).not.toBeNull();
  });

  it('snaps an entrance requested inside to the outer ring and keeps the exit inside', () => {
    const state = makeState(24, 24);
    const region = gateRegionCells();
    const dropped = { x: 6, y: 5 };
    const field = latticeField(state, mazeFootprint(state, region, 1)!, region);
    const { gates } = generateMaze(
      { state, execute: simpleExecutor(state) },
      { seed: 42, maxElevation: 1, corridorWidth: 1, region, mazeGates: { entrance: dropped, exit: dropped } },
    );

    expect(gates.entrance).toEqual(resolveEntrance(field, dropped)?.cell);
    expect(openings(state)).toEqual([[gates.entrance]]);
    expect(gates.exit?.x).toBeGreaterThan(GATE_REGION.x0);
    expect(gates.exit?.x).toBeLessThan(GATE_REGION.x1);
    expect(gates.exit?.y).toBeGreaterThan(GATE_REGION.y0);
    expect(gates.exit?.y).toBeLessThan(GATE_REGION.y1);
  });

  /** The border wall is one cell thick at any corridor width, so a gate is one cell: the doorway the
   *  end's marker stands on. */
  it('cuts a one-cell hole whatever the corridor width', () => {
    const state = makeState(24, 24);
    const { gates } = generateMaze({ state, execute: simpleExecutor(state) }, {
      seed: 42, maxElevation: 1, corridorWidth: 3, region: gateRegionCells(), mazeGates: {
      entrance: { x: 10, y: 2 },
      exit: { x: 10, y: 18 },
    } });

    const runs = openings(state);
    expect(runs.length).toBe(2);
    expect(runs.map(r => r.length)).toEqual([1, 1]);
    const cut = runs.map(r => `${r[0]!.x},${r[0]!.y}`).sort();
    expect([gates.entrance, gates.exit].map(g => `${g!.x},${g!.y}`).sort()).toEqual(cut);
  });

  it('keeps gated walls rule-valid through the real executor', () => {
    const state = makeState(40, 40);
    for (let i = 0; i < 40; i++) {
      setZone(state, i, 0, CellZone.Beach);
      setZone(state, i, 39, CellZone.Beach);
      setZone(state, 0, i, CellZone.Beach);
      setZone(state, 39, i, CellZone.Beach);
    }
    const bus = new EventBus<EditorEvents>();
    let fails = 0;
    bus.on('validation-failed', () => { fails++; });
    const exec = createExecutor(state, createDefaultRegistry(), bus);
    const start = exec.beginStroke();
    const { placed, skipped } = generateMaze({ state, execute: (c) => exec.execute(c) }, {
      seed: 7, maxElevation: 3, corridorWidth: 2, region: null, mazeGates: {
      entrance: { x: 20, y: 20 },
      exit: { x: 1, y: 20 },
    } });
    expect(start.commit()).toEqual([]);
    expect(placed).toBeGreaterThan(0);
    expect(skipped).toBe(0);
    expect(fails).toBe(0);
  });

  it('leaves out a wall whose only off-grass neighbour is the up-left diagonal', () => {
    const state = makeState(40, 40);
    // Lone beach cells: the cell down-right of each sees grass up and left, beach only on the diagonal.
    const beach = [[9, 9], [14, 21], [25, 12], [30, 28], [11, 31], [21, 5], [5, 17], [27, 33]] as const;
    for (const [x, y] of beach) setZone(state, x, y, CellZone.Beach);
    const bus = new EventBus<EditorEvents>();
    let fails = 0;
    bus.on('validation-failed', () => { fails++; });
    const exec = createExecutor(state, createDefaultRegistry(), bus);
    const { placed, skipped } = generateMaze({ state, execute: (c) => exec.execute(c) }, {
      seed: 7, maxElevation: 2, corridorWidth: 1, region: null,
    });
    expect(placed).toBeGreaterThan(0);
    expect(skipped).toBe(0);
    expect(fails).toBe(0);
    for (const [x, y] of beach) expect(getCell(state.cells, x + 1, y + 1)?.terrain ?? null).toBeNull();
  });
});

describe('Maze generator', () => {
  it('generates maze within an L-shaped region', () => {
    const state = makeState(20, 20);
    const region = [];
    for (let y = 2; y <= 8; y++)
      for (let x = 2; x <= 8; x++)
        region.push({ x, y });
    for (let y = 2; y <= 4; y++)
      for (let x = 9; x <= 12; x++)
        region.push({ x, y });

    const result = generateMaze({ state, execute: simpleExecutor(state) }, { seed: 42, maxElevation: 1, corridorWidth: 1, region: region });
    expect(result.placed).toBeGreaterThan(0);

    const regionSet = new Set(region.map(c => `${c.x},${c.y}`));
    for (let y = 0; y < 20; y++) {
      for (let x = 0; x < 20; x++) {
        const cell = getCell(state.cells, x, y);
        if (cell?.terrain && !regionSet.has(`${x},${y}`)) {
          throw new Error(`Mountain placed outside region at (${x},${y})`);
        }
      }
    }
  });

  it('handles disconnected region (fills at least one component)', () => {
    const state = makeState(20, 20);
    const region = [];
    for (let y = 2; y <= 5; y++)
      for (let x = 2; x <= 5; x++)
        region.push({ x, y });
    for (let y = 12; y <= 15; y++)
      for (let x = 12; x <= 15; x++)
        region.push({ x, y });

    const result = generateMaze({ state, execute: simpleExecutor(state) }, { seed: 42, maxElevation: 1, corridorWidth: 1, region: region });
    expect(result.placed).toBeGreaterThan(0);
  });

  it('generates maze for full map when no region specified', () => {
    const state = makeState(15, 15);
    const result = generateMaze({ state, execute: simpleExecutor(state) }, { seed: 42, maxElevation: 1, corridorWidth: 1, region: null });
    expect(result.placed).toBeGreaterThan(0);
  });

  // An edge wall on the beach border would trip V-ZONE-01 and leave a higher layer floating.
  it('produces rule-valid terrain on a bordered map at every elevation (no zone / floating errors)', () => {
    for (const maxElev of [1, 2, 3]) {
      const state = makeState(40, 40);
      for (let i = 0; i < 40; i++) {
        setZone(state, i, 0, CellZone.Beach);
        setZone(state, i, 39, CellZone.Beach);
        setZone(state, 0, i, CellZone.Beach);
        setZone(state, 39, i, CellZone.Beach);
      }
      const bus = new EventBus<EditorEvents>();
      let fails = 0;
      bus.on('validation-failed', () => { fails++; });
      const exec = createExecutor(state, createDefaultRegistry(), bus);
      const start = exec.beginStroke();
      const { placed, skipped } = generateMaze({ state, execute: (c) => exec.execute(c) }, { seed: 42, maxElevation: maxElev, corridorWidth: 1, region: null });
      const postViol = start.commit().length;
      expect(placed, `maxElev ${maxElev} placed`).toBeGreaterThan(0);
      expect(skipped, `maxElev ${maxElev} skipped`).toBe(0);
      expect(fails, `maxElev ${maxElev} rejected commands`).toBe(0);
      expect(postViol, `maxElev ${maxElev} post-stroke`).toBe(0);
    }
  });

});

/**
 * The way between the ends, read off the map the run left, covers the corridor's whole width, not a
 * one-cell line down its middle.
 */
describe('the way between the ends', () => {
  const key = (c: MacroCoord): string => `${c.x},${c.y}`;
  const ends = { entrance: { x: GATE_REGION.x0, y: 10 }, exit: { x: GATE_REGION.x1, y: 10 } };
  const onRing = (c: MacroCoord): boolean => c.x === GATE_REGION.x0 || c.y === GATE_REGION.y0
    || c.x === GATE_REGION.x1 || c.y === GATE_REGION.y1;

  it('is the route itself where a corridor is one cell wide', () => {
    const state = makeState(24, 24);
    const { standing: left } = generateMaze(
      { state, execute: simpleExecutor(state) }, { seed: 42, maxElevation: 1, corridorWidth: 1, region: gateRegionCells(), mazeGates: ends },
    );
    const walk = standingMazeWay(state, left!);
    expect(walk).not.toBeNull();
    for (let i = 1; i < walk!.length; i++) {
      const step = Math.abs(walk![i]!.x - walk![i - 1]!.x) + Math.abs(walk![i]!.y - walk![i - 1]!.y);
      expect(step, 'one walk, cell by cell').toBe(1);
    }
  });

  it('fills a wider corridor across its whole width, and never a wall', () => {
    const state = makeState(24, 24);
    const { standing: left } = generateMaze(
      { state, execute: simpleExecutor(state) }, { seed: 42, maxElevation: 1, corridorWidth: 3, region: gateRegionCells(), mazeGates: ends },
    );
    const walk = standingMazeWay(state, left!);
    expect(walk).not.toBeNull();
    const shown = new Set(walk!.map(key));

    for (const c of walk!) expect(getCell(state.cells, c.x, c.y)?.terrain ?? null).toBeNull();

    // Off the one-cell gate in the ring, every drawn cell lies inside a full 3x3 of the drawn way.
    const inBlock = (c: MacroCoord): boolean =>
      [0, -1, -2].some((ox) => [0, -1, -2].some((oy) =>
        [0, 1, 2].every((dx) => [0, 1, 2].every((dy) => shown.has(key({ x: c.x + ox + dx, y: c.y + oy + dy }))))));
    for (const c of walk!.filter((cell) => !onRing(cell))) {
      expect({ cell: key(c), filled: inBlock(c) }).toEqual({ cell: key(c), filled: true });
    }
  });
});

/** How many cells the shortest walk between two cells of a finished maze visits over the field's
 *  corridors, both ends included, or null with no route. */
function walkLength(field: MazeField, a: MacroCoord, b: MacroCoord): number | null {
  const key = (c: MacroCoord): string => `${c.x},${c.y}`;
  const steps = new Map<string, number>([[key(a), 1]]);
  const queue: MacroCoord[] = [a];
  for (let head = 0; head < queue.length; head++) {
    const at = queue[head]!;
    if (key(at) === key(b)) return steps.get(key(at))!;
    for (const [dx, dy] of STEPS) {
      const next = { x: at.x + dx, y: at.y + dy };
      if (steps.has(key(next)) || !field.walkable(next.x, next.y)) continue;
      steps.set(key(next), steps.get(key(at))! + 1);
      queue.push(next);
    }
  }
  return null;
}

/** The real shipped map: a grass disc inside beach inside sea, with the locked plaza in the middle. */
function islandState(file = 'hexia.json'): GridState {
  const template = JSON.parse(readFileSync(`src/config/maps/${file}`, 'utf8')) as MapTemplate;
  const cells = createGrid(template);
  const objects = new Map();
  const plaza = (templateLandmarkObjects(template)[0] ?? null);
  if (plaza) objects.set(plaza.id, plaza);
  return { template, cells, objects, objectsVersion: 0, cellsVersion: 0, lockedLayers: new Set() };
}

/**
 * The surface a person could stand on here, or null. The ground is what `agent/tools/reading/quality.ts` and
 * `tools/placement/analysis.ts` walk: a buildable zone with no water. The height comes through
 * `realSurface` because a Γ patch is cosmetic above its base; a raw `terrain.elevation` would read a
 * fillet as a wall.
 */
function standing(state: GridState, x: number, y: number): number | null {
  const cell = getCell(state.cells, x, y);
  if (!cell || !isBuildableZone(cell.zone)) return null;
  if (realSurface(cell.terrain)?.type === TerrainType.Water) return null;
  return surfaceElevation(cell.terrain);
}

const STEPS: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** `field` with a door cut at each of `cells`. */
const holed = (field: MazeField, ...cells: MacroCoord[]): MazeField =>
  ({ ...field, walkable: (x, y) => field.walkable(x, y) || cells.some((c) => c.x === x && c.y === y) });

/**
 * A route from `from` to `to` that never enters the maze's rectangle except at those two gates, or null.
 * A step needs both cells at the same elevation; a maze has no ramps, so a raised wall is a wall.
 */
function routeAroundOutside(
  state: GridState, fp: { origin: MacroCoord; dims: { mazeW: number; mazeH: number } }, from: MacroCoord, to: MacroCoord,
): MacroCoord[] | null {
  const { origin, dims } = fp;
  const inMaze = (x: number, y: number): boolean =>
    x >= origin.x && x < origin.x + dims.mazeW && y >= origin.y && y < origin.y + dims.mazeH;
  const key = (c: MacroCoord): string => `${c.x},${c.y}`;
  const goal = key(to);
  const prev = new Map<string, MacroCoord | null>([[key(from), null]]);
  const queue: MacroCoord[] = [from];
  for (let head = 0; head < queue.length; head++) {
    const at = queue[head]!;
    if (key(at) === goal) {
      const route: MacroCoord[] = [];
      for (let c: MacroCoord | null | undefined = at; c; c = prev.get(key(c))) route.push(c);
      return route.reverse();
    }
    const here = standing(state, at.x, at.y);
    if (here === null) continue;
    for (const [dx, dy] of STEPS) {
      const next = { x: at.x + dx, y: at.y + dy };
      if (prev.has(key(next))) continue;
      if (standing(state, next.x, next.y) !== here) continue;
      if (inMaze(next.x, next.y) && key(next) !== goal) continue;
      prev.set(key(next), at);
      queue.push(next);
    }
  }
  return null;
}

/** A square of grass clear of the plaza. */
function regionCells(x0 = 30, y0 = 20, x1 = 70, y1 = 60): MacroCoord[] {
  const cells: MacroCoord[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cells.push({ x, y });
  return cells;
}

/** Lays a maze through the live rule registry in one stroke, at the panel's default ends. */
function mazeOnIsland(seed: number, region: MacroCoord[] | null) {
  const state = islandState();
  const exec = makeExecutor(state);
  const start = exec.beginStroke();
  const fp = mazeFootprint(state, region, 1)!;
  const result = generateMaze({ state, execute: (c: Command) => exec.execute(c) }, {
    seed: seed, maxElevation: 3, corridorWidth: 1, region: region, mazeGates: defaultMazeGates(fp),
  });
  const violations = start.commit();
  return { state, fp, violations, ...result };
}

/** The cells of the locked plaza on the island. */
function plazaCells(state: GridState): MacroCoord[] {
  const plaza: MacroCoord[] = [];
  for (const obj of state.objects.values()) {
    if (!obj.locked) continue;
    const rect = objectRect(obj);
    for (let y = Math.floor(rect.y); y < Math.ceil(rect.y + rect.h); y++) {
      for (let x = Math.floor(rect.x); x < Math.ceil(rect.x + rect.w); x++) plaza.push({ x, y });
    }
  }
  return plaza;
}

/** A region round the plaza, so the maze's rectangle holds it. */
function aroundPlaza(state: GridState): MacroCoord[] {
  const plaza = plazaCells(state);
  const cx = Math.round(plaza.reduce((s, c) => s + c.x, 0) / plaza.length);
  const cy = Math.round(plaza.reduce((s, c) => s + c.y, 0) / plaza.length);
  return regionCells(cx - 20, cy - 20, cx + 20, cy + 20);
}

describe('Maze endpoints: no walk-around', () => {
  it('[GEN-07] gives no walkable route that skips the maze between the panel\'s default ends', () => {
    for (const seed of [1, 7, 42, 99, 2026]) {
      const { state, fp, gates, violations } = mazeOnIsland(seed, regionCells());
      expect(violations, `seed ${seed} post-stroke violations`).toEqual([]);
      expect(gates.entrance).not.toBeNull();
      expect(gates.exit).not.toBeNull();

      const around = routeAroundOutside(state, fp, gates.entrance!, gates.exit!);
      const shown = around?.slice(0, 8).map(c => `(${c.x},${c.y})`).join(' ');
      expect(around, `seed ${seed}: walked around the maze in ${around?.length} steps: ${shown}...`).toBeNull();
    }
  });

  it('and none between the generator\'s own ends, in from the edge and out at the plaza', () => {
    for (const seed of [1, 7, 42, 99, 2026]) {
      const state = islandState();
      const region = aroundPlaza(state);
      const exec = makeExecutor(state);
      const start = exec.beginStroke();
      const fp = mazeFootprint(state, region, 1)!;
      const { gates } = generateMaze({ state, execute: (c: Command) => exec.execute(c) }, { seed, maxElevation: 3, corridorWidth: 1, region });
      expect(start.commit(), `seed ${seed} post-stroke violations`).toEqual([]);
      expect(gates.entrance).not.toBeNull();
      expect(gates.exit).not.toBeNull();
      expect(routeAroundOutside(state, fp, gates.entrance!, gates.exit!), `seed ${seed}`).toBeNull();
    }
  });

  // The guarantee rests on this: the border ring seals the maze except at the way in.
  it('is entered only at its way in', () => {
    const { state, fp, gates } = mazeOnIsland(1, regionCells());
    const { origin: o, dims: d } = fp;
    const inMaze = (x: number, y: number): boolean => x >= o.x && x < o.x + d.mazeW && y >= o.y && y < o.y + d.mazeH;
    const waysIn: string[] = [];
    for (let y = o.y; y < o.y + d.mazeH; y++) for (let x = o.x; x < o.x + d.mazeW; x++) {
      const here = standing(state, x, y);
      if (here === null) continue;
      if (STEPS.some(([dx, dy]) => !inMaze(x + dx, y + dy) && standing(state, x + dx, y + dy) === here)) waysIn.push(`${x},${y}`);
    }
    expect(waysIn).toEqual([`${gates.entrance!.x},${gates.entrance!.y}`]);
  });
});

/** The field as the finished map shows it: a walker's ground rather than the generator's lattice. */
function fieldOf(
  state: GridState, fp: { origin: MacroCoord; dims: { mazeW: number; mazeH: number } }, region: MacroCoord[] | null = null,
): MazeField {
  const { origin: o, dims: d } = fp;
  const inRegion = region ? new Set(region.map((c) => `${c.x},${c.y}`)) : null;
  const laid = (x: number, y: number): boolean => x >= o.x && y >= o.y && x < o.x + d.mazeW && y < o.y + d.mazeH
    && isBuildableZone(getCell(state.cells, x, y)?.zone ?? CellZone.Void) && (!inRegion || inRegion.has(`${x},${y}`));
  return {
    origin: fp.origin,
    dims: fp.dims,
    laid,
    walkable: (x, y) => laid(x, y) && standing(state, x, y) === 0,
  };
}

/** Vertices and 4-adjacency edges over everything a walker can stand on inside the maze. */
function graph(state: GridState, fp: { origin: MacroCoord; dims: { mazeW: number; mazeH: number } }) {
  const { origin: o, dims: d } = fp;
  const cells: MacroCoord[] = [];
  for (let y = o.y; y < o.y + d.mazeH; y++) {
    for (let x = o.x; x < o.x + d.mazeW; x++) if (standing(state, x, y) === 0) cells.push({ x, y });
  }
  const inSet = new Set(cells.map(c => `${c.x},${c.y}`));
  let edges = 0;
  for (const c of cells) {
    if (inSet.has(`${c.x + 1},${c.y}`)) edges++;
    if (inSet.has(`${c.x},${c.y + 1}`)) edges++;
  }
  const seen = new Set([`${cells[0]!.x},${cells[0]!.y}`]);
  const queue = [cells[0]!];
  for (let head = 0; head < queue.length; head++) {
    const at = queue[head]!;
    for (const [dx, dy] of STEPS) {
      const k = `${at.x + dx},${at.y + dy}`;
      if (!inSet.has(k) || seen.has(k)) continue;
      seen.add(k);
      queue.push({ x: at.x + dx, y: at.y + dy });
    }
  }
  return { vertices: cells.length, edges, connected: seen.size === cells.length };
}

describe('Maze endpoints', () => {
  /**
   * With an end inside the maze, entering is the only way to arrive, and the route is unique when the
   * maze plus its one hole is a tree: connected, with one vertex more than it has edges.
   */
  it('[GEN-07] leaves exactly one route from the way in to a destination inside', () => {
    const state = islandState();
    const region = regionCells();
    const exec = makeExecutor(state);
    const start = exec.beginStroke();
    const fp = mazeFootprint(state, region, 1)!;
    const { gates } = generateMaze({ state, execute: (c: Command) => exec.execute(c) }, {
      seed: 3, maxElevation: 3, corridorWidth: 1, region: region, mazeGates: {
      entrance: { x: fp.origin.x, y: fp.origin.y + (fp.dims.mazeH >> 1) },
      exit: { x: fp.origin.x + (fp.dims.mazeW >> 1), y: fp.origin.y + (fp.dims.mazeH >> 1) },
    } });
    expect(start.commit()).toEqual([]);

    const field = fieldOf(state, fp);
    const walk = walkLength(field, gates.entrance!, gates.exit!);
    expect(walk).not.toBeNull();
    expect(walk!).toBeGreaterThan(2);

    const g = graph(state, fp);
    expect(g.connected).toBe(true);
    expect(g.edges).toBe(g.vertices - 1);
  });

  /** The way is drawn at every corridor width, one-wide included. */
  it('finds a way between the ends, at a wide corridor and at the one-wide default alike', () => {
    for (const cw of [1, 3]) {
      const state = makeState(28, 28);
      const region: MacroCoord[] = [];
      for (let y = 2; y <= 24; y++) for (let x = 2; x <= 24; x++) region.push({ x, y });
      const exec = makeExecutor(state);
      const start = exec.beginStroke();
      const { gates, standing: left } = generateMaze(
        { state, execute: (c: Command) => exec.execute(c) }, { seed: 11, maxElevation: 3, corridorWidth: cw, region: region },
      );
      start.commit();

      const way = standingMazeWay(state, left!);
      expect(way, `a way exists (cw ${cw})`).not.toBeNull();
      const drawn = new Set(way!.map((c) => `${c.x},${c.y}`));
      expect(drawn.has(`${gates.entrance!.x},${gates.entrance!.y}`), 'from the entrance').toBe(true);
      expect(drawn.has(`${gates.exit!.x},${gates.exit!.y}`), 'to the exit').toBe(true);
      // Every cell of it is ground a walker can stand on, the two opened doors included.
      for (const c of way!) expect(`open:${standing(state, c.x, c.y) === 0}`, `${c.x},${c.y}`).toBe('open:true');
    }
  });

  it('defaults to the longest walk the maze holds when nothing is there to reach', () => {
    const state = makeState(28, 28);
    const region: MacroCoord[] = [];
    for (let y = 2; y <= 24; y++) for (let x = 2; x <= 24; x++) region.push({ x, y });
    const exec = makeExecutor(state);
    const start = exec.beginStroke();
    const fp = mazeFootprint(state, region, 1)!;
    const { gates } = generateMaze({ state, execute: (c: Command) => exec.execute(c) }, { seed: 11, maxElevation: 3, corridorWidth: 1, region: region });
    start.commit();

    const field = fieldOf(state, fp);
    const chosen = walkLength(field, gates.entrance!, gates.exit!)!;
    expect(chosen).toBeGreaterThan(0);

    // Every other pair of ring cells a hole could be cut in (a drop there resolves to itself),
    // measured the same way.
    const { origin: o, dims: d } = field;
    const ring: MacroCoord[] = [];
    for (let x = o.x; x < o.x + d.mazeW; x++) ring.push({ x, y: o.y }, { x, y: o.y + d.mazeH - 1 });
    for (let y = o.y + 1; y < o.y + d.mazeH - 1; y++) ring.push({ x: o.x, y }, { x: o.x + d.mazeW - 1, y });
    const holes = ring.filter((c) => {
      const end = resolveEnd(field, c);
      return end?.kind === 'hole' && end.cell.x === c.x && end.cell.y === c.y;
    });
    expect(holes.length).toBeGreaterThan(2);
    for (const a of holes) {
      for (const b of holes) {
        if (a === b) continue;
        const walk = walkLength(holed(field, a, b), a, b);
        if (walk !== null) expect(walk).toBeLessThanOrEqual(chosen);
      }
    }
  });

  it('puts the destination on the corridor touching the plaza, and builds nothing on it', () => {
    const state = islandState();
    // The plaza is an object on grass, not a zone, so its footprint is what the test and the
    // generator read.
    const plaza = plazaCells(state);
    expect(plaza.length).toBeGreaterThan(0);
    const square = new Set(plaza.map(c => `${c.x},${c.y}`));
    const region = aroundPlaza(state);

    const exec = makeExecutor(state);
    const start = exec.beginStroke();
    const { gates } = generateMaze({ state, execute: (c: Command) => exec.execute(c) }, { seed: 5, maxElevation: 3, corridorWidth: 1, region: region });
    expect(start.commit()).toEqual([]);

    const exit = gates.exit!;
    expect(getCell(state.cells, exit.x, exit.y)?.terrain ?? null).toBeNull();
    const touchesSquare = STEPS.some(([dx, dy]) => square.has(`${exit.x + dx},${exit.y + dy}`));
    expect(touchesSquare).toBe(true);
    expect(square.has(`${exit.x},${exit.y}`)).toBe(false);
    // The way in is a hole in the boundary, not a second destination.
    const fp = mazeFootprint(state, region, 1)!;
    const onRing = gates.entrance!.x === fp.origin.x || gates.entrance!.y === fp.origin.y
      || gates.entrance!.x === fp.origin.x + fp.dims.mazeW - 1
      || gates.entrance!.y === fp.origin.y + fp.dims.mazeH - 1;
    expect(onRing).toBe(true);
  });

  /**
   * On the real map the rectangle covers sea and sand; the carve keeps to the island's ground, so ends
   * dropped anywhere around it are joined through the maze.
   */
  it('lands every asked-for pair where a walk exists between them, on the real map', () => {
    const askedPairs: Array<{ entrance: MacroCoord; exit: MacroCoord }> = [
      { entrance: { x: 0, y: 0 }, exit: { x: 500, y: 500 } },
      { entrance: { x: 0, y: 200 }, exit: { x: 90, y: 3 } },
      { entrance: { x: 40, y: 0 }, exit: { x: 45, y: 60 } },
    ];
    for (const [i, asked] of askedPairs.entries()) {
      const state = islandState();
      const exec = makeExecutor(state);
      const start = exec.beginStroke();
      const fp = mazeFootprint(state, null, 1)!;
      const { gates, standing: left } = generateMaze(
        { state, execute: (c: Command) => exec.execute(c) }, { seed: 7 + i, maxElevation: 3, corridorWidth: 1, region: null, mazeGates: asked },
      );
      start.commit();
      const walk = standingMazeWay(state, left!);

      expect(gates.entrance, `pair ${i}: entrance landed`).toBeTruthy();
      expect(gates.exit, `pair ${i}: exit landed`).toBeTruthy();
      const field = fieldOf(state, fp);
      const length = walkLength(field, gates.entrance!, gates.exit!);
      expect(length, `pair ${i}: a walk joins the pair`).not.toBeNull();

      // The way runs only over the ground the run laid and never over a wall.
      expect(walk, `pair ${i}: a way is read off the map`).toBeTruthy();
      const laid = new Set(left!.cells.map((c) => `${c.x},${c.y}`));
      const gateCells = new Set([gates.entrance, gates.exit].filter(Boolean).map((g) => `${g!.x},${g!.y}`));
      for (const c of walk!) {
        expect(`laid:${laid.has(`${c.x},${c.y}`)}`, `pair ${i}: way cell ${c.x},${c.y}`).toBe('laid:true');
        expect(`wall:${!!getCell(state.cells, c.x, c.y)?.terrain && !gateCells.has(`${c.x},${c.y}`)}`).toBe('wall:false');
      }
    }
  });
});

describe('Maze ends that keep their roles', () => {
  const square = (x0: number, y0: number, x1: number, y1: number): MacroCoord[] => {
    const cells: MacroCoord[] = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cells.push({ x, y });
    return cells;
  };

  it('[GEN-07] joins two ends outside the maze through the maze, never around it', () => {
    const state = makeState(24, 24);
    const { standing: left } = generateMaze({ state, execute: simpleExecutor(state) }, {
      seed: 5, maxElevation: 1, corridorWidth: 1, region: gateRegionCells(),
      mazeGates: { entrance: { x: 0, y: 9 }, exit: { x: 23, y: 13 } },
    });
    const walk = standingMazeWay(state, left!);
    expect(walk).not.toBeNull();
    const { x0, y0, x1, y1 } = GATE_REGION;
    for (const c of walk!) {
      expect(c.x >= x0 && c.x <= x1 && c.y >= y0 && c.y <= y1, `${c.x},${c.y} inside the maze`).toBe(true);
      expect(getCell(state.cells, c.x, c.y)?.terrain ?? null, `${c.x},${c.y} open`).toBeNull();
    }
  });

  it('opens its gates at the asked cells when they came from the lattice', () => {
    const state = islandState();
    const fp = mazeFootprint(state, null, 1)!;
    const lattice = latticeField(state, fp, null);
    const drops = [{ x: 0, y: 0 }, { x: fp.origin.x + 5, y: fp.origin.y + fp.dims.mazeH + 3 }, { x: fp.origin.x + 9, y: fp.origin.y + 9 }];
    const asked = drops.map((d) => resolveEnd(lattice, d)!.cell);
    const { gates } = generateMaze({ state, execute: simpleExecutor(state) }, {
      seed: 8, maxElevation: 1, corridorWidth: 1, region: null, mazeGates: { entrance: asked[0]!, exit: asked[1]! },
    });
    expect(gates).toEqual({ entrance: asked[0], exit: asked[1] });
    const inside = generateMaze({ state: islandState(), execute: simpleExecutor(islandState()) }, {
      seed: 8, maxElevation: 1, corridorWidth: 1, region: null, mazeGates: { entrance: asked[0]!, exit: asked[2]! },
    });
    expect(inside.gates.exit).toEqual(asked[2]);
  });

  it('reports no way where the planet splits the carve', () => {
    const state = makeState(24, 24);
    for (let x = 0; x < 24; x++) setZone(state, x, 10, CellZone.Beach);
    const { standing: left, placed } = generateMaze({ state, execute: simpleExecutor(state) }, {
      seed: 5, maxElevation: 1, corridorWidth: 1, region: gateRegionCells(),
      mazeGates: { entrance: { x: 9, y: 0 }, exit: { x: 9, y: 23 } },
    });
    expect(placed, 'the maze is laid').toBeGreaterThan(0);
    expect(standingMazeWay(state, left!)).toBeNull();
  });

  it("takes the painted region's edge as the maze's edge", () => {
    const state = makeState(24, 24);
    const region = [...square(2, 2, 18, 10), ...square(2, 11, 10, 18)];
    const inRegion = new Set(region.map((c) => `${c.x},${c.y}`));
    const { gates } = generateMaze({ state, execute: simpleExecutor(state) }, {
      seed: 5, maxElevation: 1, corridorWidth: 1, region, mazeGates: { entrance: { x: 15, y: 15 }, exit: null },
    });
    const at = gates.entrance!;
    expect(inRegion.has(`${at.x},${at.y}`), 'the door is in the region').toBe(true);
    const beside = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => !inRegion.has(`${at.x + dx!},${at.y + dy!}`));
    expect(beside, 'on its border').toBe(true);
  });
});
