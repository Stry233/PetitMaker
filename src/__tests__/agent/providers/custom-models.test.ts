// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { __resetAgentConnection, useAgentConnection } from '../../../agent/connection/connection-store';
import { modelCapabilities, rememberNativeModels } from '../../../agent/providers/model-catalog';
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
  it('stand over the catalog: limits and reasoning levels as the row says', () => {
    useAgentConnection.getState().setCustomModels([{
      id: '[group]gemini-4-neon', name: 'Neon', context: 1_000_000, maxOutput: 128_000, maxInput: 500_000,
      reasoning: { on: true, levels: [{ level: 'low', value: 'low' }, { level: 'high', value: 'hard' }, { level: 'off' }] },
    }]);
    const caps = modelCapabilities('custom', '[group]gemini-4-neon', ENDPOINT)!;
    expect(caps).toMatchObject({ name: 'Neon', context: 1_000_000, maxOutput: 128_000, maxInput: 500_000, reasoning: true });
    const choices = thinkingChoices(caps, 'custom');
    expect(choices.map((c) => c.effort)).toEqual(['low', 'high', 'none']);
    const high = choices.find((c) => c.effort === 'high');
    expect(reasoningBody('effort', high, caps)).toEqual({ reasoning_effort: 'hard' });
  });

  it('keeps native limits and vision capabilities even when a legacy row says otherwise', () => {
    rememberNativeModels('custom', [
      { id: 'plain-name', modalities: { input: ['text', 'image'] }, limit: { context: 80000, output: 2000 } },
      { id: 'text-only', modalities: { input: ['text'] } },
    ], ENDPOINT);
    const saved = readCustomModels({ [ENDPOINT]: [{ id: 'plain-name', note: 'My model' }, { id: 'text-only', image: true }] });
    expect(saved![ENDPOINT]![0]).toEqual({ id: 'plain-name' });
    expect(saved![ENDPOINT]![1]).toEqual({ id: 'text-only' });
    useAgentConnection.getState().setCustomModels(saved![ENDPOINT]!);
    expect(readsImages('custom', ENDPOINT, 'plain-name')).toBe(true);
    expect(readsImages('custom', ENDPOINT, 'text-only')).toBe(false);
    expect(modelCapabilities('custom', 'plain-name', ENDPOINT)).toMatchObject({ context: 80000, maxOutput: 2000 });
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
