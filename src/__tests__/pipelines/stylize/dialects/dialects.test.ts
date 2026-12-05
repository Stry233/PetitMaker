// @vitest-environment jsdom
/**
 * The dialect wire over a scripted `fetch`: one error-shape table run through every dialect (each row
 * a shape, its class and near misses, as in `agent/providers/error-zoo.test.ts`), plus each dialect's
 * request shape.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { geminiDialect } from '../../../../pipelines/stylize/dialects/gemini';
import { modelscopeImagesDialect } from '../../../../pipelines/stylize/dialects/modelscope-images';
import { openaiCompatibleDialect } from '../../../../pipelines/stylize/dialects/openai-compatible';
import { openaiImagesDialect } from '../../../../pipelines/stylize/dialects/openai-images';
import { stepfunImagesDialect } from '../../../../pipelines/stylize/dialects/stepfun-images';
import { arkImagesDialect } from '../../../../pipelines/stylize/dialects/ark-images';
import { classify, scrub, toStylizeStatus } from '../../../../pipelines/stylize/dialects/errors';
import { MAX_IMAGE_BYTES } from '../../../../pipelines/stylize/dialects/image-response';
import { StylizeError, type DialectConfig, type StylizeDialect } from '../../../../pipelines/stylize/dialects/types';

/* fixtures */

const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAIElEQVR4nGP8z0AaYCJRPcOoBmIAE1GqkMCoBmIAyRoAQC4BH1m1rqAAAAAASUVORK5CYII=';
const SOURCE_DATA_URL = `data:image/png;base64,${TINY_PNG_B64}`;

