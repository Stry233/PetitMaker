// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { __resetAgentConnection, useAgentConnection } from '../../../agent/connection/connection-store';
import { switchableModels } from '../../../agent/connection/model-switch';
import { modelCapabilities } from '../../../agent/providers/model-catalog';

const ENDPOINT = 'https://gateway.example/v1';

beforeEach(async () => {
  __resetAgentConnection();
  localStorage.clear();
  await useAgentConnection.getState().hydrate();
  const state = useAgentConnection.getState();
  state.setProvider('custom');
  state.setCustomBaseUrl(ENDPOINT);
});

describe('the chat field\'s model switch', () => {
  it('offers the models the user picked, each by its note, else its API name', () => {
    const state = useAgentConnection.getState();
    state.setCustomModels([{ id: 'a-long-id', name: 'Gemini Neon', note: 'fast one' }, { id: 'b', name: 'Opus' }, { id: 'c' }]);
    state.setModel('b');
    expect(switchableModels(useAgentConnection.getState())).toEqual([
      { id: 'a-long-id', label: 'fast one' }, { id: 'b', label: 'Opus' }, { id: 'c' },
    ]);
    expect(modelCapabilities('custom', 'a-long-id', ENDPOINT)?.name).toBe('fast one');
  });

  it('keeps the armed model among them though the list no longer holds it', () => {
    const state = useAgentConnection.getState();
    state.setCustomModels([{ id: 'a' }]);
    state.setModel('gone');
    expect(switchableModels(useAgentConnection.getState()).map((m) => m.id)).toEqual(['gone', 'a']);
  });
});
