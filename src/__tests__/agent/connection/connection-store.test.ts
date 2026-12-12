// @vitest-environment jsdom
/**
 * Settings persistence shares one record with the key vault. Writes merge only after hydration;
 * before then they are owed.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  connectionGaps, connectionReady, connectionStamp, isConnected, providerForSavedKey, providerRegion, runnerSettings, setLiveJobStop, useAgentConnection,
  __resetAgentConnection,
} from '../../../agent/connection/connection-store';
import { fileIncident } from '../../../agent/core/loop/calls';
import { append, createLog } from '../../../agent/core/log';
import { repairStanding } from '../../../agent/core/view/repair-policy';
import { serializeLog } from '../../../agent/session/log-codec';
import { loadAgentSettings } from '../../../agent/security/settings-record';
import { PREFS } from '../../../platform/storage/prefs';
import { PROVIDER_IDS, type ProviderId } from '../../../agent/providers/defaults';

const backing = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => backing.get(k) ?? null,
  setItem: (k: string, v: string) => void backing.set(k, String(v)),
  removeItem: (k: string) => void backing.delete(k),
  clear: () => backing.clear(),
};

const emptyModels = () =>
  Object.fromEntries(PROVIDER_IDS.map((id) => [id, ''])) as Record<ProviderId, string>;


function storedRecord(): Record<string, unknown> {
  return JSON.parse(backing.get(PREFS.agentSettings.key) ?? 'null') as Record<string, unknown>;
}

/** A record as a returning user's disk holds it: a vault-sealed key, a provider, models. */
function seedStoredRecord(): void {
  backing.set(PREFS.agentSettings.key, JSON.stringify({
    provider: 'deepseek',
    model: { deepseek: 'deepseek-chat', claude: 'claude-sonnet-4-5' },
    keysSealed: { iv: 'AAAA', ct: 'BBBB' },
    oversight: 'strict',
    askBeforeEdits: true,
    customBaseUrl: 'https://gateway.example.com/v1',
  }));
}

beforeEach(() => {
  __resetAgentConnection();
  backing.clear();
});

