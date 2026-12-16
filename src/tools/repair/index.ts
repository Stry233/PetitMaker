/**
 * Map repair: the repair every load runs (`landmark-clearance.ts`), which takes off what the current
 * rules refuse and plans where it could stand again, and the relocation planner and its landing
 * (`relocation-plan.ts`), which the hand repair also runs, and the least base outside a frame that keeps
 * its content legal (`range-footing.ts`). Whether a map stands legally is the rules' reading (`rules/legality.ts`).
 */
export { clearUnderLandmarks, type LandmarkClearance } from './landmark-clearance';
export { applyRelocation, planRelocation, type RelocationResult } from './relocation-plan';
export { standFrame } from './range-footing';
