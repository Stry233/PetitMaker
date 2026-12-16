/* A map with some objects taken off, for probes that judge placements as if those stood elsewhere. */
import { bumpObjectsVersion } from '../../core/model/grid-model';
import type { GridState, PlacedObject } from '../../core/model/types';
import { noteObjectsWithout } from './object-index';
import { noteStatsWithout } from '../map/map-stats';

/** `state` with `members` taken off: a view sharing the cells, whose object index and map stats
 *  derive from `state`'s instead of being built again. `state` itself is never written. */
export function viewWithout(state: GridState, members: readonly PlacedObject[]): GridState {
  const objects = new Map(state.objects);
  const off = members.filter((o) => objects.delete(o.id));
  const view: GridState = { ...state, objects, objectsDelta: undefined };
  bumpObjectsVersion(view, { removed: off });
  noteObjectsWithout(view, state, off);
  noteStatsWithout(view, state, off);
  return view;
}
