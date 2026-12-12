/**
 * The harness protocol: the tools the loop or the executor answers itself. Core owns these names and
 * branches on them; `tools/defs/job.ts` declares their schemas under them, without a `run`.
 */
export const PROTOCOL = {
  /** Files or advances the job's plan; the loop appends the plan event at plan scope. */
  plan: 'update_plan',
  /** Offers a one-tap reply; the loop acknowledges it in place. */
  reply: 'suggest_reply',
  /** Spawns a helper job; the executor runs its child log. */
  delegate: 'delegate_task',
  /** Puts multiple-choice questions to the user; the loop asks them and answers the call with what was answered. */
  ask: 'ask_user',
} as const;
