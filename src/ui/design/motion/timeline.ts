/*
 * A scripted timeline: beats timed against one another and played as one piece (a pose, an idle
 * dressing, a Help demo), so their lengths are the script's data rather than tiers of the duration
 * scale. Its curves still come from the set. `motion-registry.contract.test.ts` reads a `timeline(...)`
 * call as the declaration that its contents are scripted.
 */

/** Marks `script` as a scripted timeline and returns it unchanged. */
export function timeline<T>(script: T): T {
  return script;
}
