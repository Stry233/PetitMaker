/** Road drag and network acceptance: complete previews, connectivity, materials, widths, refusals and undo. */
import { placeObjectCommand } from '../../../../core/model/command-build';
import { describe, expect, it } from 'vitest';
import { CommandExecutor } from '../../../../core/commands/command-executor';
import { categoryOf, getCatalogByCategory } from '../../../../state/catalog/catalog';
import { getObjectIndex } from '../../../../state/objects/object-index';
import { objectRect } from '../../../../state/objects/object-geometry';
import { generateObjectId } from '../../../../core/model/object-id';
import { MacroTool } from '../../../../tools/pointer/macros/macro-tool';
import { applyMacro, type MacroOpts } from '../../../../tools/macros';
import { previewMacro } from '../../../../tools/macros/runtime/preview';
import { gateTerminalCells } from '../../../../tools/macros/roads/route';
import { crossingExitCells } from '../../../../tools/macros/roads/network';
import { layRoadNetwork, type RoadNetworkResult } from '../../../../tools/macros/roads/roads';
import type { MacroContext } from '../../../../tools/macros/context';
import { buildingGate } from '../../../../tools/placement/object';
import { crossingEnds } from '../../../../tools/placement/crossings';
import { NEIGHBORS4 } from '../../../../core/grid/directions';
import { cellKey } from '../../../../core/grid/rect';
import { templateLandmarkObjects } from '../../../../core/model/planet/landmarks';
import { ANCHOR_LANDMARK } from '../../../_support/anchor';
import { clearAllObjects } from '../../../../tools/generation';
import { bumpObjectsVersion, cloneGridState } from '../../../../core/model/grid-model';
import { makeState, setTerrain, makeExecutor } from '../../../_support/map-state';
import { makeToolCtx, type ToolCtxOver } from '../../../_support/tool-ctx';
import type { HostedToolContext } from '../../../../tools/pointer/manager/host';
import { CommandType, TerrainType, type Command, type GridState, type MacroCoord, type PlacedObject, type Rotation } from '../../../../core/model/types';
import { defaultConfig, type GenerateConfig } from '../../../../tools/generation/recipe';
import { CellZone } from '../../../../core/game/zones';
import { cell, point } from '../../../_support/grid';
import { generateWith } from '../../../_support/generation';
import { ItemCategory } from '../../../../config/catalog/categories';

const SIZE = 45;
const SHORE = 3;
const ISLAND = 96;

interface Kit { state: GridState; executor: CommandExecutor; registry: ReturnType<CommandExecutor['getRegistry']> }

/** An open, flat, buildable map with a sea border. */
function makeKit(size = SIZE): Kit {
  const state = makeState(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (x < SHORE || y < SHORE || x >= size - SHORE || y >= size - SHORE) state.cells[y]![x]!.zone = CellZone.Void;
    }
  }
  const executor = makeExecutor(state);
  return { state, executor, registry: executor.getRegistry() };
}

/** A generated planet, terrain only, cached per seed and handed out as a clone. */
const islands = new Map<number, GridState>();
function generatedIsland(seed: number): Kit {
  let base = islands.get(seed);
  if (!base) {
    base = makeState(ISLAND, ISLAND);
    const exec = makeExecutor(base);
    const config: GenerateConfig = defaultConfig('designed', { maxElevation: 5, seed });
    const state = base;
    exec.transaction({ silent: true }, () => {
      generateWith(state, exec, config);
      clearAllObjects({ state, execute: (c: Command) => exec.execute(c) });
    });
    exec.beginStroke().commit();
    islands.set(seed, base);
  }
  const state = cloneGridState(base);
  const executor = makeExecutor(state);
  return { state, executor, registry: executor.getRegistry() };
}

/** A 4-wide water strip capped top and bottom by mountain, so the only way across is a bridge. */
function ford(kit: Kit): void {
  for (let y = 0; y < SIZE; y++) {
    for (let x = 20; x <= 23; x++) {
      if (y < 15 || y > 24) setTerrain(kit.state, x, y, TerrainType.Mountain, 1);
      else setTerrain(kit.state, x, y, TerrainType.Water, 0);
    }
  }
}

/** The southern half of the map one level up: a route from north to south has to ramp. */
function terrace(kit: Kit): void {
  for (let y = 24; y < SIZE - SHORE; y++) for (let x = SHORE; x < SIZE - SHORE; x++) {
    setTerrain(kit.state, x, y, TerrainType.Mountain, 1);
  }
}

function place(kit: Kit, catalogId: string, cell: { x: number; y: number }, rotation: Rotation = 0, elevation = 0): PlacedObject {
  const { x, y } = cell;
  const obj: PlacedObject = { id: generateObjectId(), catalogId, position: { x, y }, rotation, elevation };
  const r = kit.executor.execute(placeObjectCommand(obj));
  expect(r.success, `place ${catalogId}@${x},${y}: ${r.errors?.[0]?.message ?? ''}`).toBe(true);
  return kit.state.objects.get(obj.id)!;
}

const at = (x: number, y: number): MacroCoord => ({ x, y });
const key = (c: MacroCoord): string => `${c.x},${c.y}`;

/** With no worker installed `previewMacroAsync` resolves on a microtask, so one macrotask lands it. */
const settle = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

function roadObjects(state: GridState): PlacedObject[] {
  return [...state.objects.values()].filter((o) => categoryOf(o) === ItemCategory.Road);
}

function crossings(state: GridState): PlacedObject[] {
  return [...state.objects.values()]
    .filter((o) => categoryOf(o) === ItemCategory.Bridge || categoryOf(o) === ItemCategory.Ramp);
}

function pavedCells(state: GridState): Set<string> {
  const paved = new Set<string>();
  for (const o of roadObjects(state)) {
    const r = objectRect(o);
    for (let y = Math.floor(r.y); y < r.y + r.h; y++) for (let x = Math.floor(r.x); x < r.x + r.w; x++) paved.add(`${x},${y}`);
  }
  return paved;
}

function decorations(state: GridState): PlacedObject[] {
  return [...state.objects.values()].filter((o) => {
    const cat = categoryOf(o);
    return cat === ItemCategory.Tree || cat === ItemCategory.Flora;
  });
}

/**
 * Every cell a walk along the map's roads may use: pavement, each crossing deck and the ring around it.
 * The `flat` trait refuses a road tile at a deck's transition, so a one-cell bare apron is expected.
 */
function roadWalk(state: GridState): Set<string> {
  const cells = new Set<string>();
  const aprons: string[] = [];
  for (const o of state.objects.values()) {
    const cat = categoryOf(o);
    const crossing = cat === ItemCategory.Bridge || cat === ItemCategory.Ramp;
    if (cat !== ItemCategory.Road && !crossing) continue;
    const r = objectRect(o);
    for (let y = Math.floor(r.y); y < r.y + r.h; y++) for (let x = Math.floor(r.x); x < r.x + r.w; x++) {
      cells.add(`${x},${y}`);
      if (crossing) aprons.push(`${x + 1},${y}`, `${x - 1},${y}`, `${x},${y + 1}`, `${x},${y - 1}`);
    }
  }
  for (const a of aprons) cells.add(a);
  return cells;
}