describe('custom endpoint authentication', () => {
  it('requires an explicit endpoint before accepting a blank custom key', () => {
    const state = useAgentConnection.getState();
    state.connectKey('custom', '');
    state.connectKey('openai', '');
    expect(isConnected(useAgentConnection.getState(), 'custom')).toBe(false);
    expect(isConnected(useAgentConnection.getState(), 'openai')).toBe(false);
    state.setCustomBaseUrl('http://localhost:1234/v1');
    state.connectKey('custom', '');
    state.setModel('local-model');
    expect(connectionGaps(useAgentConnection.getState())).toEqual([]);
    expect(runnerSettings(useAgentConnection.getState())).toMatchObject({ apiKey: '', customBaseUrl: 'http://localhost:1234/v1', model: 'local-model' });
  });

  it('arms a built-in provider without the saved custom endpoint', () => {
    const state = useAgentConnection.getState();
    state.setCustomBaseUrl('https://gateway.example/v1');
    state.setProvider('openai');
    expect(runnerSettings(useAgentConnection.getState()).customBaseUrl).toBeUndefined();
  });

  it('persists the explicit unauthenticated choice without a placeholder key', async () => {
    await useAgentConnection.getState().hydrate();
    const state = useAgentConnection.getState();
    state.setCustomBaseUrl('http://localhost:1234/v1');
    state.connectKey('custom', 'old-key');
    state.setModel('local-model');
    state.connectKey('custom', '');
    expect(storedRecord().customAuth).toBe('none');
    expect(loadAgentSettings().keys.custom).toBeUndefined();
    expect(providerForSavedKey('old-key')).toBeNull();
    expect(useAgentConnection.getState().keyed).not.toContain('custom');
    await state.hydrate();
    expect(connectionReady(useAgentConnection.getState())).toBe(true);
    state.setProvider('openai');
    expect(connectionReady(useAgentConnection.getState())).toBe(false);
    state.setProvider('custom');
    expect(connectionReady(useAgentConnection.getState())).toBe(true);
    state.connectKey('custom', 'new/token==');
    expect(storedRecord().customAuth).toBeUndefined();
    expect(runnerSettings(useAgentConnection.getState()).apiKey).toBe('new/token==');
  });

  it('restores an unauthenticated connection without resurrecting an old saved key', async () => {
    backing.set(PREFS.agentSettings.key, JSON.stringify({
      provider: 'custom', model: { custom: 'local-model' }, oversight: 'checkpoint',
      customBaseUrl: 'http://localhost:1234/v1', customAuth: 'none', keys: { custom: btoa('old-key') },
    }));
    await useAgentConnection.getState().hydrate();
    expect(connectionReady(useAgentConnection.getState())).toBe(true);
    expect(runnerSettings(useAgentConnection.getState()).apiKey).toBe('');
    expect(useAgentConnection.getState().keyed).not.toContain('custom');
    useAgentConnection.getState().setOversight('strict');
    expect(loadAgentSettings().keys.custom).toBeUndefined();
  });

  it('keeps an unauthenticated choice made during hydration and disconnects it explicitly', async () => {
    backing.set(PREFS.agentSettings.key, JSON.stringify({
      provider: 'custom', model: { custom: 'local-model' }, oversight: 'checkpoint',
      customBaseUrl: 'http://localhost:1234/v1', keys: { custom: btoa('old-key') },
    }));
    const pending = useAgentConnection.getState().hydrate();
    useAgentConnection.getState().connectKey('custom', '');
    await pending;
    expect(connectionReady(useAgentConnection.getState())).toBe(true);
    expect(runnerSettings(useAgentConnection.getState()).apiKey).toBe('');
    const stop = vi.fn();
    setLiveJobStop(stop);
    try {
      useAgentConnection.getState().forgetKey('custom');
      expect(stop).toHaveBeenCalledOnce();
      expect(connectionGaps(useAgentConnection.getState())).toEqual(['key']);
      expect(storedRecord().customAuth).toBeUndefined();
    } finally { setLiveJobStop(undefined); }
  });
});

describe('saved key identification', () => {
  const key = 'sk-0123456789abcdef0123456789abcdef';

  it('matches the complete saved key without changing the active provider', () => {
    useAgentConnection.getState().connectKey('deepseek', key);
    useAgentConnection.getState().setProvider('claude');
    expect(providerForSavedKey(` ${key} `)).toBe('deepseek');
    expect(providerForSavedKey(key.slice(0, -1))).toBeNull();
    expect(providerForSavedKey('')).toBeNull();
    expect(useAgentConnection.getState().provider).toBe('claude');
  });

  it('leaves keys saved under multiple providers undecided', () => {
    useAgentConnection.getState().connectKey('deepseek', key);
    useAgentConnection.getState().connectKey('qwen', key);
    expect(providerForSavedKey(key)).toBe('ambiguous');
  });

  it.each([0, 1] as const)('requires a saved region before reusing a regional key on region %s', region => {
    const state = useAgentConnection.getState();
    state.connectKey('moonshot', key);
    expect(providerRegion(useAgentConnection.getState(), 'moonshot')).toBeUndefined();
    expect(providerForSavedKey(key)).toBe('ambiguous');
    state.setProviderRegion('moonshot', region);
    expect(providerForSavedKey(key)).toBe('moonshot');
    expect(providerRegion(useAgentConnection.getState(), 'moonshot')).toBe(region);
  });

  it('requires a custom endpoint and stops matching revoked keys', () => {
    const state = useAgentConnection.getState();
    state.connectKey('custom', key);
    expect(providerForSavedKey(key)).toBe('ambiguous');
    state.setCustomBaseUrl('https://gateway.example/v1');
    expect(providerForSavedKey(key)).toBe('custom');
    state.forgetKey('custom');
    expect(providerForSavedKey(key)).toBeNull();
  });
});

