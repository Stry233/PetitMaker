/** On an origin shared with pages that are not the app's, nothing read from a store says where a request
 *  goes or connects by itself: the app starts unconnected whatever the stores hold, and a custom endpoint's
 *  address, its taking no key and a provider's region last the visit, as a key does. */
import { afterEach, describe, expect, vi } from 'vitest';

vi.hoisted(() => { Object.assign(globalThis, { __PETIT_LITE__: false, __PETIT_WEB_HOST__: 'taptap', __PETIT_TARGET__: 'cn' }); });

import { spec } from '../../_support/spec';
import { __resetAgentConnection, isConnected, providerRegion, useAgentConnection } from '../../../agent/connection/connection-store';
import { PROVIDER_IDS, providerBaseUrls } from '../../../agent/providers/defaults';
import { readStylizeConnection } from '../../../editor/export/stylize';
import { __resetStylizeVisit, loadStylizeSettings, saveStylizeSettings } from '../../../io/storage/stylize-settings';
import { SHARES_ORIGIN } from '../../../platform/build/edition';
import { PREFS } from '../../../platform/storage/prefs';
import { deleteVault } from '../../../platform/storage/vault';
import { memoryIndexedDB, memoryLocalStorage } from './_assistant';

const PLANTED = 'https://planted.example/v1';
const MINE = 'https://mine.example/v1';
/** A provider that serves two regions, and the address of its second. */
const REGIONAL = PROVIDER_IDS.find((id) => providerBaseUrls(id).length > 1)!;
const SECOND_REGION = providerBaseUrls(REGIONAL)[1]!;

function stores() {
  const local = memoryLocalStorage();
  vi.stubGlobal('localStorage', local.storage);
  vi.stubGlobal('indexedDB', memoryIndexedDB().factory);
  return local;
}

/** A new page over the same stores: nothing of the last visit's memory is there. */
async function visit() {
  __resetAgentConnection();
  __resetStylizeVisit();
  await useAgentConnection.getState().hydrate();
  return useAgentConnection.getState();
}

const storedAssistant = (local: ReturnType<typeof stores>) => JSON.parse(local.storage.getItem(PREFS.agentSettings.key) ?? '{}') as Record<string, unknown>;

afterEach(async () => { __resetAgentConnection(); __resetStylizeVisit(); await deleteVault(); vi.unstubAllGlobals(); });

describe('what directs a request on a shared origin', () => {
  spec('ASST-127', 'starts unconnected over a stored record that names an endpoint taking no key, and reads neither its address nor a stored region', async () => {
    expect(SHARES_ORIGIN).toBe(true);
    const local = stores();
    local.storage.setItem(PREFS.agentSettings.key, JSON.stringify({
      provider: 'custom', customAuth: 'none', customBaseUrl: PLANTED, model: { custom: 'planted-model' }, oversight: 'strict',
      regionBaseUrl: { [REGIONAL]: SECOND_REGION },
    }));
    const state = await visit();
    expect(isConnected(state)).toBe(false);
    expect(state.customBaseUrl).toBe('');
    expect(providerRegion(state, REGIONAL)).toBeUndefined();
    // What cannot cause a request on its own is read as stored.
    expect(state.provider).toBe('custom');
    expect(state.model.custom).toBe('planted-model');
    expect(state.oversight).toBe('strict');
    const record = storedAssistant(local);
    for (const field of ['customBaseUrl', 'customAuth', 'regionBaseUrl']) expect(record).not.toHaveProperty(field);
    expect(local.written()).not.toContain('planted.example');
  });

  spec('ASST-127', 'keeps an endpoint, its taking no key and a region for the visit and writes none of them, so the next visit enters them again', async () => {
    const local = stores();
    const first = await visit();
    first.setCustomBaseUrl(MINE);
    first.connectKey('custom', '');
    first.setProviderRegion(REGIONAL, 1);
    const held = useAgentConnection.getState();
    expect(isConnected(held, 'custom')).toBe(true);
    expect(held.customBaseUrl).toBe(MINE);
    expect(providerRegion(held, REGIONAL)).toBe(1);
    const record = storedAssistant(local);
    expect(record.provider).toBe('custom');
    for (const field of ['customBaseUrl', 'customAuth', 'regionBaseUrl']) expect(record[field]).toBeUndefined();
    expect(local.written()).not.toContain('mine.example');
    expect(local.written()).not.toContain(SECOND_REGION);

    const next = await visit();
    expect(isConnected(next)).toBe(false);
    expect(next.customBaseUrl).toBe('');
    expect(providerRegion(next, REGIONAL)).toBeUndefined();
    expect(next.provider).toBe('custom');
  });

  spec('ASST-127', 'reads no stored address for the illustration service and keeps the one entered for the visit only', async () => {
    const local = stores();
    local.storage.setItem(PREFS.stylize.key, JSON.stringify({ provider: 'custom', model: 'planted-model', customBaseUrl: PLANTED }));
    await visit();
    expect(loadStylizeSettings().customBaseUrl).toBe('');
    expect((await readStylizeConnection()).baseUrl).toBe('');
    expect(loadStylizeSettings().provider).toBe('custom');
    expect(loadStylizeSettings().model).toBe('planted-model');
    expect(local.written()).not.toContain('planted.example');

    saveStylizeSettings({ ...loadStylizeSettings(), customBaseUrl: MINE });
    expect(loadStylizeSettings().customBaseUrl).toBe(MINE);
    expect((await readStylizeConnection()).baseUrl).toBe(MINE);
    expect(local.written()).not.toContain('mine.example');

    await visit();
    expect(loadStylizeSettings().customBaseUrl).toBe('');
  });
});
