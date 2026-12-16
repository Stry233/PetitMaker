/**
 * The terrain repair: a road follows the surface it coats, and edge cuts stay valid, as a stroke
 * lands and when it commits (`core/domain/edge-cut/stroke-policy.ts`).
 */
import { terrainStrokePolicy } from '../../core/domain/edge-cut/stroke-policy';
import { roadLookup } from '../../state/objects/object-index';
import { defineRepair } from '../define';

export const surfaceRepair = defineRepair({
  id: 'R-SURFACE',
  description: 'A road follows the terrain it coats as that terrain is raised, lowered or erased, and a corner cut or fillet the changed terrain no longer allows is set back to the nearest shape it does.',
  // The policy reads terrain from the executor's map and coatings from this lookup, as one map.
  policy: (state) => terrainStrokePolicy(roadLookup(state)),
});
