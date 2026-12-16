/** Capability-driven thinking controls translated into the provider's request dialect. */
import { PROVIDER_IDS, providerForEndpoint, QUIRKS, type ProviderId, type ThinkingWire } from './defaults';
import { catalogPriors, modelCapabilities } from './model-catalog';
import type { ModelCapabilities, ThinkingChoice } from '../core/adapter';

/** The levels a custom endpoint offers for a model nothing describes; unchosen, none is sent. */
const ANY_MODEL_EFFORTS = ['none', 'low', 'medium', 'high'];

export function thinkingChoices(caps: ModelCapabilities | undefined, provider: ProviderId): ThinkingChoice[] {
  if (!caps || caps.reasoning === false) return [];
  if (caps.efforts?.length) return caps.efforts.map((effort) => ({ effort }));
  if (!caps.budget || !QUIRKS[provider].thinkingBudgets) return [];
  const min = caps.budget.min, max = Math.min(caps.budget.max ?? 16384, (caps.maxOutput ?? 32768) - 1);
  return [...new Set([min, Math.max(min, 4096), Math.max(min, 16384)].map((n) => Math.min(n, max)))].filter((n) => n >= min).map((budget) => ({ budget }));
}
/** Whether `caps` say anything of the model's thinking. */
const saysThinking = (caps: ModelCapabilities | undefined): caps is ModelCapabilities =>
  caps !== undefined && (caps.reasoning !== undefined || caps.efforts !== undefined || caps.budget !== undefined);

/**
 * The thinking levels the connection offers for `model`. A custom endpoint's list rarely says
 * whether a model thinks, so there the catalogue's entries for a model of that name answer, and
 * where none does, every model is offered the plain levels.
 */
export function offeredThinking(provider: ProviderId, model: string, endpoint?: string): ThinkingChoice[] {
  const caps = modelCapabilities(provider, model, endpoint);
  if (provider !== 'custom' || saysThinking(caps) || model === '') return thinkingChoices(caps, provider);
  const levels = listedEfforts(provider, model, endpoint);
  if (levels) return levels.map((effort) => ({ effort }));
  const priors = catalogPriors(provider, model, endpoint).filter(saysThinking);
  if (priors.length && priors.every((prior) => prior.reasoning === false)) return [];
  return ANY_MODEL_EFFORTS.map((effort) => ({ effort }));
}

/** The effort levels listed for `model`: by the provider's list or the catalogue, and on a custom
 *  endpoint whose list says nothing of thinking, by the catalogue's entries for a model of that name. */
export function listedEfforts(provider: ProviderId, model: string, endpoint?: string): string[] | undefined {
  const caps = modelCapabilities(provider, model, endpoint);
  if (provider !== 'custom' || saysThinking(caps)) return caps?.reasoning === false || !caps?.efforts?.length ? undefined : caps.efforts;
  return catalogPriors(provider, model, endpoint).filter(saysThinking)
    .find((prior) => prior.reasoning !== false && prior.efforts?.length)?.efforts;
}

/** The fields a chosen level goes in: a custom endpoint borrows those of the OpenAI-dialect
 *  platform whose host its address is, else of the maker its model's name names. */
export function thinkingWireFor(provider: ProviderId, model: string, endpoint?: string): ThinkingWire {
  if (provider !== 'custom') return QUIRKS[provider].thinkingWire;
  const host = endpoint === undefined ? undefined : providerForEndpoint(endpoint);
  const lender = host !== undefined && QUIRKS[host].dialect === 'openai' ? host
    : PROVIDER_IDS.find((id) => QUIRKS[id].ownModels?.test(model));
  return QUIRKS[lender ?? provider].thinkingWire;
}

/** The lightest effort the model offers, for a short side request such as a reply draft. */
export function lightestEffort(caps: ModelCapabilities | undefined): string | undefined {
  return ['none', 'minimal', 'low'].find((effort) => caps?.efforts?.includes(effort));
}
export const thinkingChoiceKey = (choice: ThinkingChoice): string => choice.effort ?? `budget:${choice.budget}`;

export function reasoningBody(wire: ThinkingWire, choice: ThinkingChoice | undefined, caps?: ModelCapabilities): Record<string, unknown> {
  if (wire === 'anthropic') return {
    ...(choice?.effort ? { output_config: { effort: choice.effort } } : {}),
    ...(choice?.budget ? { thinking: { type: 'enabled', budget_tokens: choice.budget } } : {}),
  };
  if (wire === 'openrouter') return choice ? { reasoning: { ...(choice.effort ? { effort: choice.effort } : { max_tokens: choice.budget }) } } : {};
  if (wire === 'gemini') return {
    ...(choice?.effort ? { reasoning_effort: choice.effort } : {}),
    ...(caps?.reasoning ? {
      extra_body: { google: { thinking_config: { include_thoughts: true, ...(choice?.budget ? { thinking_budget: choice.budget } : {}) } } },
    } : {}),
  };
  if (!choice) return {};
  if (wire === 'effort') return choice.effort ? { reasoning_effort: choice.effort } : {};
  const off = choice.effort === 'none';
  // A switching platform refuses or ignores a level its model does not list.
  const level = choice.effort && !off && caps?.efforts?.includes(choice.effort) ? { reasoning_effort: choice.effort } : undefined;
  if (wire === 'qwen') return choice.budget ? { enable_thinking: true, thinking_budget: choice.budget } : { enable_thinking: !off, ...level };
  const toggle = { thinking: { type: off ? 'disabled' : 'enabled' } };
  return wire === 'either' ? level ?? toggle : { ...level, ...toggle };
}
