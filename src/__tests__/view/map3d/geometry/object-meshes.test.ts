import { describe, it, expect } from 'vitest';
import { objectInstance } from '../../../../view/map3d/geometry/object-meshes';
import { GROUND_SLAB_Y, LAYER_HEIGHT, SPAN_DECK_CLEARANCE, PLATFORM_UNIT_H, ROAD_DECAL_LIFT, platformTopY } from '../../../../view/map3d/geometry/coords';
import { __setCatalogItem } from '../../../../state/catalog';
import { TerrainType } from '../../../../core/model/types';
import { CellZone } from '../../../../core/game/zones';
import type { GridState, MapTemplate, PlacedObject } from '../../../../core/model/types';
import { ItemCategory } from '../../../../config/catalog/categories';

function emptyGrid(w: number, h: number, objects: PlacedObject[]): GridState {
  const template: MapTemplate = {
    id: 't', name: { en: 't' }, width: w, height: h,
    zones: Array.from({ length: h }, () => Array.from({ length: w }, () => CellZone.Grass)),
    landmarks: [],
  };
  const cells = Array.from({ length: h }, () => Array.from({ length: w }, () => ({ zone: CellZone.Grass, terrain: null })));
  const map = new Map<string, PlacedObject>();
  for (const o of objects) map.set(o.id, o);
  return { template, cells, objects: map, objectsVersion: 0, cellsVersion: 0, lockedLayers: new Set() };
}

/** The instance `obj` places as on `state` and the group it joins, as the 3D view places it. */
function placed(state: GridState, obj: PlacedObject) {
  const one = objectInstance(state, obj);
  expect(one, `${obj.id} is instanced`).not.toBeNull();
  return one!;
}

