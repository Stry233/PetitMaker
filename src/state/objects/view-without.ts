/* A map with some objects taken off, for probes that judge placements as if those stood elsewhere. */
import { OverlayMap } from '../../core/base/overlay-map';
import { bumpObjectsVersion } from '../../core/model/grid-model';
import type { GridState, PlacedObject } from '../../core/model/types';
import { noteObjectsWithout } from './object-index';
import { noteStatsWithout } from '../map/map-stats';

/** `state` with `members` taken off: a view sharing the cells, whose object index and map stats
 *  derive from `state`'s instead of being built again. `state` itself is never written. */
export function viewWithout(state: GridState, members: readonly PlacedObject[]): GridState {
  return derive(state, new Map(state.objects), members);
}

/** `viewWithout` for a reading made while `state` stands unchanged: the view's objects read through
 *  to `state`'s instead of copying them, so it costs what `members` touch rather than the whole map.
 *  A change to `state` while the view is held shows through it. */
export function readingWithout(state: GridState, members: readonly PlacedObject[]): GridState {
  return derive(state, new OverlayMap(state.objects), members);
}

function derive(state: GridState, objects: Map<string, PlacedObject>, members: readonly PlacedObject[]): GridState {
  const off = members.filter((o) => objects.delete(o.id));
  const view: GridState = { ...state, objects, objectsDelta: undefined };
  bumpObjectsVersion(view, { removed: off });
  noteObjectsWithout(view, state, off);
  noteStatsWithout(view, state, off);
  return view;
}