describe('an unhydrated store never writes over a record it has not read', () => {
  /** Written from an unhydrated store, a setting would rebuild the record from defaults. */
  it('keeps the sealed key blob, the provider and the models through a setting pressed too early', () => {
    seedStoredRecord();

    useAgentConnection.getState().setOversight('yolo');

    const after = storedRecord();
    expect(after.keysSealed).toEqual({ iv: 'AAAA', ct: 'BBBB' });
    expect(after.provider).toBe('deepseek');
    expect(after.model).toEqual({ deepseek: 'deepseek-chat', claude: 'claude-sonnet-4-5' });
    expect(after.oversight).toBe('strict');
    expect(after.customBaseUrl).toBe('https://gateway.example.com/v1');
  });

  it('writes nothing at all, rather than a partial record', () => {
    useAgentConnection.getState().setOversight('strict');
    expect(backing.get(PREFS.agentSettings.key)).toBeUndefined();
  });

  /**
   * A save re-seals only the keys it carries, and an unhydrated keyring holds at most the key just
   * typed, so writing it would drop every other provider's key.
   */
  it('holds a key typed before hydration in memory rather than writing a partial keyring', async () => {
    seedStoredRecord();
    const before = backing.get(PREFS.agentSettings.key);
    useAgentConnection.getState().connectKey('openai', 'sk-proj-abc');

    expect(backing.get(PREFS.agentSettings.key)).toBe(before);
    expect(useAgentConnection.getState().keyed).toEqual(['openai']);

    // Hydration merges the held keyring over the stored one.
    await useAgentConnection.getState().hydrate();
    const after = storedRecord();
    expect(Object.keys(after.keys as Record<string, string>)).toContain('openai');
    expect(useAgentConnection.getState().keyed).toContain('openai');
    expect(after.provider).toBe('deepseek');
    expect(after.oversight).toBe('strict');
    expect(after.model).toMatchObject({ deepseek: 'deepseek-chat', claude: 'claude-sonnet-4-5' });
  });

  /** `hydrate` seeds the store synchronously, then awaits the sealed keys; a write in that gap is owed. */
  it('makes the write it declined once hydration lands', async () => {
    seedStoredRecord();
    const pending = useAgentConnection.getState().hydrate();
    expect(useAgentConnection.getState().hydrated).toBe(false);
    expect(useAgentConnection.getState().oversight).toBe('strict'); // the sync seed has run

    useAgentConnection.getState().setOversight('yolo');
    expect(storedRecord().oversight).toBe('strict');

    await pending;
    expect(storedRecord().oversight).toBe('yolo');
    expect(useAgentConnection.getState().oversight).toBe('yolo');
  });
});

/**
 * A merge cannot express an absence, so a revocation is held as its own fact; otherwise hydration
 * would merge the stored key back and the owed write would put it on disk again.
 */
