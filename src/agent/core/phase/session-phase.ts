/** The session's phase: its names, what each means for the loop and its job, and what a held job
 *  and an open question are. `phase-fold.ts` folds the log into them. */
import type { GateScope, HoldReason, JobStopCause, NestedCallRef } from '../types';

/**
 * Where the session stands. A job runs (`thinking`, `streaming`, `executing`, `gated`, `retrying`),
 * is held to be continued (`stopped`, `capped` at its turn allowance, `incident` on an error a
 * continuation retries) or is settled: `ended` by the user or by another map, `failed` on an error
 * no continuation can pass, and `idle` otherwise.
 */
export type SessionPhase =
  | 'idle' | 'thinking' | 'streaming' | 'executing' | 'gated' | 'retrying'
  | 'stopped' | 'capped' | 'incident' | 'failed' | 'ended';

/** What a session phase means for the loop and its job. */
export interface PhaseTraits {
  /** The job proceeds under its own power. */
  running: boolean;
  /** The loop still owns a job, including gates and retry backoff: Stop reaches it and holds it. */
  inFlight: boolean;
  /** No job is moving. */
  atRest: boolean;
  /** Provider stream silence counts toward the stall notice; local tool execution does not. */
  awaitingStream: boolean;
  /** The job waits on the user's answer or on a retry clock. */
  waiting: boolean;
}

const NONE: PhaseTraits = {
  running: false, inFlight: false, atRest: false, awaitingStream: false, waiting: false,
};

export const PHASE_TRAITS: Readonly<Record<SessionPhase, PhaseTraits>> = {
  idle: { ...NONE, atRest: true },
  thinking: { ...NONE, running: true, inFlight: true, awaitingStream: true },
  streaming: { ...NONE, running: true, inFlight: true, awaitingStream: true },
  executing: { ...NONE, running: true, inFlight: true },
  gated: { ...NONE, inFlight: true, waiting: true },
  retrying: { ...NONE, inFlight: true, waiting: true },
  stopped: { ...NONE, atRest: true },
  capped: { ...NONE, atRest: true },
  incident: { ...NONE, atRest: true },
  failed: { ...NONE, atRest: true },
  ended: { ...NONE, atRest: true },
};

/** Whether a job in `phase` owns the map: only while it is in flight. A held job runs nothing, so
 *  the map may be edited, replaced or reloaded under it; it goes on only on its own map. */
export function jobOwnsMap(phase: SessionPhase): boolean {
  return PHASE_TRAITS[phase].inFlight;
}

/** Why a job is held and, for a stop, what stopped it where the user did not. */
export interface JobHold { why: HoldReason; by?: JobStopCause }

/** A question a job waits on, as its card and its answer read it. */
export interface OpenGate {
  gateId: string; scope: GateScope; summary: string; callId?: string;
  /** The call asked about, where the step `callId` names makes it inside itself. */
  call?: NestedCallRef;
}
