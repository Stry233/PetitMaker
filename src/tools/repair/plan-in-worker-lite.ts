/** The offline edition starts no workers, so a plan is made in slices on the page's thread. */
export const planInWorker: typeof import('./plan-in-worker').planInWorker = async () => null;
/** The web module's hang limit, which no worker here is held to. */
export const PLAN_QUIET_MS: typeof import('./plan-in-worker').PLAN_QUIET_MS = 30_000;
