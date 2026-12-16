import type { AnyRule } from '../core/model/types';
import { RuleRegistry, type RuleSetName } from './registry';
import type { RuleDispatcher } from '../core/commands/rule-dispatcher';
import { zoneRestrictionRule } from './ground/zone-restriction';
import { groundLockRule } from './ground/ground-lock';
import { planetGroundRule } from './ground/planet-ground';
import { layerLockRule } from './locks/layer-lock';
import { lockedObjectRule } from './locks/locked-object';
import { elevationRangeRule } from './terrain/elevation-range';
import { mountainFloatingRule, waterFloatingRule } from './terrain/floating-block';
import { traitPlacementRule } from './placement/placement';
import { doorGroundRule } from './placement/door-ground';
import { placementOverlapRule } from './placement/placement-overlap';
import { placementMaxCountRule } from './placement/placement-max-count';
import { objectBlocksTerrainRule } from './placement/object-blocks-terrain';
import { chunkLoadRule } from './placement/chunk-load';
import { baseSupportRule } from './terrain/base-support';
import { waterContainmentRule } from './terrain/water-containment';
import { waterfallAdjacentUniformityRule } from './terrain/waterfall-uniformity';
import { objectOnCoatingRule } from './placement/object-on-coating';
import { cutContactRule } from './terrain/cut-contact';
import { cropOnFarmlandRule, farmlandRepair, farmPlotRule } from './placement/farmland';
import { surfaceRepair } from './terrain/surface-repair';
import type { Repair } from './define';

/**
 * Every rule in canonical registration order.
 *
 * Pre-command order: lock → elevation → floating → block → cut contact → trait placement → door ground → ground lock → zone → overlap → max-count → chunk → farm plots
 * Post-stroke order: base-support → water-containment → waterfall-adjacent-uniformity → object-on-coating → crop on farmland
 *
 * Pre-command order sets the order of a refusal's errors, so locked-layer errors come first. Every
 * rule judges the command as it lands: the registry resolves it (a bridge or ramp snapped onto its
 * span) before any rule runs.
 */
const ALL_RULES = [
  layerLockRule,
  lockedObjectRule,
  elevationRangeRule,
  mountainFloatingRule,
  waterFloatingRule,
  objectBlocksTerrainRule,
  cutContactRule,
  traitPlacementRule,
  doorGroundRule,
  groundLockRule,
  zoneRestrictionRule,
  placementOverlapRule,
  placementMaxCountRule,
  chunkLoadRule,
  farmPlotRule,
  baseSupportRule,
  waterContainmentRule,
  waterfallAdjacentUniformityRule,
  objectOnCoatingRule,
  cropOnFarmlandRule,
] satisfies readonly AnyRule[];

/**
 * Every repair in running order: each hook of a stroke runs the terrain repair, then the farmland
 * one, so the farmland repair sees roads and cuts already settled.
 */
const ALL_REPAIRS = [surfaceRepair, farmlandRepair] satisfies readonly Repair[];

/** The id of every rule a registry may hold; a refusal's `ruleId` is one of these unless its
 *  maker names its own. */
export type RuleId = (typeof ALL_RULES)[number]['id'] | typeof planetGroundRule.id;

const DESCRIPTIONS: ReadonlyMap<string, string> = new Map(
  [...ALL_RULES, planetGroundRule].map((rule) => [rule.id, rule.description]),
);

/** What the rule `ruleId` requires, in its own words (`define.ts`), for a reader holding only a
 *  refusal's `ruleId`; undefined for an id no rule here carries. */
export function ruleDescription(ruleId: string): string | undefined {
  return DESCRIPTIONS.get(ruleId);
}

/** The registry for a named rule set, built the same on any thread. `default` holds every rule in
 *  that order; `planet`, the session's, drops V-GROUND-LOCK so layer 0 is editable and holds the
 *  ground under objects with V-PLANET-01, registered last. Both hold every repair. */
export function createRuleRegistry(set: RuleSetName): RuleRegistry {
  const registry = new RuleRegistry(set);
  for (const rule of ALL_RULES) if (set === 'default' || rule !== groundLockRule) registry.register(rule);
  if (set === 'planet') registry.register(planetGroundRule);
  for (const repair of ALL_REPAIRS) registry.registerRepair(repair);
  return registry;
}

/** A registry holding every rule in that order. */
export function createDefaultRegistry(): RuleRegistry {
  return createRuleRegistry('default');
}

/** The planet session's rules: layer 0 is editable, and the ground under objects is held. */
export function createPlanetRegistry(): RuleRegistry {
  return createRuleRegistry('planet');
}

/** The named set `rules` was built as, or null for one no other thread can rebuild. */
export function ruleSetOf(rules: RuleDispatcher): RuleSetName | null {
  return rules instanceof RuleRegistry ? rules.ruleSet : null;
}

export { RuleRegistry, type RuleSetName } from './registry';
