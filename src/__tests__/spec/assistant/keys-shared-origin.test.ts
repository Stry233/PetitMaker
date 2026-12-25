/** On an origin shared with pages that are not the app's, a provider key lives in memory for the visit:
 *  no store ever holds it, and what an earlier build stored of one is removed on start. */
import { afterEach, describe, expect, vi } from 'vitest';

vi.hoisted(() => { Object.assign(globalThis, { __PETIT_LITE__: false, __PETIT_WEB_HOST__: 'taptap', __PETIT_TARGET__: 'cn' }); });

import { spec } from '../../_support/spec';
import { createCredentialStore } from '../../../agent/security/credential-store';
import { loadAgentSettings } from '../../../agent/security/settings-record';
import { __resetStylizeVisit, loadStylizeKey, saveStylizeKey } from '../../../io/storage/stylize-settings';
import { SHARES_ORIGIN } from '../../../platform/build/edition';
import { PREFS } from '../../../platform/storage/prefs';
import { deleteVault, sealSecret } from '../../../platform/storage/vault';
import { memoryIndexedDB, memoryLocalStorage } from './_assistant';

const KEY = 'sk-ant-api03-livekey';
const OLD = 'sk-ant-api03-oldkey';
const PICTURE_KEY = 'picture-service-key-0001';

function stores() {
  const local = memoryLocalStorage();
  const vault = memoryIndexedDB();
  vi.stubGlobal('localStorage', local.storage);
  vi.stubGlobal('indexedDB', vault.factory);
  return { local, holdsVaultKey: () => vault.values().some((v) => v instanceof CryptoKey) };
}

/** The assistant's credential store as the page builds it on a visit. */
function visit() {
  return createCredentialStore({
    stopJob: () => {},
    fields: () => { const { keys: _keys, customAuth: _auth, ...fields } = loadAgentSettings(); return fields; },
  });
}

afterEach(async () => { __resetStylizeVisit(); await deleteVault(); vi.unstubAllGlobals(); });

describe('a provider key on a shared origin', () => {
  spec('ASST-126', 'works for the visit and leaves no trace in any store, so the next visit holds none', async () => {
    expect(SHARES_ORIGIN).toBe(true);
    const { local, holdsVaultKey } = stores();
    const first = visit();
    await first.hydrate(() => {});
    first.connect('claude', KEY);
    first.persist();
    await saveStylizeKey(PICTURE_KEY);
    expect(first.key('claude')).toBe(KEY);
    expect(await loadStylizeKey()).toBe(PICTURE_KEY);
    // Whatever a save owes the stores has landed once the settings record itself is written.
    await vi.waitFor(() => expect(local.storage.getItem(PREFS.agentSettings.key)).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 20));
    const written = local.written();
    for (const secret of [KEY, btoa(KEY), PICTURE_KEY, 'keysSealed', '"keys"']) expect(written).not.toContain(secret);
    expect(holdsVaultKey()).toBe(false);

    // The next visit is a new page: nothing of this one's memory is there.
    __resetStylizeVisit();
    const next = visit();
    await next.hydrate(() => {});
    expect(next.keyed()).toEqual([]);
    expect(await loadStylizeKey()).toBeNull();
  });

  spec('ASST-126', 'removes on start what an earlier build stored of a key: the record\'s keys, the illustration key and the vault', async () => {
    const { local, holdsVaultKey } = stores();
    const sealed = await sealSecret(JSON.stringify({ claude: OLD }));
    local.storage.setItem(PREFS.agentSettings.key, JSON.stringify({ provider: 'claude', keys: { claude: btoa(OLD) }, keysSealed: sealed }));
    local.storage.setItem(PREFS.stylize.key, JSON.stringify({ provider: 'gemini', keySealed: await sealSecret(PICTURE_KEY) }));
    expect(holdsVaultKey()).toBe(true);

    const store = visit();
    await store.hydrate(() => {});
    expect(store.keyed()).toEqual([]);
    expect(loadAgentSettings().provider).toBe('claude');
    const written = local.written();
    for (const trace of [btoa(OLD), 'keysSealed', '"keys"', '"ct"']) expect(written).not.toContain(trace);
    await vi.waitFor(() => expect(holdsVaultKey()).toBe(false));
    expect(await loadStylizeKey()).toBeNull();
  });
});