/** The 4-connected pieces of `cells`, largest first. */
function components(cells: ReadonlySet<string>): string[][] {
  const seen = new Set<string>();
  const out: string[][] = [];
  for (const start of cells) {
    if (seen.has(start)) continue;
    seen.add(start);
    const queue = [start], comp: string[] = [];
    while (queue.length) {
      const k = queue.pop()!;
      comp.push(k);
      const [x, y] = k.split(',').map(Number) as [number, number];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]) {
        const nk = `${x + dx},${y + dy}`;
        if (cells.has(nk) && !seen.has(nk)) { seen.add(nk); queue.push(nk); }
      }
    }
    out.push(comp);
  }
  return out.sort((a, b) => b.length - a.length);
}

/** Which piece the road nearest `target` belongs to, or -1 when none stands within `slack` cells,
 *  since the planner snaps a tap to the nearest cell a road can stand on. */
function pieceAt(comps: string[][], target: MacroCoord, slack = 2): number {
  for (let i = 0; i < comps.length; i++) {
    for (const k of comps[i]!) {
      const [x, y] = k.split(',').map(Number) as [number, number];
      if (Math.abs(x - target.x) + Math.abs(y - target.y) <= slack) return i;
    }
  }
  return -1;
}

/** The endpoints are joined by one piece of road. */
function expectJoined(state: GridState, from: MacroCoord, to: MacroCoord): void {
  const comps = components(roadWalk(state));
  const a = pieceAt(comps, from), b = pieceAt(comps, to);
  expect(a, 'no road stands near the first tap').toBeGreaterThanOrEqual(0);
  expect(b, 'no road stands near the second tap').toBeGreaterThanOrEqual(0);
  expect(a, `the route came out in pieces of ${comps.map((c) => c.length).join(',')} cells`).toBe(b);
}

interface Ghost { cells: MacroCoord[]; losses: MacroCoord[] }

/** A `road-link`-armed context that records every `showGhost` payload and every toast. */
function linkTool(kit: Kit, over: ToolCtxOver = {}): {
  tool: MacroTool; ctx: HostedToolContext; ghosts: Ghost[]; toasts: string[];
} {
  const ghosts: Ghost[] = [];
  const overlay = {
    showGhost({ cells }: { cells: readonly MacroCoord[] }, _color: number, _trim?: unknown, losses?: readonly MacroCoord[]) {
      ghosts.push({ cells: [...cells], losses: losses ? [...losses] : [] });
    },
    showGhostSpans() {}, clearGhost() {}, flashCommit() {},
  };
  const toasts: string[] = [];
  const ctx = makeToolCtx(kit.state, kit.executor, 1, {
    armedMacro: 'road-link', overlay: overlay as unknown as HostedToolContext['overlay'], notify: (text) => { toasts.push(text); }, ...over,
  });
  const tool = new MacroTool();
  tool.onActivate();
  return { tool, ctx, ghosts, toasts };
}

/** A road drag through the actual tool pointer lifecycle. */
async function dragRoad(
  d: { tool: MacroTool; ctx: HostedToolContext }, from: MacroCoord, to: MacroCoord,
): Promise<void> {
  d.tool.onPointerDown(cell(from), point(from as never), d.ctx);
  d.tool.onPointerMove(cell(to), point(to as never), d.ctx);
  await settle();
  d.tool.onPointerUp(cell(to), point(to as never), d.ctx);
}

/** Two taps on the generated planet whose route takes a crossing: the first east-west pair across a
 *  tier step that a link joins over a bridge or a ramp. Throws when the planet offers none. */
function pairOverACrossing(): { from: MacroCoord; to: MacroCoord } {
  const probe = generatedIsland(11);
  const { width: W, height: H } = probe.state.template;
  const standable = (x: number, y: number): number | null => {
    const cell = probe.state.cells[y]?.[x];
    if (!cell || cell.zone !== CellZone.Grass) return null;
    if (cell.terrain && cell.terrain.type !== TerrainType.Mountain) return null;
    return cell.terrain?.elevation ?? 0;
  };
  for (let y = 8; y < H - 8; y += 6) {
    for (let x = 8; x < W - 26; x += 4) {
      const a = standable(x, y);
      if (a === null) continue;
      for (const span of [18, 22, 26]) {
        const b = standable(x + span, y);
        if (b === null || b === a) continue;
        const trial = generatedIsland(11);
        const from = at(x, y), to = at(x + span, y);
        const outcome = applyMacro(trial, 'road-link', { seed: 1, from, at: to });
        if (outcome.changes > 0 && crossings(trial.state).length > 0) return { from, to };
      }
    }
  }
  throw new Error('the fixture no longer offers a pair whose route takes a crossing');
}

/** Standable cells on a coarse lattice of a generated planet, paired east-west at link range, each
 *  pair tried on its own copy until `want` holds. Throws when none does, so a fixture that cannot
 *  pose the question fails rather than passing quietly. */
function pairWhere(
  seed: number,
  want: (outcome: ReturnType<typeof applyMacro>, state: GridState) => boolean,
): { from: MacroCoord; to: MacroCoord } {
  const probe = generatedIsland(seed);
  const { width: W, height: H } = probe.state.template;
  const standable = (x: number, y: number): boolean => {
    const c = probe.state.cells[y]?.[x];
    if (!c || c.zone !== CellZone.Grass) return false;
    return !c.terrain || c.terrain.type === TerrainType.Mountain;
  };
  for (let y = 8; y < H - 8; y += 8) {
    for (let x = 8; x < W - 26; x += 8) {
      if (!standable(x, y)) continue;
      for (const span of [18, 22, 26]) {
        if (!standable(x + span, y)) continue;
        const trial = generatedIsland(seed);
        const from: MacroCoord = { x, y }, to: MacroCoord = { x: x + span, y };
        if (want(applyMacro(trial, 'road-link', { seed: 1, from, at: to }), trial.state)) return { from, to };
      }
    }
  }
  throw new Error('the fixture no longer offers a pair this case can be asked about');
}

/** Pavement stands at or beside both of a deck's entrances; the `flat` trait may leave one bare
 *  doorstep, but a road never within a cell of the deck does not use it. */
function expectPavementAtDeck(state: GridState, deck: PlacedObject): void {
  const paved = new Set(roadObjects(state).map((o) => key(o.position)));
  const near = (c: MacroCoord): boolean => paved.has(key(c))
    || NEIGHBORS4.some(([dx, dy]) => paved.has(key({ x: c.x + dx, y: c.y + dy })));
  const [exitA, exitB] = crossingExitCells(deck);
  for (const end of [exitA, exitB]) {
    expect(end.some(near), `no pavement at the deck end near ${key(end[0]!)}`).toBe(true);
  }
}

