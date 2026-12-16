/** A placed group lays again from what stands of it: an object on the ground keeps the height of the
 *  ground under it, whatever height the map recorded for it when it was laid. */
import { describe, expect, it } from 'vitest';
import { mapGroups, type PlacedGroup } from '../../../core/model/placed-group';
import { TerrainType, type PlacedObject } from '../../../core/model/types';
import { copyGroup, movedPlacement, relayGroup, type BlueprintBody } from '../../../tools/blueprint';
import { objectElevation } from '../../../state/objects/object-geometry';
import { world } from '../../spec/_world';

const LAMP = 'decoration-floradise-streetlamp';

/** A 2 by 2 frame on 3 by 3 terrain cells: a layer-2 block on the first cell and a lamp anchored at
 *  (0.5, 0.5), which covers the middle cell, on the ground diagonally beside the block. */
const BODY: BlueprintBody = {
  w: 2, h: 2,
  cells: Array.from({ length: 9 }, (_, i) => (i === 0 ? { type: TerrainType.Mountain, rise: 2 } : null)),
  objects: [{ catalogId: LAMP, x: 0.5, y: 0.5, rotation: 0, rise: 0 }],
};

/** The lamp of the one group on the map, recorded at `elevation` in the map and in its group, as a
 *  map an earlier build saved holds an object it stood on the block beside it. */
function recordedAt(w: ReturnType<typeof world>, elevation: number): { group: PlacedGroup; lamp: PlacedObject } {
  const [group] = mapGroups(w.state);
  const laid = group!.objects.find((o) => o.catalogId === LAMP)!;
  const lamp = { ...laid, elevation };
  w.state.objects.set(lamp.id, lamp);
  const stale = { ...group!, objects: group!.objects.map((o) => (o.id === lamp.id ? lamp : o)) };
  w.state.groups = [stale];
  return { group: stale, lamp };
}

describe('a placed group laid again', () => {
  it('lays an object on the ground at the ground under it, not at the height the map recorded', () => {
    const w = world();
    const at = w.openGround(8, 3);
    const placed = w.sandbox.placeBody(BODY, at, 'Lamp');
    expect(placed).not.toBeNull();
    const ground = placed!.base;
    const { group } = recordedAt(w, ground + 2);

    expect(copyGroup(w.state, group).members.find((m) => m.catalogId === LAMP)?.rise).toBe(0);

    const laid = relayGroup(w.sandbox.door(), group, movedPlacement({ x: at.x + 4, y: at.y }));
    expect(laid?.skips.objects).toBe(0);
    const moved = [...w.state.objects.values()].find((o) => o.catalogId === LAMP)!;
    expect(moved.position).toEqual({ x: at.x + 4.5, y: at.y + 0.5 });
    expect(objectElevation(w.state, moved)).toBe(ground);
    expect(moved.elevation).toBe(ground);
  });
});
