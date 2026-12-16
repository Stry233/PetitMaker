/**
 * Dynamic system prompt for the AI agent, built from the live rule registry and
 * item catalog — new rules and catalog items flow in automatically.
 *
 * Each rule is listed with its own description and each trait with its own (`rules/define.ts`,
 * `rules/placement/placement.ts:TRAIT_DESCRIPTIONS`), so a changed rule or a new trait reaches the prompt with
 * no edit here; the assistant adds only its advice on a trait (`tools/reading/rule-hints.ts`).
 *
 * The prompt is static per session (no timestamps/state) so the Anthropic
 * adapter's cache_control breakpoint keeps it cached across turns.
 *
 * Static prose lives in src/agent/prompts/*.md (imported via ?raw) so it can be
 * iterated without touching TS. Dynamic blocks (rules list, catalog digest) are
 * injected via {placeholder} substitution.
 */
import type { RuleDispatcher } from '../../core/commands/rule-dispatcher';
import { traitAdvice } from '../tools/reading/rule-hints';
import { TRAIT_DESCRIPTIONS } from '../../rules/placement/placement';
import { BANNERS } from '../tools/feedback';
import { getAllItems } from '../../state/catalog/catalog';
import { NEIGHBORS } from '../../config/neighbors';
import type { CatalogItem } from '../../core/model/types';
import { CATALOG_DIGEST_OVER, TRAIT_FIELDS, categoryDigest, categoryLines } from '../tools/reading/catalog-lines';
import { APP_NAME } from '../../i18n/terms/brand';
import { isLocale, type Locale } from '../../core/model/locale';
import { LOCALE_INFO } from '../../i18n/locale-info';
import { localizedName } from '../../i18n/context';
import { fillTokens } from '../../core/base/text';
import { SKILLS } from '../skills';
import type { SkillName } from '../skills/titles';
import { SKILL_SCOPE, skillText } from '../tools/defs/job';
import { TOOL_LIMITS } from '../tools/defaults';

import identity from './01-identity.md?raw';
import rulesSection from './02-rules.md?raw';
import traitsSection from './03-traits.md?raw';
import catalogSection from './04-catalog.md?raw';
import designPrinciples from './05-design-principles.md?raw';
import scriptKit from './14-script.md?raw';
import trust from './07-trust.md?raw';
import contentPolicy from './08-content-policy.md?raw';
import workflow from './09-workflow.md?raw';
import placeBuilder from './12-place-builder.md?raw';
import districtLead from './13-district-lead.md?raw';
import { CHUNK_LOAD_LIMIT, CHUNK_SIZE, ELEVATION_MAX, GAME_NAME, layerNumber } from '../../core/game/profile';
import { BUILDABLE_ZONES, fixedFeatures } from '../tools/reading/game-terms';
import { REMOVE_KINDS, REMOVE_PAVING_RULE } from '../tools/script/api';
import { SET_KINDS } from '../../tools/sets';
import { FURNISHING_THEMES } from '../../config/catalog/furnishing';


/** One line per registered trait: the name as CATALOG writes it, the trait's own description, and
 *  the assistant's advice where it has any. */
function traitLines(): string {
  return [...TRAIT_DESCRIPTIONS]
    .map(([type, description]) => {
      const form = TRAIT_FIELDS[type]?.form;
      return `- ${form ? `${type} ${form}` : type}: ${description}${traitAdvice(type)}`;
    })
    .join('\n');
}


/** Whose home each neighbour's house is, named in English and the interface language, so that a
 *  request naming a neighbour finds their house; their tastes stay in the neighbors skill. */
function neighborHomes(uiLocale: Locale): string {
  const homes = NEIGHBORS.flatMap(({ name, profile }) => {
    if (!profile) return [];
    return [`${profile.house} ${[...new Set([name.en, localizedName(name, uiLocale)])].join(' / ')}`];
  });
  return `NEIGHBOR HOMES (whose house each is; load the neighbors skill for what they love): ${homes.join('; ')}`;
}

/** The system prompt's parts that state the game and the kit, apart from the job's method: its rules, the traits, the
 *  catalogue and the script kit. A host outside the loop gives a model each to read (`exec/tool-host.ts`). */
export interface GuideSections { rules: string; traits: string; catalog: string; script: string }

