/** The command kernel with no game policy: validate, apply, record and revert only. */
import { CommandExecutor } from '../../core/commands/command-executor';
import { EventBus } from '../../core/commands/event-bus';
import { ProvenanceRecorder } from '../../core/commands/provenance-recorder';
import type { KernelEvents } from '../../core/commands/events';
import type { StrokePolicy } from '../../core/commands/stroke-policy';
import type { RuleDispatcher } from '../../core/commands/rule-dispatcher';
import type { GridState } from '../../core/model/types';
import { RuleRegistry } from '../../rules/registry';
import { farmlandRepair } from '../../rules/placement/farmland';
import { surfaceRepair } from '../../rules/terrain/surface-repair';
import { applyTrim } from '../../core/domain/edge-cut/trim-apply';
import { MAP_RIDERS } from '../../state/map/map-riders';

/** A policy that adds nothing: the kernel's own validate, apply, record and revert. */
export const NO_STROKE_POLICY: StrokePolicy = Object.freeze({});

/** `rules` with `policy` as the stroke policy of the executor over `state`; an executor over any
 *  other map, a scratch copy's, gets the repairs `rules` itself holds. */
export function rulesWith(rules: RuleDispatcher, state: GridState, policy: StrokePolicy): RuleDispatcher {
  return {
    resolve: (cmd, s) => rules.resolve(cmd, s),
    validatePreCommand: (cmd, s, scope) => rules.validatePreCommand(cmd, s, scope),
    validatePostStroke: (s, opts) => rules.validatePostStroke(s, opts),
    followPostStroke: (s) => rules.followPostStroke(s),
    getRules: () => rules.getRules(),
    strokePolicy: (s) => (s === state ? policy : rules.strokePolicy(s)),
  };
}

/** A registry with no rule and the app's repairs, for the app's executor judged by no rule. */
export function repairsOnly(): RuleRegistry {
  const registry = new RuleRegistry();
  registry.registerRepair(surfaceRepair);
  registry.registerRepair(farmlandRepair);
  return registry;
}

/** An executor over `state` with `policy` (none by default) and `rules` (none by default). */
export function bareExecutor(
  state: GridState, opts: { rules?: RuleDispatcher; policy?: StrokePolicy; bus?: EventBus<KernelEvents> } = {},
): CommandExecutor {
  return new CommandExecutor(state, {
    bus: opts.bus ?? new EventBus<KernelEvents>(),
    rules: rulesWith(opts.rules ?? new RuleRegistry(), state, opts.policy ?? NO_STROKE_POLICY),
    provenance: new ProvenanceRecorder(state),
    trims: applyTrim,
    riders: MAP_RIDERS,
  });
}