describe('a key revoked before hydration stays revoked', () => {
  function seedObfuscatedKey(): void {
    // The base64 fallback of `key-storage`, which the synchronous read returns.
    backing.set(PREFS.agentSettings.key, JSON.stringify({
      provider: 'claude',
      model: emptyModels(),
      keys: { claude: btoa('sk-ant-api03-old') },
      oversight: 'checkpoint',
    }));
  }

  it('is gone from memory and from the disk once the read lands', async () => {
    seedObfuscatedKey();
    useAgentConnection.getState().forgetKey('claude');

    await useAgentConnection.getState().hydrate();

    expect(useAgentConnection.getState().keyed).toEqual([]);
    expect(isConnected(useAgentConnection.getState(), 'claude')).toBe(false);
    expect(loadAgentSettings().keys.claude).toBeUndefined();
    expect([...backing.values()].join()).not.toContain(btoa('sk-ant-api03-old'));
  });

  it('a key filed afterwards retracts the revocation rather than being dropped by it', async () => {
    seedObfuscatedKey();
    useAgentConnection.getState().forgetKey('claude');
    useAgentConnection.getState().connectKey('claude', 'sk-ant-api03-new');

    await useAgentConnection.getState().hydrate();

    expect(useAgentConnection.getState().keyed).toEqual(['claude']);
    expect(runnerSettings(useAgentConnection.getState()).apiKey).toBe('sk-ant-api03-new');
    expect(loadAgentSettings().keys.claude).toBe('sk-ant-api03-new');
  });

  it('revokes on the armed provider by default, and leaves the others alone', async () => {
    seedObfuscatedKey();
    await useAgentConnection.getState().hydrate();
    useAgentConnection.getState().connectKey('openai', 'sk-proj-other');

    useAgentConnection.getState().forgetKey(); // armed = openai, from the connect above
    expect(useAgentConnection.getState().keyed).toEqual(['claude']);
    expect(loadAgentSettings().keys.claude).toBe('sk-ant-api03-old');
  });
});

describe('a hydrated store is authoritative, and merges over the rest', () => {
  beforeEach(async () => {
    seedStoredRecord();
    await useAgentConnection.getState().hydrate();
  });

  it('reads the stored record into the store', () => {
    const state = useAgentConnection.getState();
    expect(state.provider).toBe('deepseek');
    expect(state.oversight).toBe('strict');
    expect(state.model.deepseek).toBe('deepseek-chat');
    expect(state.customBaseUrl).toBe('https://gateway.example.com/v1');
    expect(state.hydrated).toBe(true);
  });

  it('writes its own fields and keeps the ones it does not model', () => {
    backing.set(PREFS.agentSettings.key, JSON.stringify({
      ...storedRecord(),
      regionBaseUrl: { moonshot: 'https://api.moonshot.cn/v1' },
    }));
    useAgentConnection.getState().setOversight('checkpoint');

    const after = storedRecord();
    expect(after.oversight).toBe('checkpoint');
    expect(after.regionBaseUrl).toEqual({ moonshot: 'https://api.moonshot.cn/v1' });
    expect(after.model).toEqual({ ...emptyModels(), deepseek: 'deepseek-chat', claude: 'claude-sonnet-4-5' });
  });

  it('files a model against the armed provider only', () => {
    useAgentConnection.getState().setModel('deepseek-reasoner');
    const state = useAgentConnection.getState();
    expect(state.model.deepseek).toBe('deepseek-reasoner');
    expect(state.model.claude).toBe('claude-sonnet-4-5');
  });
});