export function guideSections(registry: RuleDispatcher, opts?: { uiLocale?: string }): GuideSections {
  const uiLocale = isLocale(opts?.uiLocale) ? opts.uiLocale : 'en';
  const byCat = new Map<string, CatalogItem[]>();
  for (const item of getAllItems()) {
    const list = byCat.get(item.category) ?? [];
    list.push(item);
    byCat.set(item.category, list);
  }
  const catalog = [...byCat.entries()]
    .map(([cat, items]) => (items.length > CATALOG_DIGEST_OVER
      ? `${cat.toUpperCase()} (${items.length} items; find('words') searches them, tools.get_catalog_item({category: "${cat}"}) lists them all):\n${categoryDigest(items)}`
      : `${cat.toUpperCase()}:\n${categoryLines(items)}`))
    .concat(neighborHomes(uiLocale))
    .join('\n');

  const rules = registry
    .getRules()
    // The requirement only: a refusal carries the assistant's advice at the moment it applies.
    .map(({ id, phase, description }) => `- ${id} [${phase}]: ${description}`)
    .join('\n');

  return {
    rules: fillTokens(rulesSection, { rules, ...BANNERS }),
    traits: fillTokens(traitsSection, { traits: traitLines() }),
    catalog: fillTokens(catalogSection, { catalog, chunk: String(CHUNK_SIZE), limit: String(CHUNK_LOAD_LIMIT) }),
    script: fillTokens(scriptKit, { setKinds: SET_KINDS.join(', '), setThemes: FURNISHING_THEMES.join(', '), removeKinds: REMOVE_KINDS.join(', '), removePaving: REMOVE_PAVING_RULE }),
  };
}

export function buildSystemPrompt(registry: RuleDispatcher, opts?: { uiLocale?: string }): string {
  const uiLocale = isLocale(opts?.uiLocale) ? opts.uiLocale : 'en';
  const guide = guideSections(registry, opts);

  // Sections assemble in file-number order; 10 and 11 are the summarizer and reply-draft prompts.
  const sections = [
    fillTokens(
      identity,
      {
        elevMax: String(ELEVATION_MAX), topLayer: String(layerNumber(ELEVATION_MAX)),
        app: APP_NAME, game: GAME_NAME, buildable: BUILDABLE_ZONES, uiLanguage: LOCALE_INFO[uiLocale].englishName,
      },
    ),
    guide.rules,
    guide.traits,
    guide.catalog,
    designPrinciples,
    guide.script,
    trust,
    contentPolicy,
    // An elevation comfortably past the ceiling, for the example of an impossible request.
    fillTokens(workflow, { elevBeyond: String(ELEVATION_MAX + 4), fixedFeatures: fixedFeatures(), helpersAtOnce: String(TOOL_LIMITS.helpersAtOnce) }),
  ];

  return sections.join('\n\n');
}

const headingOf = (section: string): string => section.split('\n')[0]!;

/** The skills each role's method follows, given whole after it so the role never loads them. A helper's method is the
 *  lead's own for a place, so it is given only what its brief names; a skill that sets a place out another way would have
 *  it design the place twice. */
const ROLE_SKILLS = {
  helper: [],
  district: ['plan-on-map', 'figure-landscape'],
} as const satisfies Record<string, readonly SkillName[]>;

/** The workflow's part on building a place in few runs: the one method, which a helper and a district lead follow as the lead does. */
const PLACE_METHOD = '## Work in few runs';

/** The lead's prompt without its workflow, which reaches beyond what a district lead or a helper is offered (`tools/registry.ts`), closed by `role`'s own part, the lead's method for building a place, the role's `own` skills and the brief's `briefed` ones, each given once. */
function rolePrompt(leadSystem: string, role: string, own: readonly string[], briefed: readonly string[]): string {
  const dropped = new Set([headingOf(workflow)]);
  const kept: string[] = [];
  const method: string[] = [];
  let keep = true;
  let inMethod = false;
  for (const line of leadSystem.split('\n')) {
    if (line.startsWith('# ')) keep = !dropped.has(line);
    if (line.startsWith('#')) inMethod = !keep && line === PLACE_METHOD;
    if (keep) kept.push(line);
    else if (inMethod) method.push(line);
  }
  const given = [...new Set([...own, ...briefed])].flatMap((name) => {
    const skill = SKILLS[name];
    return skill ? [`## ${name}\n${skillText(skill)}`] : [];
  });
  return [
    kept.join('\n').trimEnd(),
    [fillTokens(role.trimEnd(), { skills: own.join(', ') }), method.join('\n').trimEnd()].filter(Boolean).join('\n\n'),
    ...(given.length > 0 ? [`# SKILLS GIVEN\nThese are loaded already; do not load them again. ${SKILL_SCOPE}`, ...given] : []),
  ].join('\n\n');
}

/** The system prompt a helper runs on, made from the lead's: the same world, rules, catalogue and principles, then how one place is built and the skills it takes, its brief's `skills` among them. */
export function helperSystemPrompt(leadSystem: string, skills: readonly string[] = []): string {
  return rolePrompt(leadSystem, placeBuilder, ROLE_SKILLS.helper, skills);
}

/** The system prompt a district lead runs on, made from the lead's: the same world, rules, catalogue and principles, then how a district is led and the skills it takes, its brief's `skills` among them. */
export function districtSystemPrompt(leadSystem: string, skills: readonly string[] = []): string {
  return rolePrompt(leadSystem, districtLead, ROLE_SKILLS.district, skills);
}
