/** A gateway on the local network is reached at its http address only where the request says it goes
 *  to the local network, which is what lets a secure page make it. */
import { expect, it, vi } from 'vitest';
import { QUIRKS } from '../../../agent/providers/defaults';
import type { AdapterRequest } from '../../../agent/core/adapter';

const { createMock, ctorMock } = vi.hoisted(() => ({ createMock: vi.fn(), ctorMock: vi.fn() }));

vi.mock('openai', () => {
  class MockOpenAI {
    chat = { completions: { create: createMock } };
    models = { list: vi.fn() };
    constructor(opts: unknown) { ctorMock(opts); }
  }
  return { default: MockOpenAI };
});

// A browser whose fetch reads the member, as one with local network access does.
vi.stubGlobal('Request', class {
  constructor(_url: string, init?: { targetAddressSpace?: string }) { void init?.targetAddressSpace; }
});

const { createOpenAIAdapter } = await import('../../../agent/providers/openai');

const request: AdapterRequest = { system: 'You are an agent.', messages: [], tools: [], model: 'gpt-x', sameModel: true };

async function clientOptions(baseUrl: string): Promise<Record<string, unknown>> {
  ctorMock.mockClear();
  createMock.mockResolvedValue({ async *[Symbol.asyncIterator]() {} });
  const adapter = createOpenAIAdapter({ apiKey: 'sk-test', baseUrl, providerId: 'custom', quirks: QUIRKS.custom ?? {} });
  for await (const _ of adapter.stream(request, new AbortController().signal)) { /* drain */ }
  return ctorMock.mock.calls[0]![0] as Record<string, unknown>;
}

it('[ASST-06] declares requests to a local-network http gateway as going to the local network', async () => {
  expect((await clientOptions('http://192.168.1.6:3425/v1')).fetchOptions).toEqual({ targetAddressSpace: 'local' });
});

it('[ASST-06] leaves requests to any other address as they were', async () => {
  expect(await clientOptions('https://gateway.example/v1')).not.toHaveProperty('fetchOptions');
});
