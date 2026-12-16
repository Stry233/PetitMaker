/**
 * After automatic repair a map passes the full rule set (`isLegalMap`), whether it came from a fixture
 * save, a released build's export or a map built here against every rule at once; and the plan the
 * repair's picture shows is the plan that lands, with nothing unplanned. The saves are split across
 * this file and `repair-legality-<n>.test.ts` (`_repair-legality.ts:repairedSavesPart`).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { parseSave } from '../../../io/save/parse';
import { serialize } from '../../../io/save/json-codec';
import { loadParsedSave } from '../../../io/save/open-save';
import { createDefaultRegistry } from '../../../rules';
import { isLegalMap } from '../../../rules/legality';
import { catalogLoadValue, getCatalogItem, getPlaceableWhere } from '../../../state/catalog/catalog';
import { getMapStats } from '../../../state/map/map-stats';
import { isOverBudget } from '../../../core/model/load';
import { findTrait } from '../../../core/model/catalog/traits';
import { inlandSquare } from '../../_support/legal-maps';
import { hasGate, objectRect } from '../../../state/objects/object-geometry';
import { runs, steps } from '../../_support/property';
import { createGridState } from '../../../core/model/planet/template';
import { bumpObjectsVersion, createDefaultTerrainCell } from '../../../core/model/grid-model';
import { isLaidLandmark } from '../../../core/model/planet/landmarks';
import { ELEVATION_MAX } from '../../../core/game/profile';
import { getMapTemplate } from '../../../config/maps';
import { TerrainType, type GridState, type PlacedObject, type Rotation } from '../../../core/model/types';
import { autoRepaired, repairedSavesPart } from './_repair-legality';

repairedSavesPart(1);

const ROTATIONS: readonly Rotation[] = [0, 90, 180, 270];

/** One drawn item: where it stands (`near` the landmark's ground or anywhere) and its turn. */
type Drawn = { item: string; rotation: Rotation; x: number; y: number };
/** One drawn paint: a peak within the layers, one above the top, a lone column, a channel or a pool. */
type Paint = { kind: 'peak' | 'over' | 'column' | 'channel' | 'pool'; x: number; y: number; level: number };

/**
 * What a `planet` map written directly against the rules draws: 140 items at random spots and turns
 * (overlapping, on the sea, the edge and, every third one, on or beside the landmark's ground) and
 * 30 paints of terrain on the sea, peaks above the top layer, lone columns and unwalled water.
 */
function lawlessDraws(planet: string) {
  const state = createGridState(getMapTemplate(planet));
  const { width, height } = state.template;
  const ground = objectRect([...state.objects.values()].find(isLaidLandmark)!);
  const items = fc.constantFrom(...getPlaceableWhere(() => true).map((i) => i.id));
  const rotation = fc.constantFrom(...ROTATIONS);
  const anywhere = fc.record({ item: items, rotation, x: fc.nat(width - 1), y: fc.nat(height - 1) });
  const near = fc.record({
    item: items, rotation,
    x: fc.integer({ min: Math.floor(ground.x - 3), max: Math.ceil(ground.x + ground.w + 3) - 1 }),
    y: fc.integer({ min: Math.floor(ground.y - 3), max: Math.ceil(ground.y + ground.h + 3) - 1 }),
  });
  const paint = (kind: Paint['kind'], level: fc.Arbitrary<number>): fc.Arbitrary<Paint> =>
    fc.record({ kind: fc.constant(kind), x: fc.nat(width - 1), y: fc.nat(height - 1), level });
  const paints = fc.oneof(
    paint('peak', fc.integer({ min: 1, max: ELEVATION_MAX })),
    paint('over', fc.integer({ min: ELEVATION_MAX + 1, max: ELEVATION_MAX + 3 })),
    paint('column', fc.constant(6)),
    paint('channel', fc.constant(2)),
    paint('pool', fc.nat(3)),
  );
  return fc.record({ near: steps<Drawn>(near, 47), anywhere: steps<Drawn>(anywhere, 93), paints: steps(paints, 30) });
}

