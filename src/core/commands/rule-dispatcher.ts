import type { Command, GridState, PostStrokeFollower, StrokeScope, ValidationError } from '../model/types';
import type { StrokePolicy } from './stroke-policy';

/**
 * The rule surface the command executor, and any caller that borrows the registry through
 * `CommandExecutor.getRegistry()`, depends on: the two-phase validators, the introspection
 * accessor and the stroke policy of the repairs registered beside the rules, never `register()`. It is declared in `core/commands` so the executor never imports
 * `rules/registry`, whose `RuleRegistry` implements it.
 */
export interface RuleDispatcher {
  /** `cmd` as it lands on `state`: each applicable pre-command rule's resolve step in order (a
   *  bridge or ramp snapped onto its span). Returns `cmd` itself when nothing changes, a copy
   *  otherwise, and resolves a resolved command to itself. */
  resolve<C extends Command>(cmd: C, state: GridState): C;
  /** Run all pre-command rules whose `appliesTo` includes `cmd.type` against `cmd` as it lands
   *  (`resolve`), within `scope` when the judgement belongs to an open stroke or a probe. Pure:
   *  neither `cmd` nor `state` changes. */
  validatePreCommand(cmd: Command, state: GridState, scope?: StrokeScope): ValidationError[];
  /** Run all post-stroke rules against the full `state`. */
  validatePostStroke(state: GridState, opts?: { firstOnly?: boolean }): ValidationError[];
  /** `validatePostStroke(state)` kept through edits of the map's terrain, each rule reading only
   *  what an edit can reach where it knows how. */
  followPostStroke(state: GridState): PostStrokeFollower;
  /** Each registered rule's id, phase and own statement of what it requires, in running order. */
  getRules(): { id: string; phase: 'pre-command' | 'post-stroke'; description: string }[];
  /** What these rules add to a stroke beyond refusing: the repairs for one executor over `state`,
   *  a policy of its own for each call, and `{}` when they keep nothing. */
  strokePolicy(state: GridState): StrokePolicy;
}

/** A follower that runs `validate` whole on each map it is given. */
export function followWhole(validate: (state: GridState) => ValidationError[], state: GridState): PostStrokeFollower {
  let errors = validate(state);
  return { errors: () => errors, after: (next) => (errors = validate(next)) };
}
