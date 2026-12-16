/**
 * V-PLACE-MAX: per-item placement cap (pre-command).
 *
 * An item with `maxCount` set may exist on the map at most that many times.
 * Used for one-of-a-kind items, which set maxCount: 1. Items without the field
 * are unlimited. Validation runs before the object is added, so the new object
 * is not yet in state.objects — reject once the existing count reaches the cap. A
 * candidate under the id of a standing object of the same item at its own anchor
 * re-describes it in place, so that one is not counted against it.
 */
import { CommandType, type CatalogItem, type GridState } from '../../core/model/types';
import { bodyEvidence } from '../../core/grid/footprint';
import { getCatalogItem } from '../../state/catalog/catalog';
import { objectRect } from '../../state/objects/object-geometry';
import { getObjectIndex } from '../../state/objects/object-index';
import { definePreRule } from '../define';

export const placementMaxCountRule = definePreRule({
  id: 'V-PLACE-MAX',
  description: 'An item with a placement cap may stand at most that many times on the map.',
  appliesTo: [CommandType.PlaceObject],

  validate(cmd, state, fail) {
    const item = getCatalogItem(cmd.object.catalogId);
    if (!item || item.maxCount === undefined) return [];

    const standing = state.objects.get(cmd.object.id);
    const inPlace = standing?.catalogId === cmd.object.catalogId
      && standing.position.x === cmd.object.position.x && standing.position.y === cmd.object.position.y;
    const self = inPlace ? 1 : 0;
    const count = (getObjectIndex(state).countByCatalog.get(cmd.object.catalogId) ?? 0) - self;
    if (count >= item.maxCount) {
      // Non-spatial rule: the evidence is the whole attempted (rotated) footprint.
      return [fail('error.max_count', bodyEvidence([objectRect(cmd.object)]), { messageParams: { n: item.maxCount } })];
    }
    return [];
  },
});

/**
 * The room a batch of placements has under the caps as `state` stands: `take` claims one more of
 * `item` and answers whether its cap had room for it, so objects offered together never exceed a
 * cap between them. An item without a cap always has room.
 */
export function maxCountRoom(state: GridState): { take(item: CatalogItem): boolean } {
  const counts = getObjectIndex(state).countByCatalog;
  const room = new Map<string, number>();
  return {
    take(item) {
      if (item.maxCount === undefined) return true;
      const left = room.get(item.id) ?? Math.max(0, item.maxCount - (counts.get(item.id) ?? 0));
      if (left === 0) return false;
      room.set(item.id, left - 1);
      return true;
    },
  };
}
