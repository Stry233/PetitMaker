/**
 * The roads press on a hand-built terraced map, a shape generated planets lack: many small sharp-edged
 * plateaus, houses on raised ground, and the plaza in a court of its own rather than in the largest
 * region. `hand-terraced-hexia.json` is a real save (provenance stripped, ids renamed); the fact the
 * press turns on, that the plaza's court is not `rankedRegions[0]`, is asserted before any press.
 * The built-in planets add a plaza on a plate no larger than itself, one tier up, and hexia a plaza
 * moved onto the half grid.
 */
import { placeObjectCommand } from '../../../../core/model/command-build';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CommandExecutor } from '../../../../core/commands/command-executor';
import { CommandType, type GridState, type PlacedObject } from '../../../../core/model/types';
import { createGrid } from '../../../../core/model/grid-model';
import { createGridState } from '../../../../core/model/planet/template';
import { templateLandmark, templateLandmarkObjects } from '../../../../core/model/planet/landmarks';
import { generateObjectId } from '../../../../core/model/object-id';
import { terrainCellsUnder } from '../../../../core/grid/footprint';
import { components } from '../../../../core/grid/cell-sets';
import { makeRng } from '../../../../core/base/rng';
import { getMapTemplate, MAP_LIST } from '../../../../config/maps';
import { createDefaultRegistry } from '../../../../rules/index';
import { networkCells } from '../../../../tools/macros/roads/walkable';
import { makeCtx, tryPlace } from '../../../../tools/placement/object';
import { CellZone, isBuildableZone } from '../../../../core/game/zones';
import { cellKey } from '../../../../core/grid/rect';
import { NEIGHBORS4 } from '../../../../core/grid/directions';
import { deserialize } from '../../../_support/save-file';
import { categoryOf, getCatalogItem, getPlaceableByCategory } from '../../../../state/catalog/catalog';
import { getObjectIndex } from '../../../../state/objects/object-index';
import { objectRect } from '../../../../state/objects/object-geometry';
import { applyMacro } from '../../../../tools/macros';
import { analyzeTerrain } from '../../../../tools/placement/analysis';
import { standingNodes } from '../../../../tools/macros/roads/road-paving';
import { makeState, makeExecutor } from '../../../_support/map-state';
import type { EditContext } from '../../../../core/commands/edit-context';
import { earlierLayout } from '../../../_support/planet';
import { ItemCategory } from '../../../../config/catalog/categories';

const FIXTURE = 'src/__tests__/fixtures/road-maps/hand-terraced-hexia.json'; // vitest runs from the repo root

interface Kit extends EditContext { executor: CommandExecutor }

function loadMap(): Kit {
  // The map was built around the plaza where the earlier layout put it.
  const template = earlierLayout('hexia');
  const state = deserialize(readFileSync(FIXTURE, 'utf8'), template) as unknown as GridState;
  const executor = makeExecutor(state);
  return { state, executor, registry: executor.getRegistry() };
}

const houses = (state: GridState): PlacedObject[] => [...state.objects.values()]
  .filter((o) => !o.locked && getCatalogItem(o.catalogId)?.category === ItemCategory.Building);

const name = (o: PlacedObject): string => `${o.catalogId}@${o.position.x},${o.position.y}`;

/** Whether pavement stands within `pad` cells of a footprint. */
function pavedNear(state: GridState, o: PlacedObject, pad: number): boolean {
  const { roadByCell } = getObjectIndex(state);
  const r = objectRect(o);
  for (let y = Math.floor(r.y) - pad; y <= Math.ceil(r.y + r.h) + pad - 1; y++) {
    for (let x = Math.floor(r.x) - pad; x <= Math.ceil(r.x + r.w) + pad - 1; x++) {
      if (roadByCell.has(cellKey(x, y))) return true;
    }
  }
  return false;
}

/** The component id per cell of the walk a network offers: road surfaces, crossing decks, and each
 *  deck's one-cell apron, since the `flat` trait may leave a bare cell at a transition. */
