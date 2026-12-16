import { describe, expect, it } from 'vitest';
import { writtenFootprints } from '../../../../io/save/admission/footprints';
import { getCatalogItem } from '../../../../state/catalog/catalog';
import { doorOf, objectRect, resizedPosition } from '../../../../state/objects/object-geometry';
import type { PlacedObject, Rotation } from '../../../../core/model/types';
import { NEIGHBORS } from '../../../../config/neighbors';

/** Footprints as the game has them: width across the front, depth from front to back. Every
 *  neighbour's house is 4 by 5. */
const GAME = [
  ...NEIGHBORS.flatMap((n) => (n.profile ? [{ id: n.profile.house, width: 4, height: 5 }] : [])),
  { id: 'facility-pavilion', width: 4, height: 6 },
];

describe.each(GAME)('$id', ({ id, width, height }) => {
  it(`is ${width} wide and ${height} deep, as in the game`, () => {
    const item = getCatalogItem(id)!;
    expect([item.width, item.height]).toEqual([width, height]);
  });

  it.each([0, 90, 180, 270] as const)('opens from a file written before the fix where it stood, at %i degrees', (rotation: Rotation) => {
    const item = getCatalogItem(id)!;
    const was = writtenFootprints(undefined)(id)!;
    const obj: PlacedObject = { id: 'o', catalogId: id, position: { x: 30, y: 30 }, rotation, elevation: 0 };
    const before = objectRect(obj, { ...item, width: was.width, height: was.height });
    const now = objectRect({ ...obj, position: resizedPosition(obj, was) }, item);
    const turned = rotation % 180 !== 0;
    expect([now.w, now.h]).toEqual(turned ? [height, width] : [width, height]);
    const doorBefore = doorOf(before, rotation).gate, doorNow = doorOf(now, rotation).gate;
    const centre = (r: typeof now) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
    const kept = doorBefore.x === doorNow.x && doorBefore.y === doorNow.y;
    const centred = Math.abs(centre(before).x - centre(now).x) <= 0.5 && Math.abs(centre(before).y - centre(now).y) <= 0.5;
    expect(kept || centred).toBe(true);
  });
});
