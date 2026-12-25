/**
 * Map repair: the repair every load runs (`landmark-clearance.ts`), which takes off what the current
 * rules refuse and plans where it could stand again, and the relocation planner and its landing
 * (`relocation-plan.ts`), which the hand repair also runs, a plan as a job that a caller makes without
 * holding its thread (`plan-job.ts`, `plan-aside.ts`), and the least base outside a frame that keeps
 * its content legal (`range-footing.ts`). Whether a map stands legally is the rules' reading (`rules/legality.ts`).
 */
export { clearUnderLandmarks, type LandmarkClearance } from './landmark-clearance';
export { applyRelocation, relocationLanding, type RelocationResult } from './relocation-plan';
export { planJob, planJobOf, type PlanJob } from './plan-job';
export { landAside, planAside } from './plan-aside';
export { standFrame } from './range-footing';
