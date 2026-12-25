/*
 * A relocation plan as a job: made when it is first read, a slice at a time, or by a planner on
 * another thread. The load repair gives every report one (`reportWithPlan`), so a load never makes
 * a plan before something reads it, and whatever reads `report.plan` gets the plan `planRelocation`
 * makes. A caller that must not hold its thread asks the job first (`planJobOf`).
 */
import { cloneGridState, clonePlacedObject } from '../../core/model/grid-model';
import type { RuleDispatcher } from '../../core/commands/rule-dispatcher';
import type { GridState } from '../../core/model/types';
import type { CompatibilityReport, RelocationPlan } from '../../state/session/compatibility';
import { planRelocationSteps, type RelocationItem, type StepShare } from './relocation-plan';

export interface PlanJob {
  /** Whether the plan is made. */
  readonly made: boolean;
  /** How far the making stands, 0 to 1: the furthest the planner here or one elsewhere (`hear`) has
   *  told, 1 once the plan is made. It never falls. */
  readonly share: number;
  /** The map and the items the plan is made from, as they were when the job was made, and the
   *  rules that judge it: what a planner elsewhere is sent. */
  readonly from: { readonly state: GridState; readonly items: readonly RelocationItem[]; readonly rules: RuleDispatcher };
  /** Runs the planner until the plan is made or `pause`, asked after each step, answers true.
   *  Whether the plan is made. */
  advance(pause: () => boolean): boolean;
  /** The plan, made now where it is not yet. */
  plan(): RelocationPlan;
  /** Takes the plan a planner elsewhere made from `from`; the steps run here are dropped. A plan
   *  already made stays. */
  settle(plan: RelocationPlan): void;
  /** Takes how far a planner elsewhere making the plan from `from` stands. */
  hear(share: number): void;
}

/** A job for the plan of `items` on `state` as it stands now: later changes to `state` or to the
 *  items' objects do not reach the plan. */
export function planJob(state: GridState, rules: RuleDispatcher, items: readonly RelocationItem[]): PlanJob {
  const from = { state: cloneGridState(state), items: items.map((i) => ({ object: clonePlacedObject(i.object), shift: i.shift })), rules };
  let steps: Generator<void, RelocationPlan, void> | null = null;
  let made: RelocationPlan | null = null;
  const progress: StepShare = { share: 0 };
  const advance = (pause: () => boolean): boolean => {
    while (!made) {
      steps ??= planRelocationSteps(from.state, rules, from.items, progress);
      const step = steps.next();
      if (step.done) made = step.value;
      else if (pause()) return false;
    }
    steps = null;
    return true;
  };
  return {
    get made() { return made !== null; },
    get share() { return made ? 1 : progress.share; },
    from,
    advance,
    plan: () => { advance(() => false); return made!; },
    settle: (plan) => { if (!made) { made = plan; steps = null; } },
    hear: (share) => { if (share > progress.share) progress.share = Math.min(1, share); },
  };
}

/** The job behind each report whose plan is not a plain value yet. */
const jobs = new WeakMap<CompatibilityReport, PlanJob>();

/** `report` with `job`'s plan as its `plan`: made when first read, and a plain value from then on. */
export function reportWithPlan(report: Omit<CompatibilityReport, 'plan'>, job: PlanJob): CompatibilityReport {
  const whole = report as CompatibilityReport;
  jobs.set(whole, job);
  Object.defineProperty(whole, 'plan', {
    enumerable: true, configurable: true,
    get: () => {
      const plan = job.plan();
      Object.defineProperty(whole, 'plan', { value: plan, enumerable: true, configurable: true, writable: true });
      jobs.delete(whole);
      return plan;
    },
  });
  return whole;
}

/** The job still making `report`'s plan, or null once the plan is made (a report built by hand holds
 *  one from the start). Reading `report.plan` while a job stands finishes it on this thread. */
export function planJobOf(report: CompatibilityReport): PlanJob | null {
  const job = jobs.get(report);
  return job && !job.made ? job : null;
}
