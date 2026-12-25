import { buildRoadRegions, type RoadRegion } from './region';
import type { RoadLookup } from '../../../core/domain/edge-cut/road-lookup';
import type { PlacedObject } from '../../../core/model/types';

/**
 * What a road surface draws while a group tween carries some of its members. A surface cannot
 * stretch between members on different arcs, so both views draw the standing members as their own
 * connected surfaces at rest and each carried member as a one-tile surface on its own arc, with the
 * material's bands and fade in both cases.
 */
export function standingRoadSurfaces(
  region: RoadRegion, carried: (id: string) => boolean, roads: RoadLookup,
): RoadRegion[] {
  const standing = region.members.filter((member) => !carried(member.id));
  return standing.length > 0 ? buildRoadRegions(standing, roads) : [];
}

/** The one-tile surface a carried member draws. */
export function carriedRoadSurface(member: PlacedObject, roads: RoadLookup): RoadRegion {
  return buildRoadRegions([member], roads)[0]!;
}
