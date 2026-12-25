// @vitest-environment jsdom
/** Which editions ask the browser to keep the stored session: a Lite host's container may turn that request off. */
import { afterEach, describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';

/** How often the page asks a browser that grants the request without a word, in the build these defines make. */
async function requests(lite: boolean, host?: string): Promise<number> {
  vi.resetModules();
  vi.stubGlobal('__PETIT_LITE__', lite);
  vi.stubGlobal('__PETIT_LITE_HOST__', host);
  // Where the bundle names no host, Node tools read the environment's.
  vi.stubEnv('PETIT_LITE_HOST', '');
  const persist = vi.fn(async () => true);
  vi.stubGlobal('navigator', Object.create(navigator, {
    userAgent: { value: navigator.userAgent },
    storage: { value: { persisted: async () => false, persist } },
  }));
  const { keepStorage } = await import('../../../platform/storage/keep');
  keepStorage();
  keepStorage();
  await Promise.resolve();
  await Promise.resolve();
  return persist.mock.calls.length;
}

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });

describe('the request to keep the stored session, by edition', () => {
  spec('FILE-36', 'makes no request in the Xiaohongshu package, whose container turns it off', async () => {
    expect(await requests(true, 'xhs')).toBe(0);
  });

  spec('FILE-36', 'asks once in the Bilibili package and on the web', async () => {
    expect(await requests(true, 'bilibili')).toBe(1);
    expect(await requests(false)).toBe(1);
    expect(await requests(false, 'xhs')).toBe(1);
  });
});