function laidBy(kit: Kit, body: () => void): Set<string> {
  const before = new Set(kit.state.objects.keys());
  body();
  const laid = new Set<string>();
  for (const [id, o] of kit.state.objects) if (!before.has(id)) laid.add(key(o.position));
  return laid;
}

describe('acceptance: the ghost promises what the press lays', () => {
  it('gesture 1: the route the bar\'s own material and width would lay, coating losses included', async () => {
    const kit = makeKit();
    // Off the direct line but inside a width-3 dilation's reach, so the dirt tile is a loss.
    const dirt = place(kit, 'path-overgrown-dirt', { x: 20, y: 11 });
    const d = linkTool(kit, { tileMaterial: 'path-cobblestone', brushSize: 3 });

    d.tool.onPointerDown(cell(at(10, 10)), point(at(10, 10)), d.ctx);
    d.tool.onPointerMove(cell(at(30, 10)), point(at(30, 10)), d.ctx);
    await settle();
    const ghost = d.ghosts[d.ghosts.length - 1]!;
    expect(ghost.cells.length).toBeGreaterThan(0);
    expect(ghost.losses.map(key)).toContain(key(dirt.position));

    const laid = laidBy(kit, () => { d.tool.onPointerUp(cell(at(30, 10)), point(at(30, 10)), d.ctx); });
    expect(new Set(ghost.cells.map(key))).toEqual(laid);
    expect(kit.state.objects.has(dirt.id), 'the standing coating was reused rather than replaced').toBe(false);
    const replaced = roadObjects(kit.state).find((o) => o.position.x === 20 && o.position.y === 11);
    expect(replaced?.catalogId, 'the run paved in the bar\'s own material').toBe('path-cobblestone');
  });

  it('gesture 2: a door spur into a standing street', async () => {
    const kit = makeKit();
    for (let x = 8; x <= 34; x++) place(kit, 'path-overgrown-dirt', { x, y: 10 });
    const house = place(kit, 'building-myhouse', { x: 20, y: 24 }, 0);
    const d = linkTool(kit);

    d.tool.onPointerDown(cell(house.position), point(house.position), d.ctx);
    d.tool.onPointerMove(cell(at(20, 10)), point(at(20, 10)), d.ctx);
    await settle();
    const ghost = d.ghosts[d.ghosts.length - 1]!;
    expect(ghost.cells.length).toBeGreaterThan(0);

    const laid = laidBy(kit, () => { d.tool.onPointerUp(cell(at(20, 10)), point(at(20, 10)), d.ctx); });
    expect(new Set(ghost.cells.map(key))).toEqual(laid);
  });

  it('the programmatic network operation commits exactly its previewed footprint', () => {
    const kit = makeKit();
    place(kit, 'building-myhouse', { x: 10, y: 10 });
    place(kit, 'building-bamboo-cabin', { x: 30, y: 30 }, 180);
    const opts: MacroOpts = { seed: 1 };

    const preview = previewMacro(kit, 'roads', opts);
    expect(preview.added.length).toBeGreaterThan(0);

    const laid = laidBy(kit, () => {
      const outcome = applyMacro(kit, 'roads', opts);
      expect(outcome.changes, outcome.reason ?? '').toBeGreaterThan(0);
    });
    expect(new Set(preview.added.map(key))).toEqual(laid);
  });
});

describe('acceptance: the contract, through the tool', () => {
  it('a WIDE route through a garden leaves every plant standing, and says the road necked', async () => {
    const kit = makeKit();
    const planted: PlacedObject[] = [];
    // Flora only: a tree's exclusionRadius forbids a bed this dense.
    for (let x = 12; x <= 32; x += 2) for (const y of [8, 9, 11, 12]) planted.push(place(kit, 'flower-daisy', { x, y }));
    expect(planted.length).toBeGreaterThan(20);

    // At width 1 the corridor threads between the plants; only the width-3 dilation reaches them.
    const d = linkTool(kit, { brushSize: 3 });
    const depth = kit.executor.historyDepth();
    await dragRoad(d, at(10, 10), at(34, 10));

    expect(roadObjects(kit.state).length, 'the second tap laid no road at all').toBeGreaterThan(0);
    expect(kit.executor.historyDepth(), 'the route did not land as one undo entry').toBe(depth + 1);
    for (const p of planted) {
      expect(kit.state.objects.has(p.id), `${p.catalogId}@${p.position.x},${p.position.y} was swept`).toBe(true);
    }
    const paved = pavedCells(kit.state);
    for (const p of planted) {
      expect(paved.has(key(p.position)), `pavement was laid over ${p.catalogId}@${key(p.position)}`).toBe(false);
    }
    expect(d.toasts, 'the corridor narrowed round a planting and the run said nothing').toContain('smart.road_necked');
  });

  it('a planting on the only way through is SHOWN as a loss, and the press refuses rather than laying half a road', async () => {
    const kit = makeKit();
    // A land bridge at x = 21 to 23 across a void band wider than any catalog bridge spans, so every
    // route north to south crosses it.
    for (let y = 12; y <= 33; y++) for (let x = SHORE; x <= SIZE - 1 - SHORE; x++) {
      if (x >= 21 && x <= 23) continue;
      kit.state.cells[y]![x]!.zone = CellZone.Void;
    }
    const flower = place(kit, 'flower-daisy', { x: 22, y: 22 });
    const d = linkTool(kit);

    d.tool.onPointerDown(cell(at(20, 6)), point(at(20, 6)), d.ctx);
    d.tool.onPointerMove(cell(at(24, 40)), point(at(24, 40)), d.ctx);
    await settle();

    const ghost = d.ghosts[d.ghosts.length - 1]!;
    expect(ghost.losses.map(key), 'the ghost never named the cell it cannot have').toContain(key(flower.position));
    expect(kit.state.objects.has(flower.id), 'a hover removed something').toBe(true);

    d.tool.onPointerUp(cell(at(24, 40)), point(at(24, 40)), d.ctx);
    expect(kit.state.objects.has(flower.id), 'the blocking flower was swept by the press').toBe(true);
    expect(roadObjects(kit.state), 'half a road was left on either side of the flower').toEqual([]);
    expect(d.toasts, 'nothing was laid and the tool said nothing').toContain('smart.blocked');
  });

  it('no flora rides along', async () => {
    const kit = makeKit();
    const kit3 = makeKit();
    place(kit3, 'building-myhouse', { x: 10, y: 10 });
    place(kit3, 'building-bamboo-cabin', { x: 30, y: 30 }, 180);

    const d = linkTool(kit);
    await dragRoad(d, at(10, 10), at(34, 10));
    expect(roadObjects(kit.state).length).toBeGreaterThan(0);
    expect(decorations(kit.state), 'the dragged route planted a roadside').toEqual([]);

    const whole = applyMacro(kit3, 'roads', { seed: 1 });
    expect(whole.changes, whole.reason ?? '').toBeGreaterThan(0);
    expect(decorations(kit3.state), 'the whole-map press planted a roadside').toEqual([]);
  });

  it('the beautifier runs at the bar\'s own trim setting, and only then', async () => {
    const trimmed = (o: PlacedObject): boolean => !!o.corners && o.corners.some((c) => c !== 'square');
    const layBent = async (autoEdgeCut: 'round' | 'off'): Promise<Kit> => {
      const kit = makeKit();
      const d = linkTool(kit, { autoEdgeCut });
      await dragRoad(d, at(10, 10), at(30, 30));
      expect(roadObjects(kit.state).length, `trim ${autoEdgeCut}: nothing was laid`).toBeGreaterThan(0);
      return kit;
    };

    expect(roadObjects((await layBent('round')).state).some(trimmed), 'trim "round" left every corner square').toBe(true);
    expect(roadObjects((await layBent('off')).state).some(trimmed), 'trim "off" trimmed a corner anyway').toBe(false);
  });
});

