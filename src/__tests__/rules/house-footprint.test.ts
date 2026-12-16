import { expect, it } from 'vitest';
import { TerrainType } from '../../core/model/types';
import { getPlacedObjectSize } from '../../state/objects/object-geometry';
import { getCatalogItem } from '../../state/catalog/catalog';
import { placementOverlapRule } from '../../rules/placement/placement-overlap';
import { traitPlacementRule } from '../../rules/placement/placement';
import { serialize } from '../../io/save/json-codec';
import { deserialize } from '../_support/save-file';
import { makeObject, makeState, placeCmd, setTerrain } from '../_support/map-state';

const cases = ['building-myhouse', 'building-bamboo-cabin', 'building-plush-cabin'].flatMap(id =>
  ([0, 90, 180, 270] as const).map(rotation => ({ id, rotation })));

it.each(cases)('reserves $id’s full footprint and no more at $rotation degrees', ({ id, rotation }) => {
  const house = makeObject(id, 4, 4, rotation);
  const item = getCatalogItem(id)!;
  const { w, h } = getPlacedObjectSize(house);
  expect([w, h]).toEqual(rotation % 180 === 0 ? [item.width, item.height] : [item.height, item.width]);
  const state = makeState(24, 24);
  state.objects.set(house.id, house);
  for (const [x, y] of [[4 + w - 1, 4], [4, 4 + h - 1], [4 + w - 1, 4 + h - 1]]) {
    expect(placementOverlapRule.validate(placeCmd(makeObject('flower-rose', x!, y!)), state)).toHaveLength(1);
  }
  for (const [x, y] of [[4 + w, 4], [4, 4 + h]]) {
    expect(placementOverlapRule.validate(placeCmd(makeObject('flower-rose', x!, y!)), state)).toHaveLength(0);
  }
  const restored = deserialize(serialize(state), state.template);
  expect(restored.objects.get(house.id)).toEqual(house);
  expect(getPlacedObjectSize(restored.objects.get(house.id)!)).toEqual({ w, h });
  const terrain = makeState(24, 24);
  expect(traitPlacementRule.validate(placeCmd(house), terrain)).toHaveLength(0);
  setTerrain(terrain, 4 + w - 1, 4 + h - 1, TerrainType.Water, 0);
  expect(traitPlacementRule.validate(placeCmd(house), terrain)).toHaveLength(1);
});

it.each([0, 90, 180, 270] as const)('reserves the Omni-Gallery\'s full game footprint at %s degrees', rotation => {
  const pavilion = makeObject('facility-pavilion', 4, 4, rotation);
  const { w, h } = getPlacedObjectSize(pavilion);
  const item = getCatalogItem('facility-pavilion')!;
  expect([w, h]).toEqual(rotation % 180 === 0 ? [item.width, item.height] : [item.height, item.width]);
  const state = makeState(24, 24);
  state.objects.set(pavilion.id, pavilion);
  for (const [x, y] of [[4 + w - 1, 4], [4, 4 + h - 1]]) {
    expect(placementOverlapRule.validate(placeCmd(makeObject('flower-rose', x!, y!)), state)).toHaveLength(1);
  }
  for (const [x, y] of [[4 + w, 4], [4, 4 + h]]) {
    expect(placementOverlapRule.validate(placeCmd(makeObject('flower-rose', x!, y!)), state)).toHaveLength(0);
  }
  const terrain = makeState(24, 24);
  expect(traitPlacementRule.validate(placeCmd(pavilion), terrain)).toHaveLength(0);
  setTerrain(terrain, 4 + w - 1, 4 + h - 1, TerrainType.Water, 0);
  expect(traitPlacementRule.validate(placeCmd(pavilion), terrain)).toHaveLength(1);
});
