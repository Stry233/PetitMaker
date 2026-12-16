/*
 * The harness's published limits (turn budgets, retries, stream deadlines) for surfaces that
 * describe the assistant without loading it, Help among them. Core modules only: an edition that
 * ships no assistant may still read these.
 */
export { ASK_LIMITS } from './core/loop/input/ask';
export { MAX_TURNS_DEFAULT, SUBAGENT_MAX_TURNS } from './core/loop/job/governor';
export { MAX_TURN_ATTEMPTS } from './core/loop/stream/retry';
export { BETWEEN_EVENT_IDLE_MS, FIRST_EVENT_IDLE_MS } from './core/loop/stream/stream-idle';