describe('the key is not in the store', () => {
  it('reports only WHICH providers are keyed, and hands the secret out by call', () => {
    const store = useAgentConnection.getState();
    store.connectKey('claude', 'sk-ant-api03-secret');

    const state = useAgentConnection.getState();
    expect(state.keyed).toEqual(['claude']);
    expect(isConnected(state)).toBe(true);
    expect(JSON.stringify(state)).not.toContain('sk-ant-api03-secret');
    expect(runnerSettings(state).apiKey).toBe('sk-ant-api03-secret');
  });

  it('[ASST-86] stamps each key it files with a number that rises with every key, the same key filed again included, and survives a reload', async () => {
    await useAgentConnection.getState().hydrate();
    const stamp = (): number => connectionStamp(runnerSettings(useAgentConnection.getState())).keyStamp;
    useAgentConnection.getState().connectKey('claude', 'sk-ant-api03-first');
    const first = stamp();
    useAgentConnection.getState().connectKey('claude', 'sk-ant-api03-second');
    const second = stamp();
    useAgentConnection.getState().connectKey('claude', 'sk-ant-api03-first');
    const third = stamp();
    expect(second).toBeGreaterThan(first);
    expect(third).toBeGreaterThan(second);
    expect(JSON.stringify(connectionStamp(runnerSettings(useAgentConnection.getState()))), 'the record of a connection holds no key').not.toContain('sk-ant');

    useAgentConnection.setState({ keyStamp: {} });
    await useAgentConnection.getState().hydrate();
    expect(stamp()).toBe(third);
  });

  it('[ASST-86] records a custom endpoint by its origin and path, without the query string, fragment or user info typed with it', () => {
    const typed = 'https://owner:hunter2@gateway.example:8443/v1/chat?api-key=TOKEN-IN-QUERY#TOKEN-IN-FRAGMENT';
    const stamp = connectionStamp({ providerId: 'custom', model: 'local-model', customBaseUrl: typed });
    expect(stamp.endpoint).toBe('https://gateway.example:8443/v1/chat');

    const log = createLog(() => 1);
    append(log, { kind: 'order', text: 'build a village', mapContext: '' });
    fileIncident(log, { failedOn: stamp }, { cls: 'cors', detail: 'unreachable' });
    const exported = serializeLog(log);
    expect(exported).toContain('https://gateway.example:8443/v1/chat');
    for (const kept of ['TOKEN-IN-QUERY', 'TOKEN-IN-FRAGMENT', 'hunter2', 'owner', 'api-key']) expect(exported, kept).not.toContain(kept);
  });

  it('[ASST-86] reads an endpoint the page cannot reach as fixed once another address is armed, and as owed while only its query differs', () => {
    const on = connectionStamp({ providerId: 'custom', model: 'local-model', customBaseUrl: 'https://gateway.example/v1?api-key=first' });
    const armedWith = (customBaseUrl: string) => ({ connected: true, armed: connectionStamp({ providerId: 'custom', model: 'local-model', customBaseUrl }) });
    expect(repairStanding({ cls: 'cors', on }, armedWith('https://gateway.example/v1?api-key=first'))).toBe('owed');
    expect(repairStanding({ cls: 'cors', on }, armedWith('https://gateway.example/v1?api-key=second'))).toBe('owed');
    expect(repairStanding({ cls: 'cors', on }, armedWith('https://other.example/v1'))).toBe('fixed');
  });

  it('[ASST-86] stamps each answer the custom endpoint gives a check with a number that rises, kept across a reload and absent for a provider\'s own hosts', async () => {
    await useAgentConnection.getState().hydrate();
    useAgentConnection.getState().setCustomBaseUrl('https://gateway.example/v1');
    useAgentConnection.getState().connectKey('custom', 'local-key');
    const stamp = (): number | undefined => connectionStamp(runnerSettings(useAgentConnection.getState())).answered;
    expect(stamp(), 'nothing answered yet').toBeUndefined();
    useAgentConnection.getState().noteEndpointAnswer();
    const first = stamp();
    useAgentConnection.getState().noteEndpointAnswer();
    const second = stamp();
    expect(first).toBeTypeOf('number');
    expect(second).toBeGreaterThan(first!);

    useAgentConnection.setState({ endpointAnswered: undefined });
    await useAgentConnection.getState().hydrate();
    expect(stamp()).toBe(second);

    useAgentConnection.getState().connectKey('claude', 'sk-ant-api03-first');
    expect(stamp(), 'a provider\'s own hosts carry no such stamp').toBeUndefined();
  });

  it('forgetting a key returns the panel to disconnected', () => {
    const store = useAgentConnection.getState();
    store.connectKey('claude', 'sk-ant-api03-secret');
    useAgentConnection.getState().forgetKey();

    const state = useAgentConnection.getState();
    expect(state.keyed).toEqual([]);
    expect(isConnected(state)).toBe(false);
    expect(runnerSettings(state).apiKey).toBe('');
  });

  it('never writes a raw key into storage', () => {
    useAgentConnection.getState().connectKey('claude', 'sk-ant-api03-secret');
    expect([...backing.values()].join()).not.toContain('sk-ant-api03-secret');
  });

  it('an unusable custom endpoint is refused rather than stored', async () => {
    await useAgentConnection.getState().hydrate();
    expect(useAgentConnection.getState().setCustomBaseUrl('ftp://')).toBe('');
    expect(useAgentConnection.getState().customBaseUrl).toBe('');
    expect(loadAgentSettings().customBaseUrl).toBeUndefined();
  });
});