describe('acceptance: a gate is a terminal', () => {
  it('gesture 2: the spur ends in the gate strip it was tapped for', async () => {
    const kit = makeKit();
    for (let x = 8; x <= 34; x++) place(kit, 'path-overgrown-dirt', { x, y: 10 });
    const house = place(kit, 'building-myhouse', { x: 20, y: 24 }, 0);
    const d = linkTool(kit);

    d.tool.onPointerDown(cell(house.position), point(house.position), d.ctx);
    d.tool.onPointerUp(cell(at(20, 10)), point(at(20, 10)), d.ctx);
    const paved = pavedCells(kit.state);
    const strip = gateTerminalCells(objectRect(house), house.rotation);
    expect(strip.some((c) => paved.has(key(c))), 'the spur stopped short of the door').toBe(true);
  });

  it('pressing a served door waits for a drag without paving again', () => {
    const kit = makeKit();
    for (let x = 8; x <= 34; x++) place(kit, 'path-overgrown-dirt', { x, y: 10 });
    const house = place(kit, 'building-myhouse', { x: 20, y: 24 }, 0);
    // The strip's first three cells only, the approach row; the rest would overlap the house.
    for (const c of gateTerminalCells(objectRect(house), house.rotation).slice(0, 3)) place(kit, 'path-overgrown-dirt', { x: c.x, y: c.y });

    const d = linkTool(kit);
    const before = roadObjects(kit.state).length;
    const depth = kit.executor.historyDepth();
    d.tool.onPointerDown(cell(house.position), point(house.position), d.ctx);

    expect(roadObjects(kit.state).length, 'a served door was paved again').toBe(before);
    expect(kit.executor.historyDepth(), 'a press that laid nothing left an undo entry').toBe(depth);
    expect(d.toasts).toEqual([]);
  });

  it('gesture 3: EVERY house the whole-map press connected is paved to its door', () => {
    const kit = makeKit();
    // Three facings on open flat ground: a gate rotates with its house, which is where a spur misses.
    const houses = [
      place(kit, 'building-myhouse', { x: 8, y: 8 }, 0),
      place(kit, 'building-boat-cabin', { x: 26, y: 8 }, 180),
      place(kit, 'building-forest-cabin', { x: 16, y: 26 }, 90),
    ];

    const outcome = applyMacro(kit, 'roads', { seed: 1 });
    expect(outcome.changes, outcome.reason ?? '').toBeGreaterThan(0);
    expect(outcome.code, 'the press reported a refusal on ground that has none').toBeUndefined();

    const paved = pavedCells(kit.state);
    for (const h of houses) {
      const strip = gateTerminalCells(objectRect(h), h.rotation);
      expect(strip.some((c) => paved.has(key(c))), `${h.catalogId}@${key(h.position)}: no pavement at its door`).toBe(true);
    }
    const comps = components(roadWalk(kit.state));
    expect(comps.length, `the streets came out in pieces of ${comps.map((c) => c.length).join(',')} cells`).toBe(1);
  });

  it('gesture 1: a route whose second tap lands on a house paves that house\'s gate strip', async () => {
    const kit = makeKit();
    const house = place(kit, 'building-myhouse', { x: 30, y: 20 }, 0);
    // A planting off the line makes the pair draft more than one way to go.
    for (const y of [14, 15, 16]) place(kit, 'flower-daisy', { x: 22, y });

    const d = linkTool(kit);
    await dragRoad(d, at(10, 20), house.position);

    expect(roadObjects(kit.state).length, 'the second tap laid nothing').toBeGreaterThan(0);
    const paved = pavedCells(kit.state);
    const strip = gateTerminalCells(objectRect(house), house.rotation);
    expect(strip.some((c) => paved.has(key(c))), 'the route reached the house but not its door').toBe(true);
  });
});

