// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { __resetAgentConnection, useAgentConnection } from '../../../agent/connection/connection-store';
import { modelCapabilities } from '../../../agent/providers/model-catalog';
import { reasoningBody, thinkingChoices } from '../../../agent/providers/reasoning';
import { readsImages } from '../../../agent/providers/vision-verdict';
import { loadAgentSettings } from '../../../agent/security/settings-record';
import { readCustomModels } from '../../../agent/providers/custom-models';

const ENDPOINT = 'https://gateway.example/v1';

beforeEach(async () => {
  __resetAgentConnection();
  localStorage.clear();
  await useAgentConnection.getState().hydrate();
  const state = useAgentConnection.getState();
  state.setProvider('custom');
  state.setCustomBaseUrl(ENDPOINT);
});

describe('models a user lists for a custom endpoint', () => {
  it('stand over the catalog: limits, pictures and reasoning levels as the row says', () => {
    useAgentConnection.getState().setCustomModels([{
      id: '[group]gemini-4-neon', name: 'Neon', context: 1_000_000, maxOutput: 128_000, image: false,
      reasoning: { on: true, levels: [{ level: 'low', value: 'low' }, { level: 'high', value: 'hard' }, { level: 'off' }] },
    }]);
    const caps = modelCapabilities('custom', '[group]gemini-4-neon', ENDPOINT)!;
    expect(caps).toMatchObject({ name: 'Neon', context: 1_000_000, maxOutput: 128_000, input: ['text'], reasoning: true });
    expect(readsImages('custom', ENDPOINT, '[group]gemini-4-neon')).toBe(false);
    const choices = thinkingChoices(caps, 'custom');
    expect(choices.map((c) => c.effort)).toEqual(['low', 'high', 'none']);
    const high = choices.find((c) => c.effort === 'high');
    expect(reasoningBody('effort', high, caps)).toEqual({ reasoning_effort: 'hard' });
  });

  it('read pictures when the row ticks them', () => {
    useAgentConnection.getState().setCustomModels([{ id: 'plain-name', image: true }]);
    expect(readsImages('custom', ENDPOINT, 'plain-name')).toBe(true);
  });

  it('are kept per endpoint and dropped by restoring the default', () => {
    useAgentConnection.getState().setCustomModels([{ id: 'a' }]);
    expect(loadAgentSettings().customModels).toEqual({ [ENDPOINT]: [{ id: 'a' }] });
    useAgentConnection.getState().setCustomModels([]);
    expect(loadAgentSettings().customModels, 'an empty pick is a list of its own').toEqual({ [ENDPOINT]: [] });
    useAgentConnection.getState().restoreCustomModels();
    expect(loadAgentSettings().customModels).toBeUndefined();
  });

  it('refuse stored rows that are not sound', () => {
    expect(readCustomModels({ [ENDPOINT]: [{ id: 'ok', context: -5, reasoning: { on: true, levels: [{ level: 'bogus' }, { level: 'max' }] } }, { name: 'no id' }] }))
      .toEqual({ [ENDPOINT]: [{ id: 'ok', reasoning: { on: true, levels: [{ level: 'max' }] } }] });
  });
});
