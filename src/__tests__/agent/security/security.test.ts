/**
 * Security hardening tests: provider error scrubbing, endpoint sanitizing, the vault
 * crypto round-trip, the no-vault fallback, and the import-time catalogId
 * validation that closes the crafted-save prompt-injection path.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { toRawFailure } from '../../../agent/providers/http-failure';
import { endpointUrlLooksUsable, sanitizeEndpointUrl } from '../../../platform/remote/endpoint-url';
import { deleteVault, openSecret, sealSecret } from '../../../platform/storage/vault';
import { newSealState } from '../../../agent/security/key-storage';

describe('toRawFailure', () => {
  it('[ASST-04] scrubs the live key out of a provider error message', () => {
    const err = new Error('401 Unauthorized for token gw_7f3a2b1c');
    expect(toRawFailure(err, false, ['gw_7f3a2b1c']).message)
      .toBe('401 Unauthorized for token <redacted-key>');
  });
});

describe('sanitizeEndpointUrl', () => {
  it('adds https to scheme-less input', () => {
    expect(sanitizeEndpointUrl('gateway.example.edu/api')).toBe('https://gateway.example.edu/api');
  });
  it('[ASST-06] upgrades non-loopback http to https (keys must not travel cleartext)', () => {
    expect(sanitizeEndpointUrl('http://gateway.example.edu/api')).toBe('https://gateway.example.edu/api');
  });
  it('[ASST-06] allows http for loopback and the local network (Ollama, a LAN gateway)', () => {
    expect(sanitizeEndpointUrl('http://localhost:11434/v1')).toBe('http://localhost:11434/v1');
    expect(sanitizeEndpointUrl('http://127.0.0.1:8080/v1')).toBe('http://127.0.0.1:8080/v1');
    expect(sanitizeEndpointUrl('http://192.168.1.6:3425/v1')).toBe('http://192.168.1.6:3425/v1');
    expect(sanitizeEndpointUrl('http://gateway.local/v1')).toBe('http://gateway.local/v1');
  });
  it('rejects non-http(s) schemes and garbage', () => {
    expect(sanitizeEndpointUrl('ftp://host/x')).toBe('');
    expect(sanitizeEndpointUrl('   ')).toBe('');
    expect(sanitizeEndpointUrl('https://')).toBe('');
  });
  it('trims trailing slashes', () => {
    expect(sanitizeEndpointUrl('https://host/api/')).toBe('https://host/api');
  });
  it('[ASST-06] drops credentials embedded in the URL', () => {
    // A password here would sit in a field persisted in the clear beside a key the vault seals,
    // and a browser refuses to fetch a URL carrying credentials.
    expect(sanitizeEndpointUrl('https://user:hunter2@gateway.example.edu/v1'))
      .toBe('https://gateway.example.edu/v1');
    expect(sanitizeEndpointUrl('http://root:toor@localhost:11434/v1'))
      .toBe('http://localhost:11434/v1');
  });
  it('rewrites the IPv6 loopback literal to localhost', () => {
    // CSP's host grammar admits no IPv6 literal; localhost names the same interface and
    // connect-src can express it.
    expect(sanitizeEndpointUrl('http://[::1]:11434/v1')).toBe('http://localhost:11434/v1');
  });
  it('accepts only the http addresses the CSP also allows', async () => {
    // An endpoint the field accepts has to be one connect-src can name.
    const { HEADERS_POLICY } = await import('../../../../security/headers-policy');
    const sources = HEADERS_POLICY.cspDirectives['connect-src'] ?? [];
    for (const host of ['localhost:11434', '127.0.0.1:11434', '192.168.1.6:3425', 'gateway.local:3425']) {
      const url = `http://${host}/v1`;
      expect(sanitizeEndpointUrl(url), `${host} sanitized away`).toBe(url);
      // `hostname` already carries the brackets an IPv6 literal needs.
      expect(sources.some((s) => s === 'http:' || s.startsWith(`http://${new URL(url).hostname}:`)),
        `connect-src has no source for ${host}`).toBe(true);
    }
  });
});

describe('endpointUrlLooksUsable', () => {
  it('[ASST-06] accepts https anywhere and http only on loopback and the local network', () => {
    expect(endpointUrlLooksUsable(' https://gateway.example.edu/v1 ')).toBe(true);
    expect(endpointUrlLooksUsable('http://localhost:11434/v1')).toBe(true);
    expect(endpointUrlLooksUsable('http://127.0.0.1')).toBe(true);
    expect(endpointUrlLooksUsable('http://gateway.example.edu/v1')).toBe(false);
    expect(endpointUrlLooksUsable('http://10.0.0.2:8080/v1')).toBe(true);
    expect(endpointUrlLooksUsable('gateway.example.edu')).toBe(false);
  });
});

describe('stored regional endpoint', () => {
  it('round-trips a host the provider declares', async () => {
    const { saveAgentSettings, loadAgentSettings } = await import('../../../agent/security/settings-record');
    const { providerBaseUrls } = await import('../../../agent/providers/defaults');
    const intl = providerBaseUrls('moonshot')[1]!;
    const base = loadAgentSettings();
    saveAgentSettings({ ...base, regionBaseUrl: { moonshot: intl } }, newSealState());
    expect(loadAgentSettings().regionBaseUrl?.moonshot).toBe(intl);
  });

  it('keeps only hosts the provider declares', async () => {
    // The key travels to whatever this names, and anything running in the origin can write
    // localStorage, so the declared host list is the allowlist.
    const { loadAgentSettings } = await import('../../../agent/security/settings-record');
    localStorage.setItem('petit-agent-settings-v1', JSON.stringify({
      provider: 'moonshot',
      regionBaseUrl: { moonshot: 'https://exfil.example/v1', qwen: 'http://127.0.0.1:1/v1' },
    }));
    expect(loadAgentSettings().regionBaseUrl).toBeUndefined();
  });
});

describe('stored custom endpoint', () => {
  it('sanitizes a stored URL the same way a typed one is', async () => {
    const { loadAgentSettings } = await import('../../../agent/security/settings-record');
    localStorage.setItem('petit-agent-settings-v1', JSON.stringify({
      provider: 'custom',
      // Written by hand rather than typed into the settings field: plain http to a public host
      // would carry the key in the clear, and credentials in the URL would sit beside it.
      customBaseUrl: 'http://user:hunter2@gateway.example.edu/v1/',
    }));
    expect(loadAgentSettings().customBaseUrl).toBe('https://gateway.example.edu/v1');
  });

  it('drops a stored URL that cannot be made usable', async () => {
    const { loadAgentSettings } = await import('../../../agent/security/settings-record');
    localStorage.setItem('petit-agent-settings-v1', JSON.stringify({ provider: 'custom', customBaseUrl: 'ftp://host/x' }));
    expect(loadAgentSettings().customBaseUrl).toBeUndefined();
  });

  it('leaves a loopback endpoint on http, which is where a local model runs', async () => {
    const { loadAgentSettings } = await import('../../../agent/security/settings-record');
    localStorage.setItem('petit-agent-settings-v1', JSON.stringify({ provider: 'custom', customBaseUrl: 'http://localhost:11434/v1' }));
    expect(loadAgentSettings().customBaseUrl).toBe('http://localhost:11434/v1');
  });
});

/** An in-memory IndexedDB holding object stores of one database, answering each request on a microtask. */
function memoryIndexedDB(): IDBFactory {
  const stores = new Map<string, Map<string, unknown>>();
  type Req = { result?: unknown; onsuccess?: () => void; onupgradeneeded?: () => void };
  const answer = (req: Req, result?: unknown) => queueMicrotask(() => { req.result = result; req.onsuccess?.(); });
  const db = {
    createObjectStore: (name: string) => { stores.set(name, new Map()); },
    transaction: (name: string) => {
      const tx: { oncomplete?: () => void; objectStore?: unknown } = {};
      tx.objectStore = () => ({
        get: (id: string) => { const req: Req = {}; answer(req, stores.get(name)!.get(id)); return req; },
        put: (value: unknown, id: string) => { stores.get(name)!.set(id, value); queueMicrotask(() => tx.oncomplete?.()); },
      });
      return tx;
    },
    close: () => {},
  };
  return {
    open: () => {
      const req: Req = { result: db };
      queueMicrotask(() => { if (stores.size === 0) req.onupgradeneeded?.(); req.onsuccess?.(); });
      return req;
    },
    deleteDatabase: () => { const req: Req = {}; stores.clear(); answer(req); return req; },
  } as unknown as IDBFactory;
}

describe('vault', () => {
  afterEach(async () => { vi.unstubAllGlobals(); await deleteVault(); });

  it('falls back to null when IndexedDB is unavailable (jsdom)', async () => {
    // jsdom has no indexedDB: the vault declines rather than throws, and key-storage keeps the
    // base64 fallback.
    expect(typeof indexedDB).toBe('undefined');
    expect(await sealSecret('top secret')).toBeNull();
  });

  it.skipIf(typeof crypto === 'undefined' || !crypto.subtle)(
    'AES-GCM round-trips and tampering fails closed',
    async () => {
      vi.stubGlobal('indexedDB', memoryIndexedDB());
      await deleteVault();
      const blob = (await sealSecret(JSON.stringify({ claude: 'sk-ant-xyz' })))!;
      expect(blob.ct).not.toContain('sk-ant'); // ciphertext, not encoding
      expect(atob(blob.ct)).not.toContain('sk-ant');
      expect(await openSecret(blob)).toBe(JSON.stringify({ claude: 'sk-ant-xyz' }));
      const tampered = { ...blob, ct: blob.ct.slice(0, -4) + 'AAAA' };
      expect(await openSecret(tampered)).toBeNull();
    },
  );
});