describe('acceptance: the route joins the endpoints, or lays nothing', () => {
  it('however many ways round the map offers, the second tap lays the one the ghost drew', async () => {
    const kit = makeKit();
    // A lake between the taps: round it and over it are different lines, so more than one offer
    // survives. The ghost and the commit name their offer in two different methods.
    for (let y = 15; y <= 25; y++) for (let x = 18; x <= 26; x++) setTerrain(kit.state, x, y, TerrainType.Water, 0);
    const from = at(10, 20), to = at(34, 20);
    expect(previewMacro(kit, 'road-link', { seed: 1, from, at: to }).offers.length,
      'the fixture drafts one way to go, so it cannot ask the question').toBeGreaterThan(1);

    const d = linkTool(kit);
    const depth = kit.executor.historyDepth();
    d.tool.onPointerDown(cell(from), point(from as never), d.ctx);
    d.tool.onPointerMove(cell(to), point(to as never), d.ctx);
    await settle();
    const ghost = d.ghosts[d.ghosts.length - 1]!;
    expect(ghost.cells.length).toBeGreaterThan(0);

    const laid = laidBy(kit, () => { d.tool.onPointerUp(cell(to), point(to as never), d.ctx); });
    expect(laid.size, 'the second tap laid nothing').toBeGreaterThan(0);
    expect(new Set(ghost.cells.map(key)), 'the tap laid a different way round than the ghost drew').toEqual(laid);
    expect(kit.executor.historyDepth(), 'the route did not land as one undo entry').toBe(depth + 1);
    expectJoined(kit.state, from, to);
  });

  it('across a ford: the bridge is IN the road, and the road is one piece', async () => {
    const kit = makeKit();
    ford(kit);
    const from = at(10, 19), to = at(33, 19);
    const d = linkTool(kit);
    await dragRoad(d, from, to);

    expect(roadObjects(kit.state).length, 'the second tap laid nothing').toBeGreaterThan(0);
    expect(crossings(kit.state).some((o) => categoryOf(o) === ItemCategory.Bridge),
      'a route across water laid no bridge').toBe(true);
    expectJoined(kit.state, from, to);
    expect(d.toasts, 'a route that worked reported a refusal').toEqual([]);
  });

  it('up a terrace: the ramp is IN the road, and the road is one piece', async () => {
    const kit = makeKit();
    terrace(kit);
    const from = at(22, 14), to = at(22, 36);
    const d = linkTool(kit);
    await dragRoad(d, from, to);

    expect(roadObjects(kit.state).length, 'the second tap laid nothing').toBeGreaterThan(0);
    expect(crossings(kit.state).some((o) => categoryOf(o) === ItemCategory.Ramp),
      'a route up a step laid no ramp').toBe(true);
    expectJoined(kit.state, from, to);
  });

  it('down from a paved court on a terrace: the route starts on the court, and the ramp is in the road', async () => {
    const kit = makeKit();
    terrace(kit);
    // The court is paved to the step, so the bare cell nearest the first tap lies below it.
    for (let y = 24; y <= 32; y++) for (let x = 16; x <= 28; x++) place(kit, 'path-overgrown-dirt', { x, y }, 0, 1);
    const from = at(22, 26), to = at(22, 14);
    const d = linkTool(kit);
    await dragRoad(d, from, to);

    expect(crossings(kit.state).some((o) => categoryOf(o) === ItemCategory.Ramp),
      'a route down from a paved court laid no ramp').toBe(true);
    expectJoined(kit.state, from, to);
  });

  it('on a GENERATED planet, where a crossing snaps away from its plan, the road is still one piece', async () => {
    // On real terrain a `waterSpan` or `heightDrop` trait can move a deck several cells along its
    // axis, leaving the plan's approach cells under it or short of its entrance. The pair is searched
    // for, since a written-down pair goes stale when the terrain moves.
    const { from, to } = pairOverACrossing();
    const kit = generatedIsland(11);
    const d = linkTool(kit);
    await dragRoad(d, from, to);

    expect(roadObjects(kit.state).length, 'the second tap laid nothing').toBeGreaterThan(0);
    expect(crossings(kit.state).length, 'the fixture no longer routes over a crossing').toBeGreaterThan(0);
    expectJoined(kit.state, from, to);
    expect(d.toasts, 'a route that worked reported a refusal').toEqual([]);
  });

  it('a route may cross the bridge the hand already built, and leaves it where it stood', async () => {
    const kit = makeKit();
    // A lake that reaches neither edge: 4 wide, 21 tall, so a way round exists and is twice as long.
    for (let y = 10; y <= 30; y++) for (let x = 20; x <= 23; x++) setTerrain(kit.state, x, y, TerrainType.Water, 0);
    const from = at(10, 19), to = at(33, 19);
    const bridge = place(kit, 'bridge-plank', { x: 20, y: 19 });
    const wasAt = { ...bridge.position };

    const d = linkTool(kit);
    await dragRoad(d, from, to);

    expect(kit.state.objects.get(bridge.id)?.position, 'the standing bridge was moved or removed').toEqual(wasAt);
    expect(crossings(kit.state).length, 'a second crossing was built beside the one already there').toBe(1);
    expectJoined(kit.state, from, to);
    expect(roadObjects(kit.state).length, 'the route walked round the lake instead of over the bridge')
      .toBeLessThanOrEqual(30);
  });
});

describe('acceptance: the map\'s own character routes the press', () => {
  // The turn-penalty half of `readRoadStyle` is pinned in `road-style.test.ts`; here the straightener
  // collapses both styles onto the same line. The material half runs only where the caller names no
  // material, as the drag tool does until `tileMaterialPicked`, so these cases drive `applyMacro`.
  it.each(['path-simple-brick', 'path-park-stone', 'path-cobblestone'])('a new lane is paved in the standing street\'s own surface: %s', (material) => {
    const kit = makeKit();
    for (let y = 8; y <= 30; y++) place(kit, material, { x: 30, y });

    const before = new Set(kit.state.objects.keys());
    const outcome = applyMacro(kit, 'road-link', { seed: 1, from: at(12, 20), at: at(28, 20) });
    expect(outcome.changes, outcome.reason ?? '').toBeGreaterThan(0);

    const fresh = [...kit.state.objects.values()].filter((o) => !before.has(o.id) && categoryOf(o) === ItemCategory.Road);
    expect(fresh.length).toBeGreaterThan(0);
    expect([...new Set(fresh.map((o) => o.catalogId))]).toEqual([material]);
  });

  it('a route joins a standing street rather than stopping beside it', async () => {
    const kit = makeKit();
    for (let y = 6; y <= 34; y++) place(kit, 'path-overgrown-dirt', { x: 28, y });

    const before = new Set(kit.state.objects.keys());
    const d = linkTool(kit);
    await dragRoad(d, at(10, 15), at(28, 20));

    const fresh = [...kit.state.objects.values()].filter((o) => !before.has(o.id) && categoryOf(o) === ItemCategory.Road);
    expect(fresh.length, 'the second tap laid nothing').toBeGreaterThan(0);
    // A fresh tile orthogonally adjacent to the street meets it.
    const meets = fresh.some((o) => o.position.x === 27 && o.position.y >= 6 && o.position.y <= 34);
    expect(meets, 'the new lane never reached the street it was routed to').toBe(true);
  });
});

describe('acceptance: the same taps lay the same road', () => {
  it('ten runs of one pair are identical, object for object', () => {
    const shot = (): string => {
      const kit = makeKit();
      for (let x = 15; x <= 25; x++) setTerrain(kit.state, x, 18, TerrainType.Water, 0);
      applyMacro(kit, 'road-link', { seed: 7, from: at(10, 22), at: at(34, 12), trim: 'round' });
      return [...kit.state.objects.values()]
        .map((o) => `${o.catalogId}@${o.position.x},${o.position.y}:${o.rotation}:${(o.corners ?? []).join('')}`)
        .sort().join('|');
    };
    const first = shot();
    expect(first.length, 'the fixture laid nothing to compare').toBeGreaterThan(0);
    for (let n = 0; n < 9; n++) expect(shot()).toBe(first);
  });
});