function pavementComponents(state: GridState, W: number, H: number): Map<number, number> {
  const walk = new Set<number>();
  const inB = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H;
  for (const o of state.objects.values()) {
    const cat = categoryOf(o);
    const crossing = cat === ItemCategory.Bridge || cat === ItemCategory.Ramp;
    if (cat !== ItemCategory.Road && !crossing) continue;
    const r = objectRect(o);
    for (let y = Math.floor(r.y); y < r.y + r.h; y++) for (let x = Math.floor(r.x); x < r.x + r.w; x++) {
      if (!inB(x, y)) continue;
      walk.add(y * W + x);
      if (crossing) for (const [dx, dy] of NEIGHBORS4) if (inB(x + dx, y + dy)) walk.add((y + dy) * W + (x + dx));
    }
  }
  const comp = new Map<number, number>();
  let next = 0;
  for (const s of walk) {
    if (comp.has(s)) continue;
    const id = next++;
    comp.set(s, id);
    const queue = [s];
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q]!, x = i % W, y = (i / W) | 0;
      for (const [dx, dy] of NEIGHBORS4) {
        if (!inB(x + dx, y + dy)) continue;
        const ni = (y + dy) * W + (x + dx);
        if (walk.has(ni) && !comp.has(ni)) { comp.set(ni, id); queue.push(ni); }
      }
    }
  }
  return comp;
}

/** The components pavement around `rect` belongs to. */
function componentsAround(comp: Map<number, number>, rect: { x: number; y: number; w: number; h: number }, W: number, pad: number): Set<number> {
  const out = new Set<number>();
  for (let y = Math.floor(rect.y) - pad; y <= Math.ceil(rect.y + rect.h) + pad - 1; y++) {
    for (let x = Math.floor(rect.x) - pad; x <= Math.ceil(rect.x + rect.w) + pad - 1; x++) {
      const c = comp.get(y * W + x);
      if (c !== undefined) out.add(c);
    }
  }
  return out;
}

describe('the fixture, a hand-terraced map', () => {
  it('is many small plateaus, houses on raised ground, and a plaza its own court', () => {
    const kit = loadMap();
    const a = analyzeTerrain(kit.state, null);
    expect(a.regionCells.length, 'a hand-terraced map decomposes into many small plateaus').toBeGreaterThanOrEqual(30);
    expect(houses(kit.state).length).toBe(8);
    expect(houses(kit.state).every((h) => h.elevation > 0), 'every house stands on raised ground').toBe(true);
    expect([...kit.state.objects.values()].some((o) => o.locked), 'the plaza stands').toBe(true);

    // The plaza's court is not the largest region, so a hub placed in `rankedRegions[0]` would name
    // ground the plaza cannot reach.
    const hub = standingNodes(kit.state, a).nodes[0]!;
    expect(hub.kind).toBe('hub');
    expect(hub.region).not.toBe(a.rankedRegions[0]);
  });
});

