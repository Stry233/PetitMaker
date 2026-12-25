import type { PlacedObject } from '../../model/types';

/** Base pavement lookup injected by the host; silhouettes connect only within the pavement layer. */
export interface RoadLookup {
  (x: number, y: number): PlacedObject | null;
  /** Terrain reconciliation carries every independent coating layer with its supporting ground. */
  coatingsAt?: (x: number, y: number) => readonly PlacedObject[];
  /** Whether `road`'s surface holds no corner cut (the catalog's `surfaceCoating.uncut`); a lookup
   *  that wraps another hands this on, and one without it answers for surfaces that all take cuts. */
  uncut?: (road: PlacedObject) => boolean;
}
