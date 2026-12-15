// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { __resetAgentConnection, runnerSettings, useAgentConnection } from '../../../agent/connection/connection-store';
import { inputBudget, needsCompaction } from '../../../agent/core/loop/compaction';
import { loadAgentSettings } from '../../../agent/security/settings-record';
import { PREFS } from '../../../platform/storage/prefs';
import { parseTokens } from '../../../ui/agent/connection/LimitsControl';

beforeEach(() => {
  __resetAgentConnection();
  localStorage.clear();
});

describe('token limits a user sets for a model', () => {
  it('reach the runner for the model they were set on, and no other', () => {
    const state = useAgentConnection.getState();
    state.setProvider('openai');
    state.setModel('gpt-5');
    state.setLimits({ context: 512_000, input: 400_000, output: 32_000 });
    expect(runnerSettings(useAgentConnection.getState())).toMatchObject({ context: 512_000, maxInput: 400_000, maxOutput: 32_000 });
    useAgentConnection.getState().setModel('gpt-5-mini');
    const other = runnerSettings(useAgentConnection.getState());
    expect(other.context).toBeUndefined();
    expect(other.maxInput).toBeUndefined();
    expect(other.maxOutput).toBeUndefined();
  });

  it('limits input independently without counting the reply reserve twice', () => {
    expect(inputBudget(128_000, 8_000)).toBe(8_000);
    expect(needsCompaction(8_000, 128_000, 8_000)).toBe(false);
    expect(needsCompaction(8_001, 128_000, 8_000)).toBe(true);
    expect(inputBudget(128_000, 256_000)).toBe(inputBudget(128_000));
  });

  it('are stored with the settings and read back, a cleared field dropped', async () => {
    await useAgentConnection.getState().hydrate();
    const state = useAgentConnection.getState();
    state.setProvider('openai');
    state.setModel('gpt-5');
    state.setLimits({ input: 400_000 });
    expect(Object.values(loadAgentSettings().limits ?? {})).toEqual([{ input: 400_000 }]);
    useAgentConnection.getState().setLimits({});
    expect(loadAgentSettings().limits).toBeUndefined();
  });

  it('refuse stored values that are not positive whole counts', () => {
    localStorage.setItem(PREFS.agentSettings.key, JSON.stringify({ limits: { a: { input: -1, output: 1.5 }, b: { input: 1000 } } }));
    expect(loadAgentSettings().limits).toEqual({ b: { input: 1000 } });
  });

  it('read typed counts with separators and k or m suffixes', () => {
    expect(parseTokens('')).toBeNull();
    expect(parseTokens('400k')).toBe(400_000);
    expect(parseTokens('1.5M')).toBe(1_500_000);
    expect(parseTokens('128,000')).toBe(128_000);
    expect(parseTokens('abc')).toBeNaN();
    expect(parseTokens('0')).toBeNaN();
  });
});