describe('acceptance: a press never deletes what a hand placed', () => {
  it('the whole-map press leaves a flower standing in a house\'s gate strip', () => {
    const kit = makeKit();
    const house = place(kit, 'building-myhouse', { x: 20, y: 20 });
    const rect = objectRect(house);
    const { clear } = buildingGate(rect, house.rotation);
    // A flower, since a tree keeps a cell from a house (exclusionRadius).
    const outsideFootprint = (c: MacroCoord): boolean => !(c.x >= rect.x && c.x < rect.x + rect.w && c.y >= rect.y && c.y < rect.y + rect.h);
    const stripCell = clear.find((c) => outsideFootprint(c) && kit.state.cells[c.y]?.[c.x])!;
    const plant = place(kit, 'flower-rose', stripCell);
    const flower = place(kit, 'flower-daisy', { x: 20, y: 30 });

    const outcome = applyMacro(kit, 'roads', { seed: 1 });
    expect(outcome.changes, outcome.reason ?? '').toBeGreaterThan(0);
    expect(kit.state.objects.has(plant.id), 'the gate-strip flower was swept').toBe(true);
    expect(kit.state.objects.has(flower.id), 'the flower on open ground was swept').toBe(true);
  });

  it('a flower bed at a crossing\'s own 3x3 end clearance survives the press', () => {
    const kit = makeKit();
    ford(kit);
    // x=18, not 19: the flat trait refuses a cell whose right neighbour is water.
    const flowers: PlacedObject[] = [];
    for (const y of [16, 18, 20, 22, 24]) flowers.push(place(kit, 'flower-daisy', { x: 18, y }));
    for (const y of [16, 18, 20, 22, 24]) flowers.push(place(kit, 'flower-daisy', { x: 24, y }));

    const outcome = applyMacro(kit, 'road-link', { seed: 1, from: at(10, 19), at: at(33, 19) });
    expect(outcome.changes, outcome.reason ?? '').toBeGreaterThan(0);
    const bridge = crossings(kit.state).find((o) => categoryOf(o) === ItemCategory.Bridge);
    expect(bridge, 'a bridge stands over the ford').toBeTruthy();

    const clearance = new Set<string>();
    for (const e of crossingEnds(bridge!)) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      clearance.add(`${e.x + dx},${e.y + dy}`);
    }
    expect(flowers.some((f) => clearance.has(key(f.position))), 'the fixture missed the reserved clearance').toBe(true);
    for (const f of flowers) expect(kit.state.objects.has(f.id), `flower@${key(f.position)} was swept`).toBe(true);
  });

  it('a standing deck is not reported as a cell a planting holds', () => {
    const kit = makeKit();
    ford(kit);
    const bridge = place(kit, 'bridge-plank', { x: 20, y: 19 });
    const deck = objectRect(bridge);

    const outcome = applyMacro(kit, 'road-link', { seed: 1, from: at(10, 19), at: at(33, 19) });
    expect(outcome.changes, outcome.reason ?? '').toBeGreaterThan(0);
    const onDeck = (outcome.blocked ?? []).filter((c) => c.x >= deck.x && c.x < deck.x + deck.w && c.y >= deck.y && c.y < deck.y + deck.h);
    expect(onDeck, 'the bridge the route crossed came back as something in its way').toEqual([]);
  });

  it('the whole-map press crosses a standing deck too, rather than routing round it', () => {
    const kit = makeKit();
    ford(kit);
    const bridge = place(kit, 'bridge-plank', { x: 20, y: 19 });
    const west = place(kit, 'building-myhouse', { x: 8, y: 8 });
    const east = place(kit, 'building-bamboo-cabin', { x: 30, y: 30 });

    const outcome = applyMacro(kit, 'roads', { seed: 1 });
    expect(outcome.changes, outcome.reason ?? '').toBeGreaterThan(0);
    expect(crossings(kit.state).length, 'a second crossing was built beside the one already there').toBe(1);
    const comps = components(roadWalk(kit.state));
    const a = pieceAt(comps, west.position, 4), b = pieceAt(comps, east.position, 4);
    expect(a, 'no street reached the west house').toBeGreaterThanOrEqual(0);
    expect(b, 'no street reached the east house').toBeGreaterThanOrEqual(0);
    expect(a, `the two banks came out in pieces of ${comps.map((c) => c.length).join(',')} cells`).toBe(b);
    expectPavementAtDeck(kit.state, bridge);
  });

  it('a two-tap press lays roads, bridges and ramps, and nothing else', () => {
    const kit = makeKit();
    ford(kit);
    const before = new Set(kit.state.objects.keys());
    const outcome = applyMacro(kit, 'road-link', { seed: 1, from: at(10, 19), at: at(33, 19), width: 1 });
    expect(outcome.changes, outcome.reason ?? '').toBeGreaterThan(0);
    for (const [id, o] of kit.state.objects) {
      if (before.has(id)) continue;
      expect([ItemCategory.Road, ItemCategory.Bridge, ItemCategory.Ramp], `${o.catalogId} is not a road/bridge/ramp`)
        .toContain(categoryOf(o));
    }
  });
});

describe('acceptance: a press that cannot route names its reason', () => {
  it('a house on an islet too far to bridge reports "unrouted", not "place some buildings"', () => {
    const kit = makeKit();
    // A moat no catalog bridge or ramp spans isolates the islet's house from the strip at x<15.
    for (let y = 3; y <= 41; y++) {
      for (let x = 15; x <= 41; x++) {
        if (x >= 28 && x <= 41 && y >= 10 && y <= 30) continue;
        kit.state.cells[y]![x]!.zone = CellZone.Void;
      }
    }
    place(kit, 'building-myhouse', { x: 31, y: 18 });

    const outcome = applyMacro(kit, 'roads', { seed: 1 });
    expect(outcome.changes).toBe(0);
    expect(outcome.code, outcome.reason ?? '').toBe('unrouted');
  });

  it('a route that cannot be joined lays nothing and names where it stopped', () => {
    // The router found a line, but the traits would not seat a crossing where the plan wanted it.
    const { from, to } = pairWhere(7, (outcome) => outcome.changes === 0 && outcome.code === 'unjoined');
    const kit = generatedIsland(7);
    const before = roadObjects(kit.state).length;

    const outcome = applyMacro(kit, 'road-link', { seed: 1, from, at: to });
    expect(outcome.changes, 'a route that does not connect kept its pavement').toBe(0);
    expect(outcome.code).toBe('unjoined');
    expect(outcome.at, 'the refusal does not say where the road stopped').toBeTruthy();
    expect(roadObjects(kit.state).length, 'pavement was left standing after the refusal').toBe(before);
  });

  it('one tap lays nothing without a start point, even on a building', () => {
    const kit = makeKit();
    const house = place(kit, 'building-myhouse', { x: 18, y: 20 }, 0);
    const before = [...kit.state.objects.keys()].sort();
    const outcome = applyMacro(kit, 'road-link', { seed: 1, at: { x: house.position.x + 3, y: house.position.y + 1 } });
    expect(outcome.changes).toBe(0);
    expect(outcome.code).toBe('no-route');
    expect([...kit.state.objects.keys()].sort()).toEqual(before);
  });
});

describe('acceptance: the painted region binds the press', () => {
  it('every object a two-tap press lays lands inside the painted region', () => {
    const kit = makeKit();
    place(kit, 'building-myhouse', { x: 30, y: 30 });
    const region: MacroCoord[] = [];
    for (let y = 5; y <= 16; y++) for (let x = 5; x <= 16; x++) region.push({ x, y });

    const before = new Set(kit.state.objects.keys());
    const outcome = applyMacro(kit, 'road-link', { seed: 1, from: at(6, 10), at: at(14, 10), region });
    expect(outcome.changes, outcome.reason ?? '').toBeGreaterThan(0);

    const fresh = [...kit.state.objects.values()].filter((o) => !before.has(o.id));
    expect(fresh.length).toBeGreaterThan(0);
    for (const o of fresh) {
      expect(o.position.x, `${o.catalogId}@${key(o.position)} strayed out of the region`).toBeGreaterThanOrEqual(5);
      expect(o.position.x).toBeLessThanOrEqual(16);
      expect(o.position.y).toBeGreaterThanOrEqual(5);
      expect(o.position.y).toBeLessThanOrEqual(16);
    }
  });
});