describe('one whole-map roads press on a hand-terraced map', () => {
  it('joins every house to one network that reaches the plaza, over the ramps it needs', () => {
    const kit = loadMap();
    const standing = new Set(kit.state.objects.keys());
    const W = kit.state.template.width, H = kit.state.template.height;

    const outcome = applyMacro(kit, 'roads', { seed: 1 });
    expect(outcome.changes, outcome.reason ?? '').toBeGreaterThan(0);

    const laid = [...kit.state.objects.values()].filter((o) => !standing.has(o.id));
    const roads = laid.filter((o) => categoryOf(o) === ItemCategory.Road);
    const crossings = laid.filter((o) => categoryOf(o) === ItemCategory.Bridge || categoryOf(o) === ItemCategory.Ramp);
    expect(roads.length, 'a network, not a plaza ring').toBeGreaterThan(200);
    expect(crossings.length, 'a terraced map is crossed by ramps').toBeGreaterThan(0);

    // Every house, not most: reaching seven of eight skips one in silence.
    const unserved = houses(kit.state).filter((h) => !pavedNear(kit.state, h, 2)).map(name);
    expect(unserved).toEqual([]);

    // One network: every house's pavement is the same piece, and that piece reaches the plaza.
    const comp = pavementComponents(kit.state, W, H);
    const plaza = [...kit.state.objects.values()].find((o) => o.locked)!;
    const plazaComps = componentsAround(comp, objectRect(plaza), W, 1);
    expect(plazaComps.size, 'pavement reaches the plaza').toBeGreaterThan(0);
    for (const h of houses(kit.state)) {
      const shared = [...componentsAround(comp, objectRect(h), W, 2)].some((c) => plazaComps.has(c));
      expect(shared, `${name(h)} is on the plaza's own network`).toBe(true);
    }

    // No ramp or bridge without pavement at either end.
    const orphans = crossings.filter((c) => !pavedNear(kit.state, c, 1)).map(name);
    expect(orphans).toEqual([]);

    for (const id of standing) expect(kit.state.objects.has(id), `${id} survived the press`).toBe(true);
  });

  it('says the plan is already the plan when pressed again, rather than claiming no ground', () => {
    const kit = loadMap();
    expect(applyMacro(kit, 'roads', { seed: 1 }).changes).toBeGreaterThan(0);

    const again = applyMacro(kit, 'roads', { seed: 2 });
    expect(again.changes).toBe(0);
    expect(again.code, again.reason ?? '').toBe('already-connected');
  });
});

describe('a house the network cannot reach is named, not skipped', () => {
  /** Flat ground with a sea border and a moat no catalog bridge spans: two buildings on the mainland,
   *  one marooned on the islet. */
  function marooned(): Kit {
    const SIZE = 60, SHORE = 3, MOAT_X0 = 30, MOAT_X1 = 43;
    const state = makeState(SIZE, SIZE);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const border = x < SHORE || y < SHORE || x >= SIZE - SHORE || y >= SIZE - SHORE;
      const moat = x >= MOAT_X0 && x <= MOAT_X1;
      if (border || moat) state.cells[y]![x]!.zone = CellZone.Void;
    }
    const executor = makeExecutor(state);
    const kit: Kit = { state, executor, registry: executor.getRegistry() };
    for (const [id, x, y] of [['building-myhouse', 10, 12], ['other-medium-trading-rack', 18, 34], ['building-wave-cabin', 50, 30]] as const) {
      const obj: PlacedObject = { id: `hand-${x}-${y}`, catalogId: id, position: { x, y }, rotation: 0, elevation: 0 };
      expect(executor.execute(placeObjectCommand(obj)).success, `${id}@${x},${y}`).toBe(true);
    }
    return kit;
  }

  it('lays the network it can and reports the marooned house AT its doorstep', () => {
    const kit = marooned();
    const outcome = applyMacro(kit, 'roads', { seed: 1 });

    expect(outcome.changes, 'the mainland houses still get their streets').toBeGreaterThan(0);
    expect(outcome.code, outcome.reason ?? '').toBe('stranded');
    expect(outcome.at, 'the report stands at the house it is about').toBeDefined();
    expect(Math.abs(outcome.at!.x - 50) + Math.abs(outcome.at!.y - 30)).toBeLessThanOrEqual(6);
  });
});

function expectJoinedToPlaza(state: GridState): void {
  const W = state.template.width, H = state.template.height;
  const comp = components(networkCells(state, W, H, { aprons: true }).cells, W, H);
  const plaza = templateLandmark(state)!;
  const plazaPieces = componentsAround(comp, objectRect(plaza), W, 1);
  expect(plazaPieces.size, 'no pavement reaches the plaza').toBeGreaterThan(0);
  for (const h of houses(state)) {
    const shared = [...componentsAround(comp, objectRect(h), W, 2)].some((c) => plazaPieces.has(c));
    expect(shared, `${name(h)} is not on the plaza's own network`).toBe(true);
  }
}