/* The panel reads a keyless store as no session, so a job left running would edit the map behind
 * the setup form. */
describe('revoking the armed key ends the job that was running on it', () => {
  beforeEach(() => setLiveJobStop(undefined));

  it('[ASST-05] aborts BEFORE the key is cleared, so the abort can still be shown', async () => {
    await useAgentConnection.getState().hydrate();
    useAgentConnection.getState().connectKey('claude', 'sk-ant-api03-secret');

    const seen: readonly ProviderId[][] = [];
    setLiveJobStop(() => { (seen as ProviderId[][]).push([...useAgentConnection.getState().keyed]); });

    useAgentConnection.getState().forgetKey();

    expect(seen).toHaveLength(1);
    expect(seen[0], 'the key was still held when the job was aborted').toEqual(['claude']);
    expect(useAgentConnection.getState().keyed).toEqual([]);
  });

  it('[ASST-05] leaves the job alone when the key dropped is not the one it runs on', async () => {
    await useAgentConnection.getState().hydrate();
    useAgentConnection.getState().connectKey('openai', 'sk-proj-other');
    useAgentConnection.getState().connectKey('claude', 'sk-ant-api03-secret'); // arms claude

    const stop = vi.fn();
    setLiveJobStop(stop);
    useAgentConnection.getState().forgetKey('openai');

    expect(stop).not.toHaveBeenCalled();
    expect(useAgentConnection.getState().keyed).toEqual(['claude']);
  });

  it('costs nothing where there is no key to revoke', async () => {
    await useAgentConnection.getState().hydrate();
    const stop = vi.fn();
    setLiveJobStop(stop);
    useAgentConnection.getState().forgetKey('claude');
    expect(stop).not.toHaveBeenCalled();
  });
});

/** A request needs a key, a model and, for a custom provider, an endpoint; `isConnected` checks only the key. */
describe('what a connection is still missing', () => {
  beforeEach(async () => {
    await useAgentConnection.getState().hydrate();
  });

  it('names the missing piece, in the order the connection screen asks for it', () => {
    const state = () => useAgentConnection.getState();
    expect(connectionGaps(state())).toEqual(['key', 'model']);

    state().connectKey('claude', 'sk-ant-api03-secret');
    expect(connectionGaps(state())).toEqual(['model']);
    expect(connectionReady(state())).toBe(false);

    state().setModel('claude-sonnet-4-5');
    expect(connectionGaps(state())).toEqual([]);
    expect(connectionReady(state())).toBe(true);
  });

  /** Without an address the SDK's default host would receive a key issued for another gateway. */
  it('holds a custom provider to its endpoint address', () => {
    const state = () => useAgentConnection.getState();
    state().pinProvider('custom');
    state().connectKey('custom', 'sk-9f2c0123456789abcdef0123456789ab');
    state().setModel('qwen3:32b');
    expect(connectionGaps(state())).toEqual(['endpoint']);
    expect(connectionReady(state())).toBe(false);

    state().setCustomBaseUrl('https://gateway.example/v1');
    expect(connectionReady(state())).toBe(true);
  });

  it('answers about the armed provider, or the one it is asked about', () => {
    const state = () => useAgentConnection.getState();
    state().connectKey('claude', 'sk-ant-api03-secret');
    state().setModel('claude-sonnet-4-5');
    expect(connectionReady(state())).toBe(true);
    expect(connectionGaps(state(), 'openai')).toEqual(['key', 'model']);

    state().setProvider('openai');
    expect(connectionReady(state())).toBe(false);
  });
});

