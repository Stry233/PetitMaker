/**
 * Makes a relocation plan off the page's thread: the map crosses as `tools/generation/run/grid-wire`
 * bytes with the two session policies a rule reads, the worker judges it with the rule set the
 * asking map runs, and the plan goes back as plain data.
 */
import type { MapTemplate } from '../../core/model/types';
import { workerScope } from '../../platform/async/worker-client';
import { createRuleRegistry, type RuleSetName } from '../../rules';
import type { RelocationPlan } from '../../state/session/compatibility';
import { decodeGridState, type WireGridState } from '../generation/run/grid-wire';
import { planRelocationSteps, type RelocationItem } from './relocation-plan';

/** The map a plan is made on, its items and the rule set that judges it. */
export interface RelocationRequest {
  grid: WireGridState;
  template: MapTemplate;
  farmPlotLimit?: number;
  rules: RuleSetName;
  items: RelocationItem[];
}

/** The plan, or the error the planner threw; before either, a beat about every `BEAT_MS` of work
 *  with how far the plan stands (`share`, 0 to 1), which tells the page the planner is alive however
 *  long the plan takes and lets it show how far along it is. */
export type RelocationReply = { ok: true; plan: RelocationPlan } | { ok: false; error: string } | { beat: number; share: number };

/** How long the planner works between two beats, in ms: often enough for a ring to follow. */
const BEAT_MS = 100;

const scope = workerScope<RelocationRequest, RelocationReply>();
scope.listen(({ grid, template, farmPlotLimit, rules, items }) => {
  try {
    let beats = 0;
    const progress = { share: 0 };
    scope.post({ beat: beats++, share: 0 });
    const state = decodeGridState(grid, template);
    if (farmPlotLimit !== undefined) state.farmPlotLimit = farmPlotLimit;
    const steps = planRelocationSteps(state, createRuleRegistry(rules), items, progress);
    let last = performance.now();
    for (;;) {
      const step = steps.next();
      if (step.done) { scope.post({ ok: true, plan: step.value }); return; }
      if (performance.now() - last >= BEAT_MS) {
        last = performance.now();
        scope.post({ beat: beats++, share: progress.share });
      }
    }
  } catch (err) {
    scope.post({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