describe('roads on the built-in planets', () => {
  for (const template of MAP_LIST) {
    it(`join ${template.id}'s houses to the plaza standing on its layer-1 mountain, and a re-press keeps them`, () => {
      const registry = createDefaultRegistry();
      const state = createGridState(template);
      const plaza = templateLandmark(state)!;
      const ground = terrainCellsUnder(objectRect(plaza)).map((c) => state.cells[c.y]![c.x]!.terrain?.elevation ?? 0);
      expect(Math.min(...ground), 'the plaza stands on layer-1 ground').toBe(1);

      const executor = makeExecutor(state, registry);
      const kit = { state, executor, registry };
      const pool = getPlaceableByCategory(ItemCategory.Building).filter((b) => b.width * b.height >= 4);
      const place = makeCtx(state, (c) => executor.execute(c), registry, 3);
      const rng = makeRng(3);
      let laid = 0;
      for (let t = 0; t < 4000 && laid < 4; t++) {
        const x = 8 + rng.int(150), y = 8 + rng.int(120);
        if (!isBuildableZone(state.cells[y]?.[x]?.zone ?? 0)) continue;
        if (tryPlace(place, pool[rng.int(pool.length)]!.id, x, y, 0)) laid++;
      }
      expect(laid).toBe(4);

      const roads = applyMacro(kit, 'roads', { seed: 4 });
      expect(roads.code, roads.reason ?? '').toBeUndefined();
      expect(roads.changes).toBeGreaterThan(0);
      const ramps = [...state.objects.values()].filter((o) => categoryOf(o) === ItemCategory.Ramp);
      expect(ramps.length, 'a ramp climbs onto the plaza').toBeGreaterThan(0);
      expectJoinedToPlaza(state);

      const again = applyMacro(kit, 'roads', { seed: 5 });
      expect(again.changes, again.reason ?? '').toBe(0);
      expect(again.code).toBe('already-connected');

      const other = applyMacro(kit, 'roads', { seed: 6, replace: roads.ownedIds ?? [] });
      expect(other.changes, other.reason ?? '').toBeGreaterThan(0);
      expectJoinedToPlaza(state);
    });
  }
});

describe('roads past a plaza on the half grid', () => {
  // The network seed is marked from the plaza's fractional rect, so the footprint walk has to visit
  // whole cells: a fractional grid index is one no integer lookup finds.
  it('connects two hand-placed houses past the fractional plaza', () => {
    const template = getMapTemplate('hexia');
    const state = {
      template, cells: createGrid(template), objects: new Map(), objectsVersion: 0, cellsVersion: 0, lockedLayers: new Set(),
    } as unknown as GridState;
    const laid = templateLandmarkObjects(template)[0] ?? null;
    expect(laid, 'the scenario needs the plaza standing').not.toBeNull();
    const plaza = { ...laid!, position: { x: laid!.position.x - 0.5, y: laid!.position.y - 0.5 } };
    state.objects.set(plaza.id, plaza);
    expect(Number.isInteger(plaza.position.x)).toBe(false);

    const exec = makeExecutor(state);
    const ctx = { state, executor: exec, registry: exec.getRegistry() };
    const place = (catalogId: string, x: number, y: number): void => {
      const obj = { id: generateObjectId(), catalogId, position: { x, y }, rotation: 0 as const, elevation: 0 };
      expect(exec.execute({ type: CommandType.PlaceObject, object: obj }).success).toBe(true);
    };
    place('building-myhouse', 40, 40);
    place('other-medium-trading-rack', 55, 48);

    const outcome = applyMacro(ctx, 'roads', { seed: 3 });
    expect(outcome.changes, outcome.reason ?? '').toBeGreaterThan(0);
    const roads = [...state.objects.values()].filter((o) => categoryOf(o) === ItemCategory.Road);
    expect(roads.length, 'the network is paved, not merely reported').toBeGreaterThan(0);
  });
});