describe('acceptance: a link between buildings', () => {
  it.each([0, 90, 180, 270] as const)('resolves rotated buildings to their entrances before routing (%i°)', rotation => {
    const kit = makeKit();
    const from = place(kit, 'building-forest-cabin', { x: 10, y: 10 }, rotation);
    const to = place(kit, 'building-sunset-cabin', { x: 28, y: 26 }, rotation);
    const outcome = applyMacro(kit, 'road-link', {
      seed: 1, from: { x: 11, y: 11 }, at: { x: 29, y: 27 }, width: 2,
    });
    expect(outcome.changes, JSON.stringify(outcome)).toBeGreaterThan(0);
    for (const [i, building] of [from, to].entries()) {
      expect(gateTerminalCells(objectRect(building), rotation)).toContainEqual(outcome.ends?.[i]);
      expect(kit.state.objects.get(building.id)).toEqual(building);
    }
    expect(kit.registry.validatePostStroke(kit.state)).toEqual([]);
  });
});

/** Where each house stands. The seaward three face the lagoon (rotation 90 = the door faces -x);
 *  the inland two face the upland step (rotation 270 = +x). */
const SEAWARD: readonly [string, number, number][] = [
  ['building-forest-cabin', 8, 5], ['building-sunset-cabin', 8, 12], ['building-wave-cabin', 8, 19],
];
const INLAND: readonly [string, number, number][] = [
  ['building-boat-cabin', 15, 6], ['building-starbay-cabin', 15, 18],
];

/**
 * A lagoon down the west edge, flat shore, and an upland step from x = 22 east. Three cabins stand
 * on the shore with their doors to the water and two on the flat with their doors to the step, as a
 * map saved before V-PLACE-DOOR holds them: the rule refuses both doorsteps, so they are laid
 * straight onto the map.
 */
function shoreBench(): { kit: Kit; seaward: PlacedObject[]; inland: PlacedObject[] } {
  const state = makeState(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    if (x < 2 || y < 2 || x >= SIZE - 2 || y >= SIZE - 2) state.cells[y]![x]!.zone = CellZone.Void;
  }
  const executor = makeExecutor(state);
  const kit: Kit = { state, executor, registry: executor.getRegistry() };
  for (let y = 4; y < SIZE - 4; y++) for (let x = 3; x <= 7; x++) setTerrain(state, x, y, TerrainType.Water, 0);
  for (let y = 2; y < SIZE - 2; y++) for (let x = 22; x < SIZE - 2; x++) setTerrain(state, x, y, TerrainType.Mountain, 1);
  const put = (spec: readonly [string, number, number], rotation: 90 | 270): PlacedObject => {
    const [catalogId, x, y] = spec;
    const obj: PlacedObject = { id: generateObjectId(), catalogId, position: { x, y }, rotation, elevation: 0 };
    const errors = kit.registry.validatePreCommand(placeObjectCommand(obj), state).filter((e) => e.ruleId !== 'V-PLACE-DOOR');
    expect(errors, `${catalogId}@${x},${y}`).toEqual([]);
    state.objects.set(obj.id, obj);
    bumpObjectsVersion(state, { added: [obj] });
    return obj;
  };
  return {
    kit,
    seaward: SEAWARD.map((s) => put(s, 90)),
    inland: INLAND.map((s) => put(s, 270)),
  };
}

const nameOf = (o: PlacedObject): string => `${o.catalogId}@${o.position.x},${o.position.y}`;

/** What the rules say about a road tile at one cell, without placing one. */
function roadRefusals(kit: Kit, c: MacroCoord): string[] {
  const obj: PlacedObject = { id: generateObjectId(), catalogId: 'path-overgrown-dirt', position: c, rotation: 0, elevation: 0 };
  return kit.registry.validatePreCommand(placeObjectCommand(obj), kit.state).map((e) => e.ruleId);
}

/** Chebyshev distance from a house's gate to the nearest cell carrying a coating. */
function pavementGap(state: GridState, o: PlacedObject): number {
  const { roadByCell } = getObjectIndex(state);
  const { gate } = buildingGate(objectRect(o), o.rotation);
  let best = Infinity;
  for (const k of roadByCell.keys()) {
    const [x, y] = k.split(',').map(Number);
    best = Math.min(best, Math.max(Math.abs(x! - gate.x), Math.abs(y! - gate.y)));
  }
  return best;
}

const doorPaved = (state: GridState, o: PlacedObject): boolean => {
  const { roadByCell } = getObjectIndex(state);
  return gateTerminalCells(objectRect(o), o.rotation).some((c) => roadByCell.has(cellKey(c.x, c.y)));
};

describe('acceptance: a doorstep on a terrace edge', () => {
  it('refuses paving over the lagoon while allowing the inland approaches and building floors', () => {
    const { kit, seaward, inland } = shoreBench();
    for (const h of seaward) {
      for (const c of gateTerminalCells(objectRect(h), h.rotation).slice(0, 3)) {
        expect(roadRefusals(kit, c), `${nameOf(h)} gate cell ${c.x},${c.y} should refuse a tile`).not.toEqual([]);
      }
    }
    for (const h of inland) {
      // Approach cells precede the gate row inside the building footprint.
      for (const c of gateTerminalCells(objectRect(h), h.rotation).slice(0, 3)) {
        expect(roadRefusals(kit, c), `${nameOf(h)} approach ${c.x},${c.y} should take a tile`).toEqual([]);
      }
    }
  });

  it('a door the rules WILL pave gets its street, joined to the network', () => {
    const { kit, inland } = shoreBench();
    const before = kit.executor.historyDepth();
    applyMacro(kit, 'roads', { seed: 1, material: 'path-overgrown-dirt', width: 1, trim: 'off' });
    expect(kit.executor.historyDepth(), 'one gesture, one undo entry').toBe(before + 1);

    const paved = new Set(getObjectIndex(kit.state).roadByCell.keys());
    const comps = components(paved);
    for (const h of inland) {
      expect(doorPaved(kit.state, h), `${nameOf(h)}: no pavement at its door`).toBe(true);
      const terminal = gateTerminalCells(objectRect(h), h.rotation).find((c) => paved.has(key(c)))!;
      expect(comps[0]!.includes(key(terminal)), `${nameOf(h)}: its doorstep tile is a lone tile, not a street`).toBe(true);
    }
  });

  it('a door the rules will NOT pave gets the street beside it, and is named', () => {
    const { kit, seaward } = shoreBench();
    const out = applyMacro(kit, 'roads', { seed: 1, material: 'path-overgrown-dirt', width: 1, trim: 'off' });
    for (const h of seaward) {
      expect(doorPaved(kit.state, h), `${nameOf(h)}: its doorstep is over water, nothing may pave it`).toBe(false);
      // The lagoon blocks the west face; pedestrian access stays outside the building footprint.
      expect(pavementGap(kit.state, h), `${nameOf(h)}: the street stopped short of the house`).toBeLessThanOrEqual(3);
    }
    expect(out.code, 'a door no run can pave is named').toBe('door-unreachable');
    expect(out.at, 'and named AT the door').toBeDefined();
  });

  it('the press removes nothing that was standing', () => {
    const { kit } = shoreBench();
    const before = [...kit.state.objects.values()].map((o) => o.id);
    applyMacro(kit, 'roads', { seed: 1, material: 'path-overgrown-dirt', width: 1, trim: 'off' });
    for (const id of before) expect(kit.state.objects.has(id), `${id} was removed by the press`).toBe(true);
  });
});