/** The `planet` map the draws describe, with a cliff two cells out on every side of each house so
 *  some door faces it. */
function lawless(planet: string, draws: { near: Drawn[]; anywhere: Drawn[]; paints: Paint[] }): GridState {
  const state = createGridState(getMapTemplate(planet));
  const placed: PlacedObject[] = [...draws.near, ...draws.anywhere].map((d, i) => (
    { id: `lawless-${i}`, catalogId: d.item, position: { x: d.x, y: d.y }, rotation: d.rotation, elevation: 0 }
  ));
  for (const o of placed) state.objects.set(o.id, o);
  bumpObjectsVersion(state, { added: placed });
  const paint = (x: number, y: number, type: TerrainType, elevation: number) => {
    const cell = state.cells[y]?.[x];
    if (cell) cell.terrain = createDefaultTerrainCell(type, elevation);
  };
  for (const o of placed) {
    const item = getCatalogItem(o.catalogId);
    if (!item || !hasGate(item)) continue;
    const r = objectRect(o);
    for (let x = Math.floor(r.x) - 2; x <= Math.ceil(r.x + r.w) + 1; x++) {
      paint(x, Math.floor(r.y) - 2, TerrainType.Mountain, 3);
      paint(x, Math.ceil(r.y + r.h) + 1, TerrainType.Mountain, 3);
    }
  }
  for (const { kind, x, y, level } of draws.paints) {
    if (kind === 'channel') for (let d = 0; d < 4; d++) paint(x + d, y, TerrainType.Water, level);
    else paint(x, y, kind === 'pool' ? TerrainType.Water : TerrainType.Mountain, level);
  }
  state.cellsVersion++;
  return state;
}

describe.each(['hexia', 'tafa'])('auto repair of a %s map against every rule', (planet) => {
  it('[PLAN-27, PLAN-29] leaves a map every rule accepts, as its picture showed', () => {
    let lawful = 0;
    fc.assert(fc.property(lawlessDraws(planet), (draws) => {
      const lawlessMap = lawless(planet, draws);
      // A shrunk draw that breaks no rule proves nothing about repair, so it is skipped, not failed.
      if (isLegalMap(lawlessMap, createDefaultRegistry())) { lawful++; fc.pre(false); }
      const { result, legal } = autoRepaired(serialize(lawlessMap));
      expect(legal).toBe(true);
      expect(result?.unplanned ?? 0).toBe(0);
    }), runs(3));
    expect(lawful, 'a drawn map broke no rule').toBe(0);
  });
});

describe('a map over the regional load limit', () => {
  it('[PLAN-27] is no violation: the load leaves it as it is and calls it legal', () => {
    // The limit raises its own notice when the map opens; no rule or repair answers to it.
    const state = createGridState(getMapTemplate('hexia'));
    const item = getPlaceableWhere((i) => i.width === 1 && i.height === 1 && !findTrait(i, 'exclusionRadius') && catalogLoadValue(i.id) > 0)[0]!;
    const at = inlandSquare(state.template, 20);
    const placed: PlacedObject[] = [];
    for (let y = at.y + 2; y < at.y + 18; y++) for (let x = at.x + 2; x < at.x + 18; x++) {
      placed.push({ id: `heavy-${x}-${y}`, catalogId: item.id, position: { x, y }, rotation: 0, elevation: 0 });
    }
    for (const o of placed) state.objects.set(o.id, o);
    bumpObjectsVersion(state, { added: placed });
    expect([...getMapStats(state).chunks.values()].some((c) => isOverBudget(c.load))).toBe(true);
    expect(isLegalMap(state, createDefaultRegistry())).toBe(true);
    const { state: opened, cleared } = loadParsedSave(parseSave(JSON.parse(serialize(state))));
    expect(cleared.objects).toBe(0);
    expect(placed.every((o) => opened.objects.has(o.id))).toBe(true);
  });
});
