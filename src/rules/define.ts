/* The declarations a rule file makes: a rule, which refuses, with its id, phase and commands and
 * errors that carry the id; and a repair, which keeps an invariant by issuing commands. */
import type {
  Command,
  CommandType,
  GridState,
  PostStrokeFollower,
  PostStrokeRule,
  PreCommandRule,
  StrokeScope,
  ValidationError,
} from '../core/model/types';
import type { StrokePolicy } from '../core/commands/stroke-policy';
import type { RuleMessageKey } from './messages';
import type { ParamsFor } from '../i18n/keys';

type WithoutKeys<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Where an error's cause lies: `evidenceOn(grid, cells)` or `bodyEvidence(rects)`. */
type Evidence = WithoutKeys<ValidationError, 'ruleId' | 'message' | 'messageParams'>;

/** What an error may add to its message and evidence: the params message `K` takes. */
type Extra<K extends RuleMessageKey> = { messageParams?: ParamsFor<K> };

/** One error of the rule this was made for: an i18n message key and its evidence. */
export type Fail = <K extends RuleMessageKey>(message: K, evidence: Evidence, extra?: Extra<K>) => ValidationError;

/** The `Fail` of rule `ruleId`, for a helper outside the rule's own `validate`. */
export function failFor(ruleId: string): Fail {
  return (message, evidence, extra) => ({ ruleId, message, ...extra, ...evidence }) as ValidationError;
}

interface PreRuleSpec<T extends CommandType, Id extends string> {
  id: Id;
  /** What the rule requires, stated for any reader in plain English, with its numbers read from
   *  the profile. Every reader of the rule derives from it, so it changes with `validate`. */
  description: string;
  appliesTo: readonly T[];
  /** The command as it lands, for a rule whose subject decides its own footprint: `cmd` itself
   *  when nothing changes, else a copy; never writes to `cmd`, and resolves a resolved command to
   *  itself. */
  resolve?(cmd: Extract<Command, { type: T }>, state: GridState): Extract<Command, { type: T }>;
  /** Runs only for a command of one of the `appliesTo` types, so it reads the narrowed command;
   *  `scope` holds what the open stroke or probe took off the map. */
  validate(cmd: Extract<Command, { type: T }>, state: GridState, fail: Fail, scope: StrokeScope | undefined): ValidationError[];
}

/** A pre-command rule whose `resolve` and `validate` see only the commands it applies to. */
export function definePreRule<T extends CommandType, Id extends string>(spec: PreRuleSpec<T, Id>): PreCommandRule & { readonly id: Id } {
  const applies: readonly CommandType[] = spec.appliesTo;
  const fail = failFor(spec.id);
  const narrowed = (cmd: Command): cmd is Extract<Command, { type: T }> => applies.includes(cmd.type);
  const { resolve } = spec;
  return {
    id: spec.id,
    description: spec.description,
    phase: 'pre-command',
    appliesTo: [...spec.appliesTo],
    ...(resolve ? { resolve: (cmd: Command, state: GridState): Command => (narrowed(cmd) ? resolve(cmd, state) : cmd) } : {}),
    validate: (cmd, state, scope) => (narrowed(cmd) ? spec.validate(cmd, state, fail, scope) : []),
  };
}

interface PostRuleSpec<Id extends string> {
  id: Id;
  /** What the rule requires, as `PreRuleSpec.description`. */
  description: string;
  validate(state: GridState, opts: { firstOnly?: boolean } | undefined, fail: Fail): ValidationError[];
  /** `validate`'s errors kept through terrain edits (`PostStrokeRule.follow`). */
  follow?(state: GridState, fail: Fail): PostStrokeFollower;
}

/** A post-stroke rule. */
export function definePostRule<Id extends string>(spec: PostRuleSpec<Id>): PostStrokeRule & { readonly id: Id } {
  const fail = failFor(spec.id);
  return {
    id: spec.id,
    description: spec.description,
    phase: 'post-stroke',
    validate: (state, opts) => spec.validate(state, opts, fail),
    ...(spec.follow ? { follow: (state: GridState) => spec.follow!(state, fail) } : {}),
  };
}

/** A repair: what keeps an invariant of the map by issuing commands inside the stroke, where a rule
 *  would refuse. Registered in running order beside the rules (`index.ts`). */
export interface Repair<Id extends string = string> {
  readonly id: Id;
  /** What the repair keeps, stated as a rule's `description` is. */
  readonly description: string;
  /** The policy for one executor over `state`, a new one each call: a policy may hold a stroke's
   *  own state (`core/commands/stroke-policy.ts`). */
  policy(state: GridState): StrokePolicy;
}

/** A repair, declared as a rule is. */
export function defineRepair<Id extends string>(spec: Repair<Id>): Repair<Id> {
  return spec;
}
