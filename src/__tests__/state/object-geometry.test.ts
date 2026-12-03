import { describe, it, expect } from 'vitest';
import { hasHalfStep, resolveAnchor, buildObjectOccupancy, placementGrab, snapsOwnPlacement, resizedPosition, doorOf, objectRect } from '../../state/object-geometry';
import { isSelfSnappingTrait } from '../../core/model/traits';
import { getFootprint, getRotatedSize } from '../../core/grid/footprint';
import { getAllItems, getCatalogItem } from '../../state/catalog';
import { ROTATIONS, type CatalogItem, type PlacedObject } from '../../core/model/types';
import { makeState } from '../_support/map-state';
import { ItemCategory } from '../../config/catalog/categories';

/** A pointer read at (x, y) on both grids: the anchor the item snaps it to. */
const snapAt = (item: CatalogItem, x: number, y: number) => resolveAnchor(item, { x, y }, { x, y });

const HALF_STEP_CATEGORIES: readonly string[] = [ItemCategory.Bridge, ItemCategory.Ramp];

describe('hasHalfStep', () => {
  it('is true for every bridge and ramp catalog item', () => {
    const offenders = getAllItems().filter(
      (i) => HALF_STEP_CATEGORIES.includes(i.category) && !hasHalfStep(i),
    );
    expect(offenders.map((i) => i.id)).toEqual([]);
  });

  it('is false for a plain item with no halfStep trait', () => {
    expect(hasHalfStep(getCatalogItem('tree-apple')!)).toBe(false);
  });
});

describe('snapsOwnPlacement', () => {
  it('holds exactly for the catalog items carrying a self-snapping trait', () => {
    const items = getAllItems();
    const declared = items.filter((i) => i.traits.some((t) => isSelfSnappingTrait(t.type)));
    expect(declared.length, 'the catalog has bridges and ramps').toBeGreaterThan(0);
    expect(isSelfSnappingTrait('flat')).toBe(false);
    expect(items.filter(snapsOwnPlacement).map((i) => i.id)).toEqual(declared.map((i) => i.id));
  });

  it('is false for a missing item and a plain one', () => {
    expect(snapsOwnPlacement(undefined)).toBe(false);
    expect(snapsOwnPlacement(getCatalogItem('tree-apple'))).toBe(false);
  });
});

describe('anchor snapping', () => {
  const halfStepItem: CatalogItem = {
    id: 'test-half', category: ItemCategory.Ramp, name: { en: 'Test Half' },
    width: 2, height: 4, loadValue: 0, rotatable: false, placementMode: 'point',
    traits: [{ type: 'halfStep' }],
  };
  const plainItem: CatalogItem = {
    id: 'test-plain', category: ItemCategory.Tree, name: { en: 'Test Plain' },
    width: 1, height: 1, loadValue: 0, rotatable: false, placementMode: 'point',
    traits: [],
  };

  it('snaps a halfStep item to the nearest half cell', () => {
    expect(snapAt(halfStepItem, 7.3, 5.1)).toEqual({ x: 7.5, y: 5 });
    expect(snapAt(halfStepItem, 7.7, 5.4)).toEqual({ x: 7.5, y: 5.5 });
  });

  it('snaps a plain item to the whole-cell grid', () => {
    expect(snapAt(plainItem, 7.3, 5.6)).toEqual({ x: 7, y: 6 });
  });
});

describe('buildObjectOccupancy: a half anchor aligns exactly with the terrain grid', () => {
  it('occupies exactly the terrain cells under a half-anchored footprint, none beyond it', () => {
    const state = makeState();
    state.objects.set('slab', {
      // Self-described footprint (width/height): occupancy reads the rect, not any trait.
      id: 'slab', catalogId: 'path-overgrown-dirt',
      position: { x: 7.5, y: 5 }, width: 2, height: 1, rotation: 0, elevation: 0,
    });
    const occ = buildObjectOccupancy(state);
    expect(occ.has('8,5')).toBe(true);
    expect(occ.has('9,5')).toBe(true);
    expect(occ.has('7,5')).toBe(false); // half-anchor lines up on the terrain boundary, no bleed
    expect(occ.has('10,5')).toBe(false);
  });
});

describe('placementGrab', () => {
  it('puts the pointer cell on the footprint centre cell (left of and above the middle on an even side), turned with the item', () => {
    const plain = getAllItems().filter((i) => !snapsOwnPlacement(i) && !hasHalfStep(i));
    for (const item of plain) for (const rotation of [0, 90] as const) {
      const at = { x: 40, y: 40 };
      const anchor = resolveAnchor(item, at, undefined, placementGrab(item, rotation));
      const { w, h } = getRotatedSize(item, rotation);
      const cells = getFootprint(anchor.x, anchor.y, w, h);
      expect(cells, item.id).toContainEqual(at);
      // As many cells on the far side of the pointer as on the near side, or one more.
      const left = at.x - anchor.x, right = anchor.x + w - 1 - at.x;
      const up = at.y - anchor.y, down = anchor.y + h - 1 - at.y;
      expect([right - left, down - up].every((d) => d === 0 || d === 1), `${item.id} at ${rotation}`).toBe(true);
    }
  });

  it('is nothing for a bridge or ramp, which aims by the gap or cliff under the pointer', () => {
    for (const item of getAllItems().filter(snapsOwnPlacement)) expect(placementGrab(item, 0), item.id).toEqual({ x: 0, y: 0 });
  });
});

describe('resizedPosition', () => {
  const placed = (catalogId: string, x: number, y: number, rotation: PlacedObject['rotation']): PlacedObject =>
    ({ id: 'o', catalogId, position: { x, y }, rotation, elevation: 0 });

  it('keeps a house\'s door cell and the side it faces at every turn, growing or shrinking', () => {
    const house = getCatalogItem('building-myhouse')!;
    for (const was of [{ width: 7, height: 4 }, { width: 5, height: 5 }, { width: 3, height: 3 }, { width: 8, height: 6 }]) {
      for (const rotation of ROTATIONS) {
        const before = placed(house.id, 20, 20, rotation);
        const at = resizedPosition(before, was, house);
        const door = doorOf(objectRect(before, { ...house, ...was }), rotation);
        expect(doorOf(objectRect({ ...before, position: at }, house), rotation), `${was.width}x${was.height} at ${rotation}`).toEqual(door);
      }
    }
  });

  it('keeps anything without a door on its centre, rounded onto its own grid', () => {
    const tree = getCatalogItem('tree-apple')!;
    expect(resizedPosition(placed(tree.id, 10, 10, 0), { width: 3, height: 3 }, tree)).toEqual({ x: 11, y: 11 });
    expect(resizedPosition(placed(tree.id, 10, 10, 0), { width: 2, height: 1 }, tree)).toEqual({ x: 11, y: 10 });
    const ramp = getAllItems().find(hasHalfStep)!;
    const at = resizedPosition(placed(ramp.id, 10, 10, 90), { width: ramp.width + 1, height: ramp.height }, ramp);
    expect(at).toEqual({ x: 10, y: 10.5 });
  });

  it('leaves an object whose footprint is unchanged where it is', () => {
    const tree = getCatalogItem('tree-apple')!;
    const before = placed(tree.id, 4, 5, 180);
    expect(resizedPosition(before, { width: tree.width, height: tree.height }, tree)).toBe(before.position);
  });
});