describe('preview3d/object-meshes', () => {
  it('groups objects under their catalog category archetype', () => {
    __setCatalogItem({ id: 'oak', category: ItemCategory.Tree, name: { en: 'Oak' }, width: 1, height: 1, loadValue: 0, rotatable: false, placementMode: 'point', traits: [] });
    const obj: PlacedObject = { id: 'a', catalogId: 'oak', position: { x: 2, y: 2 }, rotation: 0, elevation: 0 };
    expect(placed(emptyGrid(8, 8, [obj]), obj).groupKey).toBe('a:' + ItemCategory.Tree);
  });

  it('an item with a bespoke 3D model groups under m:<catalogId> at scale 1', () => {
    // other-medium-trading-rack has a model3d in the catalog (a real catalog item).
    const obj: PlacedObject = { id: 's', catalogId: 'other-medium-trading-rack', position: { x: 3, y: 3 }, rotation: 0, elevation: 0 };
    const { groupKey, inst } = placed(emptyGrid(8, 8, [obj]), obj);
    expect(groupKey).toBe('m:other-medium-trading-rack');
    expect(inst.scaleX).toBe(1); // model is authored at the item's footprint, not scaled
    expect(inst.scaleZ).toBe(1);
  });

  it('off-catalog self-described objects (plaza) use the platform archetype', () => {
    const plaza: PlacedObject = { id: '__plaza__', catalogId: '__plaza__', position: { x: 1, y: 1 }, rotation: 0, elevation: 1, width: 3, height: 2, color: '#e2e8f0', locked: true };
    const state = emptyGrid(8, 8, [plaza]);
    // A layer-1 mountain on the terrain cells [1, 4) x [1, 3) rests on.
    for (let y = 1; y <= 3; y++) for (let x = 1; x <= 4; x++) state.cells[y]![x]!.terrain = { type: TerrainType.Mountain, elevation: 1 };
    const { groupKey, inst } = placed(state, plaza);
    expect(groupKey).toBe('a:platform');
    expect(inst.scaleX).toBeCloseTo(3);
    expect(inst.scaleZ).toBeCloseTo(2);
    // A platform floor has no thickness of its own: it lies on the mountain's top, lifted only by
    // the separation a road coating keeps.
    expect(inst.y).toBeCloseTo(LAYER_HEIGHT);
    expect(inst.scaleY).toBe(1);
    expect(platformTopY(1) - LAYER_HEIGHT).toBeCloseTo(PLATFORM_UNIT_H);
    expect(PLATFORM_UNIT_H).toBeCloseTo(ROAD_DECAL_LIFT);
  });

  it('a platform on flat ground lies on the ground slab', () => {
    const plaza: PlacedObject = { id: '__plaza__', catalogId: '__plaza__', position: { x: 1, y: 1 }, rotation: 0, elevation: 0, width: 3, height: 2, color: '#e2e8f0', locked: true };
    const { groupKey, inst } = placed(emptyGrid(8, 8, [plaza]), plaza);
    expect(groupKey).toBe('a:platform');
    expect(inst.y).toBe(GROUND_SLAB_Y);
    expect(inst.scaleY).toBe(1);
  });

  it('a 90°-rotated 2×1 object orients via rotationY but keeps unrotated scale', () => {
    __setCatalogItem({ id: 'hall', category: ItemCategory.Building, name: { en: 'Hall' }, width: 2, height: 1, loadValue: 0, rotatable: true, placementMode: 'point', traits: [] });
    const obj: PlacedObject = { id: 'b', catalogId: 'hall', position: { x: 0, y: 0 }, rotation: 90, elevation: 0 };
    const { groupKey, inst } = placed(emptyGrid(8, 8, [obj]), obj);
    expect(groupKey).toBe('a:' + ItemCategory.Building);
    expect(inst.scaleX).toBeCloseTo(2);  // unrotated width
    expect(inst.scaleZ).toBeCloseTo(1);  // unrotated height
    // Yaw = 2D-rotation + π (models front their door on −Z, but 2D fronts rot 0 south).
    expect(inst.rotationY).toBeCloseTo(Math.PI / 2);
  });

  it('a ramp sits at the LOW elevation (n−drop) and spans up one layer, facing the right way', () => {
    __setCatalogItem({ id: 'ramp1', category: ItemCategory.Ramp, name: { en: 'Ramp' }, width: 1, height: 2, loadValue: 0, rotatable: true, placementMode: 'point', traits: [{ type: 'heightDrop', layers: 1 }] });
    const obj: PlacedObject = { id: 'rp', catalogId: 'ramp1', position: { x: 0, y: 0 }, rotation: 0, elevation: 2 };
    const { groupKey, inst } = placed(emptyGrid(8, 8, [obj]), obj);
    expect(groupKey).toBe('a:' + ItemCategory.Ramp);
    expect(inst.y + inst.scaleY).toBeCloseTo(LAYER_HEIGHT * 2 + SPAN_DECK_CLEARANCE);
    expect(inst.y).toBeLessThan(LAYER_HEIGHT * 1);              // low tip tucked just below layer n−1=1 (a road meeting it sits on top)
    expect(inst.y).toBeGreaterThan(LAYER_HEIGHT * 1 - 0.2);     // …only slightly
    expect(inst.rotationY).toBeCloseTo(Math.PI);                // rot 0 → high end faces the −Z (start) side
  });
});

describe('ground-level placement sits on the visible surface', () => {
  it('an elevation-0 object stands on the ground slab, not buried inside it', () => {
    // The land slab tops at GROUND_SLAB_Y; an object based at raw layer 0 sinks a
    // third of a flower into it, and the buried faces depth-fight the slab plane
    // (small models shimmer at viewing distance). Elevated terrain has no slab
    // (its surface is layerToY(e)), so only layer 0 carries the offset.
    const flora: PlacedObject = {
      id: 'f', catalogId: 'flower-bellflower', position: { x: 3, y: 3 },
      rotation: 0, elevation: 0,
    };
    const { inst } = placed(emptyGrid(10, 10, [flora]), flora);
    expect(inst.y).toBeCloseTo(GROUND_SLAB_Y, 6);
  });

  it('an elevated object still sits flush on its terrain top', () => {
    const flora: PlacedObject = {
      id: 'f', catalogId: 'flower-bellflower', position: { x: 3, y: 3 },
      rotation: 0, elevation: 2,
    };
    // The terrain puts it up there. A body that sits on the ground is drawn at the ground, so a
    // fixture that raised only the stored number would assert a stale elevation.
    const grid = emptyGrid(10, 10, [flora]);
    grid.cells[3]![3]!.terrain = { type: TerrainType.Mountain, elevation: 2, corners: ['square', 'square', 'square', 'square'] };
    const { inst } = placed(grid, flora);
    expect(inst.y).toBeCloseTo(LAYER_HEIGHT * 2, 6);
  });
});
