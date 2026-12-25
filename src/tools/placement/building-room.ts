/**
 * The room automatic builders keep round a building, which the rules do not ask of a placement:
 * open ground between two structures. `object.ts:tryPlace` asks here before it lands one, so a
 * generated or macro-built map keeps its buildings apart where a hand placement may set them wall
 * to wall.
 */
import type { CatalogItem, GridState } from '../../core/model/types';
import { rectGap, type Rect } from '../../core/grid/rect';
import { findTrait, isStructureRole } from '../../core/model/catalog/traits';
import { GENERATION_STYLE } from '../../config/generation-style';
import { itemRole } from '../../state/catalog/catalog';
import { entriesNear, getObjectIndex } from '../../state/objects/object-index';

/** Whether builders keep room round `item`: a structure that keeps open ground about itself
 *  (`exclusionRadius`). The room's width is the builders' own number, never the trait's radius. */
const keepsRoom = (item: CatalogItem): boolean => isStructureRole(itemRole(item)) && !!findTrait(item, 'exclusionRadius');

/** Whether `item` at `rect` would stand nearer a standing structure than builders set two apart. */
export function crowdsStructure(state: GridState, item: CatalogItem, rect: Rect): boolean {
  if (!keepsRoom(item)) return false;
  const room = GENERATION_STYLE.buildingRoom.apart;
  const near = entriesNear(getObjectIndex(state), { x: rect.x - room, y: rect.y - room, w: rect.w + 2 * room, h: rect.h + 2 * room });
  return near.some((e) => !!e.item && keepsRoom(e.item) && rectGap(rect, e.rect) < room);
}
