/**
 * One view built at a time. Both views of a map stay built, the one off screen at rest, except on
 * a touch phone with a large map: there the view left lets go of what it built for the map once it
 * has faded out, and builds it again when it is entered. Each canvas host reads `oneViewAtATime`
 * as its view is left and at no other moment, so where it is false nothing differs.
 */
import type { GridState } from '../../../core/model/types';
import { isTouchPhone } from '../../../platform/device/touch-phone';

/**
 * Placed objects from which a phone builds one view of the map at a time. With both views built,
 * a page's web content process held 81 and 110 KB an object after a collection on the two maps
 * measured (desktop WebKit at a phone's size), so from 2,000 objects the pair holds about 0.5 GB,
 * half of a 1,024 MB aim under the 1.5 GB near which iOS Safari ends a page. One view at a time
 * took 0.21 to 0.28 GB off that on a map of 6,060 objects, 35 to 46 KB an object, so under 2,000
 * a rebuild's wait would buy less than 0.1 GB.
 */
export const ONE_VIEW_MIN_OBJECTS = 2000;

/** Whether `map` is built by one view at a time on this device. */
export function oneViewAtATime(map: GridState | null, phone: boolean = isTouchPhone()): boolean {
  return phone && !!map && map.objects.size >= ONE_VIEW_MIN_OBJECTS;
}

/** What a canvas host is told of the switch between the views by whoever fades them. */
export interface ViewSwitch {
  /** How long a view left stays on screen as it fades out, in ms; what it built goes after that. */
  fadeMs: number;
  /** While true a view left lets go of nothing: the page keeps whatever it had built. */
  keepBuilt: boolean;
}
