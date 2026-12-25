import { describe, expect, it } from 'vitest';
import { TerrainType, ROTATIONS, type GridState, type PlacedObject, type Rotation } from '../../../core/model/types';
import { CellZone } from '../../../core/game/zones';
import { getCell } from '../../../core/model/grid-model';
import { createDefaultRegistry, createPlanetRegistry } from '../../../rules/index';
import { isLegalMap } from '../../../rules/legality';
import { doorOf, objectRect } from '../../../state/objects/object-geometry';
import { clearUnderLandmarks } from '../../../tools/repair/landmark-clearance';
import { eraseCmd, makeExecutor, makeState, paintCmd, placeCmd, setTerrain, setZone } from '../../_support/map-state';
import { serialize } from '../../../io/save/json-codec';
import { deserialize } from '../../_support/save-file';

const CABIN = 'building-forest-cabin';
const AT = { x: 12, y: 12 };

const cabin = (rotation: Rotation, elevation = 1, at = AT): PlacedObject =>
  ({ id: `cabin-${rotation}`, catalogId: CABIN, position: { ...at }, rotation, elevation });

/** A 32 x 32 plateau at layer 1. */
function plateau(): GridState {
  const state = makeState(32, 32);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) setTerrain(state, x, y, TerrainType.Mountain, 1);
  return state;
}

/** How far out from the door side of `house`'s footprint the near edge of a cell lies, for a cell
 *  covering [x + shift, x + shift + 1) on the object grid: shift -0.5 for a terrain cell, 0 for a
 *  placement cell. Negative behind the door side. */
function outFrom(house: PlacedObject, x: number, y: number, shift: number): number {
  const r = objectRect(house);
  const { facing } = doorOf(r, house.rotation);
  if (facing.y > 0) return y + shift - (r.y + r.h);
  if (facing.y < 0) return r.y - (y + shift + 1);
  if (facing.x > 0) return x + shift - (r.x + r.w);
  return r.x - (x + shift + 1);
}

/** Runs `apply` on every cell of the 32 x 32 map whose near edge lies `edge` or more cells out from
 *  the door side (terrain cells, or placement cells with `zones`), and checks one lies exactly there. */
function beyond(house: PlacedObject, edge: number, apply: (x: number, y: number) => void, zones = false): void {
  let at = 0;
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const out = outFrom(house, x, y, zones ? 0 : -0.5);
      if (out === edge) at++;
      if (out >= edge) apply(x, y);
    }
  }
  expect(at, `a cell edge lies ${edge} cells out`).toBeGreaterThan(0);
}

const cliff = (state: GridState) => (x: number, y: number) => { getCell(state.cells, x, y)!.terrain = null; };
const rise = (state: GridState) => (x: number, y: number) => setTerrain(state, x, y, TerrainType.Mountain, 2);
const water = (state: GridState) => (x: number, y: number) => setTerrain(state, x, y, TerrainType.Water, 1);
const sea = (state: GridState) => (x: number, y: number) => setZone(state, x, y, CellZone.Void);

const refusals = (state: GridState, house: PlacedObject, registry = createDefaultRegistry()): string[] =>
  registry.validatePreCommand(placeCmd(house), state).map((e) => e.ruleId);

describe('the ground a house asks for', () => {
  // Terrain cell edges lie on half cells out from a whole-cell footprint and placement cell edges on
  // whole cells, so each case begins on the nearest edge its grid has past the footprint's door side.
  const cases: [string, number, (s: GridState) => (x: number, y: number) => void, boolean?][] = [
    ['a drop half a cell past its door side', 0.5, cliff],
    ['higher ground half a cell past its door side', 0.5, rise],
    ['water half a cell past its door side', 0.5, water],
    ['the sea at its door side', 0, sea, true],
  ];
  const each = ROTATIONS.flatMap((rotation) => cases.map(([what, edge, shape, zones]) => ({ rotation, what, edge, shape, zones })));

  it.each(each)('at $rotation degrees, takes a house with $what', ({ rotation, edge, shape, zones }) => {
    const state = zones ? makeState(32, 32) : plateau();
    const house = cabin(rotation, zones ? 0 : 1);
    beyond(house, edge, shape(state), zones);
    expect(refusals(state, house)).toEqual([]);
  });

  it.each(ROTATIONS)('at %i degrees, keeps the row at the door inside the footprint under the flat rule', (rotation) => {
    // The terrain row half under the footprint's door edge is part of the ground the house rests on.
    const state = plateau();
    const house = cabin(rotation);
    beyond(house, -0.5, cliff(state));
    expect(refusals(state, house)).toEqual(['V-PLACE-TRAIT']);
  });

  it('takes a door facing the map edge a cell away', () => {
    const state = makeState(32, 32);
    expect(refusals(state, cabin(90, 0, { x: 1, y: 12 }))).toEqual([]);
  });

  it('takes a terrain edit right in front of a standing door', () => {
    const state = plateau();
    const exec = makeExecutor(state);
    expect(exec.execute(placeCmd(cabin(0))).success).toBe(true);
    // The door side is y = 17: terrain row 18 starts half a cell out.
    expect(exec.execute(eraseCmd([{ x: 14, y: 18 }])).errors.map((e) => e.ruleId)).toEqual([]);
    expect(exec.execute(paintCmd([{ x: 13, y: 18 }], TerrainType.Mountain, 2)).errors.map((e) => e.ruleId)).toEqual([]);
    expect(exec.execute(paintCmd([{ x: 15, y: 18 }], TerrainType.Water, 1)).errors.map((e) => e.ruleId)).toEqual([]);
    // The row half under the footprint stays the house's own ground.
    expect(exec.execute(eraseCmd([{ x: 14, y: 17 }])).errors.map((e) => e.ruleId)).toEqual(['V-PLACE-BLOCK']);
  });

  it('opens a map saved with a house at a ledge as it was saved, and edits it', () => {
    const old = plateau();
    old.objects.set('cabin-0', cabin(0));
    beyond(cabin(0), 0.5, cliff(old));
    const restored = deserialize(serialize(old), old.template);
    const rules = createDefaultRegistry();
    expect(clearUnderLandmarks(restored, rules).report).toBeUndefined();
    expect(restored.objects.get('cabin-0')).toEqual(cabin(0));
    expect(isLegalMap(restored, rules)).toBe(true);
    expect(rules.validatePreCommand(paintCmd([{ x: 15, y: 19 }], TerrainType.Mountain, 1), restored).map((e) => e.ruleId)).toEqual([]);
  });

  it('in the planet editor, takes a ground edit that turns the cell before a door to sea', () => {
    const state = makeState(32, 32);
    const exec = makeExecutor(state, createPlanetRegistry());
    expect(exec.execute(placeCmd(cabin(0, 0))).success).toBe(true);
    const toSea = (x: number, y: number) => ({ ...eraseCmd([{ x, y }]), ground: CellZone.Void as const });
    expect(exec.execute(toSea(14, 18)).errors.map((e) => e.ruleId)).toEqual([]);
  });
});