function cfg(overrides: Partial<DialectConfig> = {}): DialectConfig {
  return { key: 'test-key', baseUrl: '', model: 'test-model', ...overrides };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/* the error-shape table, driven through every dialect */

interface Row {
  what: string;
  status: number;
  body: unknown;
  status_: 'bad_key' | 'refused' | 'network' | 'bad_response';
}

const ROWS: Row[] = [
  { what: '401 unauthenticated', status: 401, body: { error: { message: 'invalid api key' } }, status_: 'bad_key' },
  { what: '403 forbidden', status: 403, body: { error: { message: 'forbidden' } }, status_: 'bad_key' },
  // Near miss: a 400 is never a credential status, whatever its body says.
  { what: '400 that merely resembles a credential complaint', status: 400, body: { error: { message: 'invalid api key shape' } }, status_: 'bad_response' },

  { what: '400 naming the model', status: 400, body: { error: { message: "the model `gpt-nope` does not exist" } }, status_: 'refused' },
  { what: '400 naming moderation', status: 400, body: { error: { message: 'blocked by moderation policy' } }, status_: 'refused' },
  { what: '400 naming content', body: { error: { message: 'the content violates our policy' } }, status: 400, status_: 'refused' },
  // Near miss: a 400 with no refusal wording is an address/shape problem, not a decline.
  { what: '400 with unrelated wording', status: 400, body: { error: { message: "invalid value for 'temperature'" } }, status_: 'bad_response' },

  { what: '429 rate limited', status: 429, body: { error: { message: 'quota exceeded' } }, status_: 'refused' },
  // An account that may not spend: the key is accepted and the request declined.
  { what: '402 payment required', status: 402, body: { error: { message: 'Insufficient balance' } }, status_: 'refused' },
  { what: '403 overdue account', status: 403, body: { error: { code: 'AccountOverdueError', message: 'The request failed because your account has an overdue balance.' } }, status_: 'refused' },
  { what: '403 exhausted quota', status: 403, body: { error: { message: 'You exceeded your current quota, please check your plan and billing details.' } }, status_: 'refused' },
  // Near miss: a 403 about permissions or credentials is still the key.
  { what: '403 insufficient permissions', status: 403, body: { error: { message: 'Insufficient permissions for this key' } }, status_: 'bad_key' },
  { what: '403 invalid credentials', status: 403, body: { error: { message: 'Invalid credentials' } }, status_: 'bad_key' },
  // Near miss: 500 is a server fault, not a quota refusal.
  { what: '500 server error', status: 500, body: { error: { message: 'internal error' } }, status_: 'bad_response' },
];

describe('classify: the error table', () => {
  it.each(ROWS)('$what -> $status_', ({ status, body, status_ }) => {
    const err = classify(status, body);
    expect(err.status).toBe(status_);
    expect(err).toBeInstanceOf(StylizeError);
  });

  it('scrubs a planted gemini-shaped key out of the detail', () => {
    const err = classify(401, { error: { message: 'bad key: AIzaSyAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' } });
    expect(err.message).not.toContain('AIzaSy');
  });

  it('scrubs a planted openai-shaped key out of the detail', () => {
    const err = classify(401, { error: { message: 'bad key: sk-abcdef0123456789abcdef' } });
    expect(err.message).not.toContain('sk-abcdef0123456789abcdef');
  });
});

describe('scrub', () => {
  it('replaces a Google-shaped key', () => {
    expect(scrub('key AIzaSyAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA leaked')).not.toContain('AIzaSy');
  });
  it('replaces an OpenAI-shaped key', () => {
    expect(scrub('key sk-abcdef0123456789abcdef leaked')).not.toContain('sk-abcdef0123456789abcdef');
  });
  it('leaves ordinary text untouched', () => {
    expect(scrub('the model gpt-nope does not exist')).toBe('the model gpt-nope does not exist');
  });
});

/* every dialect surfaces the table's own statuses over its real generate() call */

describe('every dialect classifies its own generate() failures the same way', () => {
  const cases: Array<{ id: string; dialect: StylizeDialect }> = [
    { id: 'gemini', dialect: geminiDialect },
    { id: 'openai-images', dialect: openaiImagesDialect },
    { id: 'openai-compatible', dialect: openaiCompatibleDialect },
    { id: 'stepfun-images', dialect: stepfunImagesDialect },
    { id: 'ark-images', dialect: arkImagesDialect },
    { id: 'modelscope-images', dialect: modelscopeImagesDialect },
  ];

  for (const { id, dialect } of cases) {
    it.each(ROWS)(`${id}: $what -> $status_`, async ({ status, body }) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(status, body)));
      await expect(
        dialect.generate(cfg(), { images: [{ role: 'source', dataUrl: SOURCE_DATA_URL }], prompt: 'draw it', system: 'trust', aspectId: '1:1' }),
      ).rejects.toMatchObject({ status: ROWS.find((r) => r.status === status && r.body === body)!.status_ });
    });

    it(`${id}: a rejected fetch classifies as network`, async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
      await expect(
        dialect.generate(cfg(), { images: [{ role: 'source', dataUrl: SOURCE_DATA_URL }], prompt: 'draw it', system: 'trust', aspectId: '1:1' }),
      ).rejects.toMatchObject({ status: 'network' });
    });

    it(`${id}: a cancelled call rejects with the abort itself, not a network status`, async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('Cancelled', 'AbortError')));
      const failure = await dialect.generate(cfg(), { images: [{ role: 'source', dataUrl: SOURCE_DATA_URL }], prompt: 'draw it', system: 'trust', aspectId: '1:1' })
        .catch((err: unknown) => err);
      expect(failure).toMatchObject({ name: 'AbortError' });
      expect(toStylizeStatus(failure)).toBeNull();
    });

    it(`${id}: a 2xx with no usable image field is bad_response`, async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, {})));
      await expect(
        dialect.generate(cfg(), { images: [{ role: 'source', dataUrl: SOURCE_DATA_URL }], prompt: 'draw it', system: 'trust', aspectId: '1:1' }),
      ).rejects.toMatchObject({ status: 'bad_response' });
    });

    it(`${id}: a call follows no redirect and sends no referrer`, async () => {
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}));
      vi.stubGlobal('fetch', fetchMock);
      await dialect.generate(cfg(), { images: [{ role: 'source', dataUrl: SOURCE_DATA_URL }], prompt: 'draw it', system: 'trust', aspectId: '1:1' })
        .catch(() => {});
      expect(fetchMock.mock.calls[0]![1]).toMatchObject({ redirect: 'error', referrerPolicy: 'no-referrer' });
    });
  }

  it('refuses a reply past the size cap as bad_response, without reading it whole', async () => {
    const chunk = new Uint8Array(1024 * 1024).fill(0x20);
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 3 * MAX_IMAGE_BYTES) { controller.close(); return; }
        sent += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(endless, { status: 200 })));
    await expect(
      openaiCompatibleDialect.generate(cfg(), { images: [{ role: 'source', dataUrl: SOURCE_DATA_URL }], prompt: 'draw it', system: 'trust', aspectId: '1:1' }),
    ).rejects.toMatchObject({ status: 'bad_response' });
    expect(sent).toBeLessThan(2 * MAX_IMAGE_BYTES);
  });
});

/* gemini: request shape, wire placement, listModels, judge */

describe.each([
  ['openai-images', openaiImagesDialect],
  ['openai-compatible', openaiCompatibleDialect],
  ['ark-images', arkImagesDialect],
  ['stepfun-images', stepfunImagesDialect],
] as const)('the %s dialect\'s reply', (_name, dialect) => {
  it('accepts a url reply and re-encodes it to a data URL', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(200, { data: [{ url: 'https://cdn.example/out.png' }] }))
      .mockResolvedValueOnce(new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { status: 200, headers: { 'content-type': 'image/png' } }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await dialect.generate(
      cfg(), { images: [{ role: 'source', dataUrl: SOURCE_DATA_URL }], prompt: 'p', system: 'trust', aspectId: '1:1' },
    );
    expect(result.startsWith('data:image/png;base64,')).toBe(true);
  });
});

describe('toStylizeStatus', () => {
  it('reads a classified failure by its own status', () => {
    expect(toStylizeStatus(new StylizeError('bad_key'))).toBe('bad_key');
    expect(toStylizeStatus(new StylizeError('device'), 'network')).toBe('device');
  });

  it('gives an unclassified failure the fallback, the network by default', () => {
    expect(toStylizeStatus(new TypeError('boom'))).toBe('network');
    expect(toStylizeStatus(new TypeError('boom'), 'device')).toBe('device');
  });

  it('gives a cancelled call no status', () => {
    expect(toStylizeStatus(new DOMException('Cancelled', 'AbortError'), 'device')).toBeNull();
  });
});
