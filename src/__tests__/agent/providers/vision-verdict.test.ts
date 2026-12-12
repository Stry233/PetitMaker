/**
 * Whether the connected model is sent pictures of the map. On a seat whose model ids are no
 * authority (a custom endpoint, an aggregator) the answer comes from what the endpoint's own entry
 * says, then from what the rest of the catalog says of the same id, and is settled by one small
 * request to the endpoint itself; a request that fails settles nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WAIT_MS } from '../../_support/limits';

const { createMock } = vi.hoisted(() => ({ createMock: vi.fn() }));

vi.mock('openai', () => {
  class MockOpenAI {
    chat = { completions: { create: createMock } };
  }
  return { default: MockOpenAI };
});

import { ensureModelCatalog, __resetModelCatalog } from '../../../agent/providers/model-catalog';
import { ensureVisionVerdict, readsImages, subscribeVisionVerdicts, visionKey } from '../../../agent/providers/vision-verdict';

/** The public catalog as these cases need it: one id a single vendor publishes with picture input,
 *  one it publishes as text only, and one two platforms list differently. */
const CATALOG = {
  deepseek: { models: {
    'pm-eyes': { tool_call: true, modalities: { input: ['text', 'image'], output: ['text'] } },
    'pm-blind': { tool_call: true, modalities: { input: ['text'], output: ['text'] } },
    'pm-split': { tool_call: true, modalities: { input: ['text', 'image'], output: ['text'] } },
  } },
  alibaba: { models: {
    'pm-split': { tool_call: true, modalities: { input: ['text'], output: ['text'] } },
  } },
};

/** Each case its own endpoint, because a verdict lasts the page. */
let seat = 0;
let endpoint = '';

beforeEach(async () => {
  endpoint = `http://gateway-${seat++}.example/v1`;
  createMock.mockReset();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => CATALOG }));
  await ensureModelCatalog(true);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); __resetModelCatalog(); });

/** One streamed answer of the endpoint. */
function says(text: string, finish: 'stop' | 'length' = 'stop') {
  const chunks = [{ choices: [{ index: 0, delta: text === '' ? {} : { content: text }, finish_reason: finish }] }];
  return { async *[Symbol.asyncIterator]() { yield* chunks; } };
}
const refuses = (status: number, message: string) => Object.assign(new Error(message), { status });

/** Whether a request carried a picture. */
function carriesPicture(call: unknown[]): boolean {
  return JSON.stringify(call[0]).includes('image_url');
}

