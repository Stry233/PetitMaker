/**
 * An object that sits on the ground is at the ground's height, whatever it recorded when it landed.
 *
 * `PlacedObject.elevation` is a placement-time cache that nothing re-derives, so any terrain edit
 * under a standing object leaves it stale and the object draws at a height the ground no longer has.
 *
 * A spanning object is an exception: a bridge and a ramp are placed across a gap or a step by
 * their own traits, so their elevation is the high end they reach and no cell beneath them holds it.
 * A terrain-base object (the plaza) is the other: its footprint is itself a base at its authored
 * elevation, the same field the base-support rule reads.
 */
import { describe, expect, it } from 'vitest';
import { laidElevation, objectElevation } from '../../../state/objects/object-geometry';
import { objectSummary } from '../../../state/selection/selection';
import { surfaceElevation } from '../../../core/domain/terrain/terrain-surface';
import { makeState, setTerrain } from '../../_support/map-state';
import { TerrainType, type GridState, type PlacedObject } from '../../../core/model/types';
import { CellZone } from '../../../core/game/zones';

const SIZE = 20;

function flatMap(): GridState {
  const state = makeState(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) state.cells[y]![x]!.zone = CellZone.Grass;
  return state;
}

function put(state: GridState, catalogId: string, x: number, y: number, elevation = 0): PlacedObject {
  const obj: PlacedObject = { id: `o-${x}-${y}`, catalogId, position: { x, y }, rotation: 0, elevation };
  state.objects.set(obj.id, obj);
  return obj;
}

describe('objectElevation', () => {
  it('follows the ground when the ground moves under it', () => {
    const state = flatMap();
    const road = put(state, 'path-overgrown-dirt', 5, 5);
    expect(objectElevation(state, road)).toBe(0);

    setTerrain(state, 5, 5, TerrainType.Mountain, 2);

    expect(objectElevation(state, road), 'the road is on the bench now').toBe(2);
    expect(road.elevation, 'and the stored number is still the stale one it was placed with').toBe(0);
  });

  it('agrees with the terrain kernel, which is the one answer to what a surface is', () => {
    const state = flatMap();
    for (let tier = 1; tier <= 3; tier++) setTerrain(state, 8, tier + 4, TerrainType.Mountain, tier);
    for (let tier = 1; tier <= 3; tier++) {
      const o = put(state, 'path-overgrown-dirt', 8, tier + 4);
      expect(objectElevation(state, o)).toBe(surfaceElevation(state.cells[tier + 4]![8]!.terrain));
    }
  });

  it('leaves a spanning crossing on the height it reaches', () => {
    // A ramp climbs from the ground to tier 2 and is stored at its high end. The cell under its
    // anchor is the low one, so deriving from the ground would drop it to the foot of its own slope.
    const state = flatMap();
    const ramp = put(state, 'ramp-park-steps', 6, 6, 2);
    expect(objectElevation(state, ramp)).toBe(2);

    setTerrain(state, 6, 6, TerrainType.Mountain, 1);
    expect(objectElevation(state, ramp), 'still its own span, not the ground it starts from').toBe(2);
  });

  it('a building carried up by a raise stands on the raise', () => {
    const state = flatMap();
    const house = put(state, 'building-myhouse', 10, 10);
    for (let y = 9; y <= 13; y++) for (let x = 9; x <= 13; x++) setTerrain(state, x, y, TerrainType.Mountain, 1);
    expect(objectElevation(state, house)).toBe(1);
  });

  it('an item on half cells stands on the ground its footprint covers, never on higher ground beside it', () => {
    // A 1 by 1 street lamp anchored at (9.5, 10.5) covers exactly terrain cell (10, 11). The cells
    // left of it, above it and diagonally above-left are a tier-3 plateau it only touches.
    const state = flatMap();
    for (let y = 5; y <= 14; y++) for (let x = 5; x <= 14; x++) setTerrain(state, x, y, TerrainType.Mountain, 1);
    for (const [x, y] of [[9, 10], [10, 10], [9, 11]] as const) setTerrain(state, x, y, TerrainType.Mountain, 3);
    const lamp = put(state, 'decoration-floradise-streetlamp', 9.5, 10.5, 3);
    expect(objectElevation(state, lamp)).toBe(1);
    expect(laidElevation(state, lamp)).toBe(1);
    // On the plateau side of the same corner it stands on the plateau.
    const onPlateau = put(state, 'decoration-floradise-streetlamp', 8.5, 9.5, 1);
    expect(objectElevation(state, onPlateau)).toBe(3);
  });

  it('the selection card names the layer an object stands on, not the height it recorded', () => {
    const state = flatMap();
    setTerrain(state, 9, 10, TerrainType.Mountain, 2);
    const lamp = put(state, 'decoration-floradise-streetlamp', 9.5, 10.5, 2);
    expect(objectSummary(state, lamp).layer).toBe(0);
  });

  it('a landmark stands on the surface under its anchor, whatever it stored', () => {
    const state = flatMap();
    const plaza: PlacedObject = {
      id: '__plaza__', catalogId: '__plaza__', position: { x: 4, y: 4 },
      rotation: 0, elevation: 3, width: 4, height: 3, color: '#e2e8f0', locked: true,
    };
    state.objects.set(plaza.id, plaza);
    expect(objectElevation(state, plaza), 'flat ground').toBe(0);
    // A layer-1 mountain on the terrain cells [4, 8) x [4, 7) rests on, x 4 to 8 and y 4 to 7.
    for (let y = 4; y <= 7; y++) for (let x = 4; x <= 8; x++) setTerrain(state, x, y, TerrainType.Mountain, 1);
    expect(objectElevation(state, plaza)).toBe(1);
  });
});
