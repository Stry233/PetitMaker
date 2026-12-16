import type {
  AnyRule,
  Command,
  GridState,
  PreCommandRule,
  PostStrokeFollower,
  PostStrokeRule,
  StrokeScope,
  ValidationError,
} from '../core/model/types';
import { followWhole, type RuleDispatcher } from '../core/commands/rule-dispatcher';
import { combinePolicies, type StrokePolicy } from '../core/commands/stroke-policy';
import type { Repair } from './define';

/**
 * Central rule dispatcher for two-phase validation, and the holder of the repairs registered
 * beside the rules.
 *
 * Pre-command rules are filtered by `appliesTo` before invocation.
 * Post-stroke rules always run against the full state.
 *
 * Rules execute in registration order. All applicable rules run even if
 * earlier ones produced errors — errors are accumulated, not short-circuited.
 *
 * Guarantees:
 * - Never mutates state or a command. Resolution (`resolve`) runs before any rule judges a
 *   command, so every rule sees the footprint the command lands with, whatever the order.
 * - Returns [] when no rules are registered or none apply.
 */
export class RuleRegistry implements RuleDispatcher {
  private preCommandRules: PreCommandRule[] = [];
  private postStrokeRules: PostStrokeRule[] = [];
  private repairs: Repair[] = [];

  /** The named set this registry was built as (`index.ts:createRuleRegistry`), so another thread can
   *  build the same one; null for a registry assembled by hand. */
  constructor(readonly ruleSet: RuleSetName | null = null) {}

  register(rule: AnyRule): void {
    if (rule.phase === 'pre-command') {
      this.preCommandRules.push(rule);
    } else {
      this.postStrokeRules.push(rule);
    }
  }

  /** Adds `repair` after those already registered: repairs run in registration order at every hook. */
  registerRepair(repair: Repair): void {
    this.repairs.push(repair);
  }

  /** Each registered repair's id and own statement of what it keeps, in running order. */
  getRepairs(): { id: string; description: string }[] {
    return this.repairs.map((r) => ({ id: r.id, description: r.description }));
  }

  strokePolicy(state: GridState): StrokePolicy {
    return combinePolicies(...this.repairs.map((repair) => repair.policy(state)));
  }

  getRules(): { id: string; phase: 'pre-command' | 'post-stroke'; description: string }[] {
    return [...this.preCommandRules, ...this.postStrokeRules].map((r) => ({ id: r.id, phase: r.phase, description: r.description }));
  }

  resolve<C extends Command>(cmd: C, state: GridState): C {
    let landed: Command = cmd;
    for (const rule of this.preCommandRules) {
      if (rule.resolve && rule.appliesTo.includes(landed.type)) landed = rule.resolve(landed, state);
    }
    // A resolve step keeps the command's type (`definePreRule` narrows it to the rule's own).
    return landed as C;
  }

  validatePreCommand(cmd: Command, state: GridState, scope?: StrokeScope): ValidationError[] {
    const landed = this.resolve(cmd, state);
    const errors: ValidationError[] = [];
    for (const rule of this.preCommandRules) {
      if (rule.appliesTo.includes(landed.type)) {
        errors.push(...rule.validate(landed, state, scope));
      }
    }
    return errors;
  }

  validatePostStroke(state: GridState, opts?: { firstOnly?: boolean }): ValidationError[] {
    const errors: ValidationError[] = [];
    for (const rule of this.postStrokeRules) {
      errors.push(...rule.validate(state, opts));
      if (opts?.firstOnly && errors.length > 0) return errors;
    }
    return errors;
  }

  followPostStroke(state: GridState): PostStrokeFollower {
    const parts = this.postStrokeRules.map((rule) => rule.follow?.(state) ?? followWhole((s) => rule.validate(s), state));
    return {
      errors: () => parts.flatMap((p) => p.errors()),
      after: (next, changed) => parts.flatMap((p) => p.after(next, changed)),
    };
  }
}

/** The rule sets a live map runs under: the ordinary editor's, and the planet session's. */
export type RuleSetName = 'default' | 'planet';