function nextVerdict(): Promise<void> {
  return new Promise((resolve) => {
    const off = subscribeVisionVerdicts(() => { off(); resolve(); });
  });
}
const requests = (n: number) => vi.waitFor(() => expect(createMock).toHaveBeenCalledTimes(n), { timeout: WAIT_MS });
/** Lets a probe that ended without a verdict finish. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const custom = (model: string, apiKey = 'sk-test') => ({ providerId: 'custom' as const, apiKey, customBaseUrl: endpoint, model });

describe('pictures on a seat whose model ids are no authority', () => {
  it('reads pictures before any request when another provider publishes the id with picture input', () => {
    expect(readsImages('custom', endpoint, 'pm-eyes')).toBe(true);
    expect(createMock).not.toHaveBeenCalled();
  });

  it('reads the id after a vendor prefix under the provider the prefix names', () => {
    expect(readsImages('custom', endpoint, 'deepseek/pm-eyes')).toBe(true);
    expect(readsImages('modelscope', undefined, 'deepseek/pm-eyes')).toBe(true);
    expect(readsImages('custom', endpoint, 'deepseek/pm-blind')).toBe(false);
  });

  it('takes no answer from listings that disagree, and asks the endpoint', async () => {
    expect(readsImages('custom', endpoint, 'pm-split')).toBe(false);
    createMock.mockResolvedValue(says('Red'));
    const filed = nextVerdict();
    ensureVisionVerdict(custom('pm-split'));
    await filed;
    expect(readsImages('custom', endpoint, 'pm-split')).toBe(true);
  });

  it('asks the endpoint once about an id nothing describes, and a picture read turns pictures on', async () => {
    expect(readsImages('custom', endpoint, 'pm-unheard')).toBe(false);
    createMock.mockResolvedValue(says('It is red.'));
    const filed = nextVerdict();
    ensureVisionVerdict(custom('pm-unheard'));
    ensureVisionVerdict(custom('pm-unheard'));
    await filed;
    expect(readsImages('custom', endpoint, 'pm-unheard')).toBe(true);
    ensureVisionVerdict(custom('pm-unheard'));
    await settle();
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(carriesPicture(createMock.mock.calls[0]!)).toBe(true);
  });

  it('turns pictures off where the endpoint answers without reading the picture another provider promises', async () => {
    createMock.mockResolvedValue(says('I cannot see any image.'));
    const filed = nextVerdict();
    ensureVisionVerdict(custom('pm-eyes'));
    await filed;
    expect(readsImages('custom', endpoint, 'pm-eyes')).toBe(false);
  });

  it('turns pictures off where the endpoint refuses the picture and accepts the same request without it', async () => {
    createMock.mockImplementation(async (body: unknown) => {
      if (carriesPicture([body])) throw refuses(400, 'image_url is not supported by this model');
      return says('ok');
    });
    const filed = nextVerdict();
    ensureVisionVerdict(custom('pm-eyes'));
    await filed;
    expect(readsImages('custom', endpoint, 'pm-eyes')).toBe(false);
    expect(createMock.mock.calls.map(carriesPicture)).toEqual([true, false]);
  });

  it('files nothing when the endpoint refuses the request with or without the picture, and may be asked again', async () => {
    createMock.mockRejectedValue(refuses(400, 'Unsupported parameter: max_tokens'));
    ensureVisionVerdict(custom('pm-unheard'));
    await requests(2);
    await settle();
    expect(readsImages('custom', endpoint, 'pm-unheard')).toBe(false);
    expect(readsImages('custom', endpoint, 'pm-eyes')).toBe(true);

    createMock.mockReset();
    createMock.mockResolvedValue(says('red'));
    const filed = nextVerdict();
    ensureVisionVerdict(custom('pm-unheard'));
    await filed;
    expect(readsImages('custom', endpoint, 'pm-unheard')).toBe(true);
  });

  it('files nothing when the endpoint is busy or the answer is empty or cut off', async () => {
    for (const answer of [() => Promise.reject(refuses(503, 'overloaded')), async () => says(''), async () => says('The', 'length')]) {
      createMock.mockReset();
      createMock.mockImplementation(answer);
      ensureVisionVerdict(custom('pm-eyes'));
      await requests(1);
      await settle();
      expect(readsImages('custom', endpoint, 'pm-eyes')).toBe(true);
    }
  });

  it('stops waiting for an endpoint that never answers, and may ask it again', async () => {
    vi.useFakeTimers();
    createMock.mockImplementation((_body: unknown, opts: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
      opts.signal.addEventListener('abort', () => reject(new Error('Request was aborted.')));
    }));
    ensureVisionVerdict(custom('pm-unheard'));
    await requests(1);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    vi.useRealTimers();
    await settle();

    createMock.mockReset();
    createMock.mockResolvedValue(says('red'));
    const filed = nextVerdict();
    ensureVisionVerdict(custom('pm-unheard'));
    await filed;
    expect(readsImages('custom', endpoint, 'pm-unheard')).toBe(true);
  });

  it('sends nothing about a model a catalog lists as text only', async () => {
    ensureVisionVerdict(custom('pm-blind'));
    await settle();
    expect(createMock).not.toHaveBeenCalled();
    expect(readsImages('custom', endpoint, 'pm-blind')).toBe(false);
  });

  it('keys a verdict on endpoint and model alone, so it holds no key and serves every key of that endpoint', async () => {
    const key = 'sk-secret-0123456789abcdef';
    createMock.mockResolvedValue(says('red'));
    const filed = nextVerdict();
    ensureVisionVerdict(custom('pm-unheard', key));
    await filed;
    expect(visionKey('custom', endpoint, 'pm-unheard')).toBe(`custom|${endpoint}|pm-unheard`);
    expect(visionKey('custom', endpoint, 'pm-unheard')).not.toContain(key);
    ensureVisionVerdict(custom('pm-unheard', 'sk-another'));
    await settle();
    expect(createMock).toHaveBeenCalledTimes(1);
  });
});

describe('pictures on a single-vendor seat', () => {
  it('sends no probe and takes nothing from another provider\'s listing', async () => {
    ensureVisionVerdict({ providerId: 'moonshot', apiKey: 'sk-test', model: 'pm-eyes' });
    await settle();
    expect(createMock).not.toHaveBeenCalled();
    expect(readsImages('moonshot', undefined, 'pm-eyes')).toBe(false);
    expect(readsImages('deepseek', undefined, 'pm-eyes')).toBe(true);
  });
});
