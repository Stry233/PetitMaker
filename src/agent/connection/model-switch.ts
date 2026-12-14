/*
 * The models the chat field's switch offers: a custom endpoint's own list where the user picked one,
 * else what the connection listed this session, with the armed model always among them.
 */
import { catalogCapabilities } from '../providers/model-catalog';
import { customLabel } from '../providers/custom-models';
import { rememberedRoster, rosterKey } from './model-roster';
import type { AgentConnectionState } from './connection-store';

/** One model the switch offers: its id and, where it has one, the name it goes by. */
export interface SwitchableModel { id: string; label?: string }

export function switchableModels(state: AgentConnectionState): SwitchableModel[] {
  const provider = state.provider;
  const endpoint = state.customBaseUrl;
  const armed = state.model[provider] ?? '';
  const own = provider === 'custom' && endpoint !== '' ? state.customModels[endpoint] : undefined;
  const rows: SwitchableModel[] = own
    ? own.map((m) => ({ id: m.id, ...(customLabel(m) ? { label: customLabel(m)! } : {}) }))
    : (rememberedRoster(rosterKey(provider, endpoint)) ?? []).map((id) => {
      const name = catalogCapabilities(provider, id, endpoint)?.name;
      return name ? { id, label: name } : { id };
    });
  return armed !== '' && !rows.some((m) => m.id === armed) ? [{ id: armed }, ...rows] : rows;
}