/**
 * A planting standing in a widened corridor necks it and stays, whoever placed it: a press builds on
 * a clone with an empty provenance ledger, so authorship cannot decide. A one-cell landmark hub and a
 * stall 6 cells apart (seed 3) pave a short vertical street; (10,13) is a cell the width-3 dilation
 * reaches but the width-1 core path does not.
 */
const floraId = getCatalogByCategory(ItemCategory.Flora)[0]!.id;
const WIDEN_ONLY_CELL = { x: 10, y: 13 };

function hubAndStall(): { state: GridState; ctx: MacroContext; plant: (catalogId: string, x: number, y: number) => void } {
  const state = makeState(30, 30);
  const exec = makeExecutor(state);
  const ctx: MacroContext = { state, executor: exec, registry: exec.getRegistry() };
  const plant = (catalogId: string, x: number, y: number): void => {
    const obj = { id: generateObjectId(), catalogId, position: { x, y }, rotation: 0 as const, elevation: 0 };
    const r = exec.execute({ type: CommandType.PlaceObject, object: obj });
    expect(r.success, `place ${catalogId}@${x},${y}`).toBe(true);
  };
  const hub = templateLandmarkObjects({ landmarks: [{ id: ANCHOR_LANDMARK.id, x: 10, y: 10, width: 1, height: 1 }] })[0]!;
  state.objects.set(hub.id, hub);
  plant('other-medium-trading-rack', 10, 16);
  return { state, ctx, plant };
}

const objectAt = (state: GridState, c: MacroCoord): PlacedObject | undefined =>
  [...state.objects.values()].find((o) => o.position.x === c.x && o.position.y === c.y);

describe('acceptance: a wide road necks around a planting rather than mowing it', () => {
  it('leaves a planting with no authorship on record standing, and counts the cell', () => {
    const { state, ctx } = hubAndStall();
    // Set straight into state.objects, so the ledger has no authorship for it.
    const obj = { id: generateObjectId(), catalogId: floraId, position: WIDEN_ONLY_CELL, rotation: 0 as const, elevation: 0 };
    state.objects.set(obj.id, obj);

    const outcome: RoadNetworkResult = layRoadNetwork(ctx, { seed: 3, width: 3 });
    expect(outcome.laid, outcome.reason ?? '').toBeGreaterThan(0);
    expect(outcome.narrowedByPlanting).toBe(1);
    expect(state.objects.has(obj.id), 'an unauthored planting was swept').toBe(true);
  });

  it('keeps a hand-placed planting standing and reports the narrowed cell', () => {
    const { state, ctx, plant } = hubAndStall();
    plant(floraId, WIDEN_ONLY_CELL.x, WIDEN_ONLY_CELL.y);

    const outcome: RoadNetworkResult = layRoadNetwork(ctx, { seed: 3, width: 3 });
    expect(outcome.laid, outcome.reason ?? '').toBeGreaterThan(0);
    expect(outcome.narrowedByPlanting).toBe(1);
    expect(objectAt(state, WIDEN_ONLY_CELL)?.catalogId, 'the hand-placed flora was removed').toBe(floraId);
  });

  it('the whole-map press leaves a hand-placed planting standing at width 3, and carries the count out', () => {
    const { state, ctx, plant } = hubAndStall();
    plant(floraId, WIDEN_ONLY_CELL.x, WIDEN_ONLY_CELL.y);
    const before = state.objects.size;

    const outcome = applyMacro(ctx, 'roads', { seed: 3, width: 3 });
    expect(outcome.changes, outcome.reason ?? '').toBeGreaterThan(0);
    expect(outcome.narrowedByPlanting, 'the press knew the corridor narrowed and said nothing').toBe(1);
    expect(objectAt(state, WIDEN_ONLY_CELL)?.catalogId, 'the press deleted a hand-placed plant').toBe(floraId);
    expect([...state.objects.values()].filter((o) => categoryOf(o) === ItemCategory.Flora).length).toBe(1);
    expect(state.objects.size).toBeGreaterThan(before);
  });

  it('a width-1 press has nothing to report', () => {
    const { ctx, plant } = hubAndStall();
    plant(floraId, WIDEN_ONLY_CELL.x, WIDEN_ONLY_CELL.y);

    const outcome = applyMacro(ctx, 'roads', { seed: 3 });
    expect(outcome.changes, outcome.reason ?? '').toBeGreaterThan(0);
    expect(outcome.narrowedByPlanting).toBeUndefined();
  });
});

describe('acceptance: which surface the drag lays', () => {
  /** The store arms a default `tileMaterial` for the tile brush; `tileMaterialPicked` says whether anyone chose it. */
  const stoneStreet = (): Kit => {
    const kit = makeKit();
    for (let x = 8; x <= 34; x++) place(kit, 'path-park-stone', { x, y: 10 });
    return kit;
  };
  const laidMaterials = async (kit: Kit, over: ToolCtxOver): Promise<string[]> => {
    const before = new Set(kit.state.objects.keys());
    await dragRoad(linkTool(kit, over), at(12, 20), at(30, 20));
    return [...new Set([...kit.state.objects.values()]
      .filter((o) => !before.has(o.id) && categoryOf(o) === ItemCategory.Road).map((o) => o.catalogId))];
  };

  it('matches the street already standing when nobody has picked one', async () => {
    const laid = await laidMaterials(stoneStreet(), { tileMaterial: 'path-overgrown-dirt', tileMaterialPicked: false });
    expect(laid.length, 'the route laid nothing to read a material off').toBeGreaterThan(0);
    expect(laid).toEqual(['path-park-stone']);
  });

  it('takes the bar\'s own surface once a hand has picked one', async () => {
    expect(await laidMaterials(stoneStreet(), { tileMaterial: 'path-simple-brick', tileMaterialPicked: true })).toEqual(['path-simple-brick']);
  });
});
