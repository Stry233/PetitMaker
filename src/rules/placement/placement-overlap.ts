/**
 * V-PLACE-OVERLAP: No two objects may overlap (pre-command).
 *
 * AABB overlap between the new object's footprint rect and every existing
 * object's rect (macro grid, touching edges allowed). `objectRect` returns the
 * fractional rect for a self-sized landmark and the integer rect for normal items, so
 * a locked landmark needs no special case here.
 * A placement under an id another standing object holds is refused the same way (`repeatsLiveId`).
 */
import { CommandType, type CatalogItem, type GridState, type PlacedObject, type StrokeScope } from '../../core/model/types';
import { bodyEvidence } from '../../core/grid/footprint';
import { rectIntersection, rectsOverlap, rectWithin, type Rect } from '../../core/grid/rect';
import { isCoating, isCoatingItem, isCrossing, isRug, isTable, ridesTables, standsOnCoating, coatingLayer } from '../../core/model/catalog/traits';
import { isLaidLandmark } from '../../core/model/planet/landmarks';
import { getCatalogItem } from '../../state/catalog/catalog';
import { objectElevation, objectRect } from '../../state/objects/object-geometry';
import { entriesCovering, getObjectIndex, type ObjectIndexEntry } from '../../state/objects/object-index';
import { tableUnder } from '../../state/objects/table-top';
import { definePreRule } from '../define';

/** Whether two solids share cells as a rug and what stands on it: one of them is a rug, the other no
 *  rug, and neither a landmark the template lays. */
const rugAndRider = (a: PlacedObject, aItem: CatalogItem | undefined, b: ObjectIndexEntry): boolean =>
  isRug(aItem) !== isRug(b.item) && !isLaidLandmark(a) && !isLaidLandmark(b.obj);

/** Shared with repaint previews, which may ignore coatings the brush will remove. */
export function placementBlockers(object: PlacedObject, state: GridState): ObjectIndexEntry[] {
  const rect = objectRect(object);
  const candidate = getCatalogItem(object.catalogId);
  const coating = !!candidate && isCoating(candidate);
  const elevation = coating ? objectElevation(state, object) : 0;
  // A rider shares cells with the table it stands on, and a table re-described where it stands with
  // what stands on it; a table laid fresh over an object takes nothing onto its top.
  const table = tableUnder(state, object, candidate)?.obj.id;
  const standing = state.objects.get(object.id);
  const inPlace = isTable(candidate) && !!standing && sameRect(objectRect(standing), rect);
  const blockers: ObjectIndexEntry[] = [];
  for (const entry of entriesCovering(getObjectIndex(state), rect)) {
    if (entry.obj.id === object.id || entry.obj.id === table) continue;
    if (inPlace && ridesTables(entry.item) && rectWithin(entry.rect, rect)) continue;
    // Solid placement strips existing coatings after its preview validates; repainting strips first.
    if (entry.coating && !coating) continue;
    if (coating && entry.coating && coatingLayer(candidate) !== coatingLayer(entry.item)) continue;
    if (coating && candidate && standsOnCoating(entry.item, candidate)) continue;
    // Pavement may run on the ground below a crossing's deck; a bridge's landings and a ramp's top
    // stand at the deck and remain occupied.
    if (coating && isCrossing(entry.item) && elevation < entry.obj.elevation) continue;
    if (!coating && rugAndRider(object, candidate, entry)) continue;
    if (rectsOverlap(rect, entry.rect)) blockers.push(entry);
  }
  return blockers;
}

const sameRect = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** Whether placing `object` would put a second object under an id the map already holds. `objects`
 *  is keyed by id, so a repeat would replace that object, leave its old sprite drawn and lose it on
 *  undo. An object the open stroke lifted is being moved, and a candidate of the same item at the
 *  standing object's own anchor re-describes it in place (a road re-seated at a new level is probed
 *  with the old road still standing). */
function repeatsLiveId(object: PlacedObject, state: GridState, scope: StrokeScope | undefined): boolean {
  const standing = state.objects.get(object.id);
  if (!standing || scope?.lifted.has(standing.id)) return false;
  return standing.catalogId !== object.catalogId
    || standing.position.x !== object.position.x || standing.position.y !== object.position.y;
}

/** Whether a coating on `state` overlaps what the placement rule now refuses, as maps saved before
 *  the rule may carry. */
export function hasCoatingConflict(state: GridState): boolean {
  return [...state.objects.values()].some((object) =>
    isCoatingItem(getCatalogItem(object.catalogId)) && placementBlockers(object, state).some((entry) => entry.coating));
}

export const placementOverlapRule = definePreRule({
  id: 'V-PLACE-OVERLAP',
  description: 'Solid footprints may not overlap, except that an item standing on a table shares cells with that table, and a rug with any solid but another rug or a landmark. Coatings on different layers coexist. An item with coatingSupport keeps the roads under it, and a road may be laid beneath it; an item with growsOnPlantable keeps a plantable coating the same way. A road may pass beneath a bridge deck and under the lower end of a ramp.',
  appliesTo: [CommandType.PlaceObject],

  validate(cmd, state, fail, scope) {
    if (repeatsLiveId(cmd.object, state, scope)) {
      const standing = state.objects.get(cmd.object.id)!;
      return [fail('error.object_overlap', bodyEvidence([objectRect(standing)]))];
    }
    const newRect = objectRect(cmd.object);
    const evidence = placementBlockers(cmd.object, state).map(e => rectIntersection(newRect, e.rect));
    if (evidence.length > 0) {
      return [fail('error.object_overlap', bodyEvidence(evidence))];
    }
    return [];
  },
});
