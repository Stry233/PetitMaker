/** Farmland in the 3D view: each cell a raised mound, and a crop standing on its top, laid or ghosted. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { world, type SpecWorld } from '../_world';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { candidateObject } from '../../../tools/objects';
import { objectElevation } from '../../../state/objects/object-geometry';
import { moundOf } from '../../../state/objects/stand-height';
import { objectInstance } from '../../../view/map3d/geometry/objects/object-meshes';
import { surfaceY } from '../../../view/map3d/geometry/coords';
import type { PlacedObject } from '../../../core/model/types';

const CROP = 'crop-tomato';
const FARMLAND = 'path-farmland';
const FLOWER = 'flower-rose';

/** How far above the ground under it `obj`'s 3D body stands, in cells. */
const standsAbove = (w: SpecWorld, obj: PlacedObject): number =>
  objectInstance(w.state, obj)!.inst.y - surfaceY(objectElevation(w.state, obj));

describe('farmland mounds', () => {
  const height = moundOf(getCatalogItem(FARMLAND))!.height;

  spec('UI-102', 'a crop stands on its mound’s top in 3D, on farmland it laid or farmland laid first', () => {
    const w = world();
    const at = w.openGround(4, 1);
    w.sandbox.beginStroke();
    const own = w.place(CROP, at.x, at.y).id!;
    expect(w.place(FARMLAND, at.x + 2, at.y).ok).toBe(true);
    const onLaid = w.place(CROP, at.x + 2, at.y).id!;
    expect(w.sandbox.commit()).toEqual([]);
    expect(height).toBeGreaterThan(0);
    expect(standsAbove(w, w.object(own)!)).toBeCloseTo(height, 6);
    expect(standsAbove(w, w.object(onLaid)!)).toBeCloseTo(height, 6);
  });

  spec('UI-102', 'a crop about to land on grass is shown at the height it lands at', () => {
    const w = world();
    const at = w.openGround(1, 1);
    const ghost = candidateObject(getCatalogItem(CROP)!, at, 0, w.state);
    expect(standsAbove(w, ghost)).toBeCloseTo(height, 6);
  });

  spec('UI-102', 'an item on grass stands on the ground', () => {
    const w = world();
    const at = w.openGround(1, 1);
    const id = w.place(FLOWER, at.x, at.y).id!;
    expect(standsAbove(w, w.object(id)!)).toBe(0);
  });
});
