import type Anthropic from '@anthropic-ai/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderMessage } from '../../../agent/core/loop/project-messages';
import type { StreamEvent } from '../../../agent/core/types';
import type { AdapterRequest } from '../../../agent/core/adapter';

const { streamMock, ctorMock, listMock } = vi.hoisted(() => ({
  streamMock: vi.fn(),
  ctorMock: vi.fn(),
  listMock: vi.fn(),
}));

vi.mock('@anthropic-ai/sdk', () => {
  class MockAnthropic {
    messages = { stream: streamMock };
    models = { list: listMock };
    constructor(opts: unknown) {
      ctorMock(opts);
    }
  }
  return { default: MockAnthropic };
});

import { createAnthropicAdapter } from '../../../agent/providers/anthropic';

/** A `client.messages.stream(...)` stand-in: async-iterable over scripted raw SDK events, plus
 *  `finalMessage()`. Mirrors the real MessageStream's dual surface (iterate live, await the end). */
function fakeSdkStream(events: unknown[], finalMessage: () => unknown): {
  [Symbol.asyncIterator]: () => AsyncGenerator<unknown>;
  finalMessage: () => Promise<unknown>;
} {
  return {
    async *[Symbol.asyncIterator]() {
      for (const e of events) yield e;
    },
    finalMessage: async () => finalMessage(),
  };
}

function baseRequest(overrides: Partial<AdapterRequest> = {}): AdapterRequest {
  return {
    system: 'You are an agent.',
    messages: [],
    tools: [{ name: 'place_object', description: 'Places an object', parameters: { type: 'object', properties: {} } }],
    model: 'claude-x',
    sameModel: true,
    ...overrides,
  };
}

async function collect(gen: AsyncGenerator<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

describe('providers/anthropic: streaming', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('streams text deltas live and reconciles tool_use blocks at finalMessage, raw = the full content array', async () => {
    streamMock.mockReturnValue(fakeSdkStream(
      [
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'call_1', name: 'place_object', input: {} } },
        { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"x":1}' } },
        { type: 'content_block_stop', index: 1 },
      ],
      () => ({
        content: [
          { type: 'text', text: 'Hello' },
          { type: 'tool_use', id: 'call_1', name: 'place_object', input: { x: 1 } },
        ],
        stop_reason: 'tool_use',
        usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: null, cache_creation_input_tokens: null },
      }),
    ));

    const adapter = createAnthropicAdapter({ apiKey: 'sk-ant-test' });
    const events = await collect(adapter.stream(baseRequest(), new AbortController().signal));

    expect(events).toEqual([
      { t: 'text', delta: 'Hello' },
      { t: 'tool-start', callId: 'call_1', name: 'place_object' },
      { t: 'tool-args', callId: 'call_1', delta: '{"x":1}' },
      {
        t: 'done',
        stop: 'tool-calls',
        usage: { input: 10, context: 10, output: 5, cacheRead: undefined, cacheWrite: undefined },
        raw: [
          { type: 'text', text: 'Hello' },
          { type: 'tool_use', id: 'call_1', name: 'place_object', input: { x: 1 } },
        ],
        final: [{ callId: 'call_1', name: 'place_object', args: { x: 1 }, rawArgs: '{"x":1}' }],
      },
    ]);
  });

  it('forwards each input_json_delta chunk of a tool call live, in order, keyed by the callId its content_block_start opened', async () => {
    streamMock.mockReturnValue(fakeSdkStream(
      [
        { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'call_9', name: 'place_object', input: {} } },
        { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"id":"tr' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: 'ee-1"}' } },
        { type: 'content_block_stop', index: 0 },
      ],
      () => ({
        content: [{ type: 'tool_use', id: 'call_9', name: 'place_object', input: { id: 'tree-1' } }],
        stop_reason: 'tool_use',
        usage: { input_tokens: 4, output_tokens: 2, cache_read_input_tokens: null, cache_creation_input_tokens: null },
      }),
    ));

    const adapter = createAnthropicAdapter({ apiKey: 'sk-ant-test' });
    const events = await collect(adapter.stream(baseRequest(), new AbortController().signal));

    expect(events).toEqual([
      { t: 'tool-start', callId: 'call_9', name: 'place_object' },
      { t: 'tool-args', callId: 'call_9', delta: '{"id":"tr' },
      { t: 'tool-args', callId: 'call_9', delta: 'ee-1"}' },
      {
        t: 'done',
        stop: 'tool-calls',
        usage: { input: 4, context: 4, output: 2, cacheRead: undefined, cacheWrite: undefined },
        raw: [{ type: 'tool_use', id: 'call_9', name: 'place_object', input: { id: 'tree-1' } }],
        final: [{ callId: 'call_9', name: 'place_object', args: { id: 'tree-1' }, rawArgs: '{"id":"tree-1"}' }],
      },
    ]);
  });

  it('[ASST-87] maps the refusal stop reason to done.stop "refused"', async () => {
    streamMock.mockReturnValue(fakeSdkStream([], () => ({
      content: [],
      stop_reason: 'refusal',
      usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: null, cache_creation_input_tokens: null },
    })));

    const adapter = createAnthropicAdapter({ apiKey: 'sk-ant-test' });
    const events = await collect(adapter.stream(baseRequest(), new AbortController().signal));

    expect(events.at(-1)).toMatchObject({ t: 'done', stop: 'refused' });
  });

  it('builds the request with a cache_control system breakpoint, adaptive thinking, and maxRetries 0 on the client', async () => {
    streamMock.mockReturnValue(fakeSdkStream([], () => ({
      content: [],
      stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: null, cache_creation_input_tokens: null },
    })));

    const adapter = createAnthropicAdapter({ apiKey: 'sk-ant-test' });
    await collect(adapter.stream(baseRequest({ system: 'SYSTEM PROMPT', capabilities: { reasoning: true, efforts: ['low', 'high'] } }), new AbortController().signal));

    expect(ctorMock).toHaveBeenCalledWith({ apiKey: 'sk-ant-test', maxRetries: 0, dangerouslyAllowBrowser: true });

    const [params, streamOpts] = streamMock.mock.calls[0] as [Record<string, unknown>, { signal: AbortSignal }];
    expect(params.system).toEqual([{ type: 'text', text: 'SYSTEM PROMPT', cache_control: { type: 'ephemeral' } }]);
    expect(params.thinking).toEqual({ type: 'adaptive' });
    expect(streamOpts.signal).toBeInstanceOf(AbortSignal);
  });

  it('sends the conversation with breakpoints at its end and where the last request ended, so the prefix is cached and only the new tail is fresh', async () => {
    streamMock.mockReturnValue(fakeSdkStream([], () => ({
      content: [],
      stop_reason: 'end_turn',
      usage: { input_tokens: 3, output_tokens: 1, cache_read_input_tokens: 900, cache_creation_input_tokens: 40 },
    })));

    const adapter = createAnthropicAdapter({ apiKey: 'sk-ant-test' });
    const messages: ProviderMessage[] = [
      { role: 'user', text: 'build a tower' },
      { role: 'assistant', text: 'on it', toolCalls: [{ callId: 'call_1', name: 'x', args: {} }] },
      { role: 'tool', results: [{ callId: 'call_1', name: 'x', content: 'done', isError: false }] },
    ];
    const events = await collect(adapter.stream(baseRequest({ messages }), new AbortController().signal));

    const [params] = streamMock.mock.calls[0] as [{ messages: Anthropic.MessageParam[] }];
    expect(params.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'build a tower', cache_control: { type: 'ephemeral' } }] },
      { role: 'assistant', content: [{ type: 'text', text: 'on it' }, { type: 'tool_use', id: 'call_1', name: 'x', input: {} }] },
      {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'call_1', is_error: false, content: 'done', cache_control: { type: 'ephemeral' } }],
      },
    ]);

    const done = events[events.length - 1];
    if (done?.t !== 'done') throw new Error('expected a done event');
    expect(done.usage).toEqual({ input: 3, context: 943, output: 1, cacheRead: 900, cacheWrite: 40 });
  });

  it('keeps breakpoints where the two requests before this one ended, three in all beside the system prompt', async () => {
    streamMock.mockReturnValue(fakeSdkStream([], () => ({ content: [], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })));
    const turn = (n: number): ProviderMessage[] => [
      { role: 'assistant', text: '', toolCalls: [{ callId: `call_${n}`, name: 'x', args: {} }] },
      { role: 'tool', results: [{ callId: `call_${n}`, name: 'x', content: `done ${n}`, isError: false }] },
    ];
    const messages: ProviderMessage[] = [{ role: 'user', text: 'build' }, ...turn(1), ...turn(2), ...turn(3), ...turn(4)];
    await collect(createAnthropicAdapter({ apiKey: 'sk-ant-test' }).stream(baseRequest({ messages }), new AbortController().signal));
    const [params] = streamMock.mock.calls[0] as [{ messages: Anthropic.MessageParam[] }];
    const marked = params.messages.flatMap((m, i) => (Array.isArray(m.content) && m.content.some((b) => 'cache_control' in b && b.cache_control) ? [i] : []));
    // The tool results answering calls 2, 3 and 4: this request's end and the two before it.
    expect(marked).toEqual([4, 6, 8]);
  });

  it('ends with a stop:"aborted" done event and never throws, carrying whatever text already streamed', async () => {
    const controller = new AbortController();
    const abortErr = Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' });

    streamMock.mockReturnValue({
      async *[Symbol.asyncIterator]() {
        yield { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } };
        yield { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Partial' } };
        controller.abort();
        throw abortErr;
      },
      finalMessage: async () => {
        throw abortErr;
      },
    });

    const adapter = createAnthropicAdapter({ apiKey: 'sk-ant-test' });
    const events = await collect(adapter.stream(baseRequest(), controller.signal));

    expect(events).toEqual([
      { t: 'text', delta: 'Partial' },
      { t: 'done', stop: 'aborted' },
    ]);
  });

  it('turns a thrown SDK error with status 429 and a retry-after header into one error event, never throwing', async () => {
    const err = Object.assign(new Error('rate limited: key sk-ant-abcdefghijklmnop1234 over quota'), {
      status: 429,
      headers: { 'retry-after': '7' },
    });
    streamMock.mockReturnValue({
      async *[Symbol.asyncIterator]() {
        throw err;
      },
      finalMessage: async () => {
        throw err;
      },
    });

    const adapter = createAnthropicAdapter({ apiKey: 'sk-ant-test' });
    const events = await collect(adapter.stream(baseRequest(), new AbortController().signal));

    expect(events).toHaveLength(1);
    const [event] = events;
    expect(event?.t).toBe('error');
    if (event?.t !== 'error') throw new Error('expected an error event');
    expect(event.error.cls).toBe('rate-limit');
    expect(event.error.status).toBe(429);
    expect(event.error.retryAfterMs).toBe(7000);
    expect(event.error.detail).not.toMatch(/sk-ant-/);
    expect(event.error.detail).toContain('<redacted-key>');
  });

  it('lists model ids off client.models.list', async () => {
    listMock.mockReturnValue({
      async *[Symbol.asyncIterator]() {
        yield { id: 'claude-opus-4-8' };
        yield { id: 'claude-sonnet-4-8' };
      },
    });

    const adapter = createAnthropicAdapter({ apiKey: 'sk-ant-test' });
    const ids = await adapter.listModels(new AbortController().signal);

    expect(ids).toEqual(['claude-opus-4-8', 'claude-sonnet-4-8']);
  });
});

/** The conversation the adapter hands the SDK for `messages`. */
async function sentMessages(messages: ProviderMessage[], sameModel = true): Promise<Anthropic.MessageParam[]> {
  streamMock.mockClear();
  streamMock.mockReturnValue(fakeSdkStream([], () => ({
    content: [],
    stop_reason: 'end_turn',
    usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: null, cache_creation_input_tokens: null },
  })));
  await collect(createAnthropicAdapter({ apiKey: 'sk-ant-test' }).stream(baseRequest({ messages, sameModel }), new AbortController().signal));
  return (streamMock.mock.calls[0] as [{ messages: Anthropic.MessageParam[] }])[0].messages;
}

/** A trailing user line that takes the cache breakpoint, so the turns before it read as converted. */
const TAIL: ProviderMessage = { role: 'user', text: 'go on' };
const MARKED_TAIL: Anthropic.MessageParam = { role: 'user', content: [{ type: 'text', text: 'go on', cache_control: { type: 'ephemeral' } }] };

describe('providers/anthropic: the conversation it sends', () => {
  it('echoes a history assistant turn\'s raw content verbatim only when sameModel; otherwise rebuilds text+tool_use from the neutral fields', async () => {
    const raw = [
      { type: 'thinking', thinking: 'plan the move', signature: 'sig-abc' },
      { type: 'text', text: 'ok' },
      { type: 'tool_use', id: 'call_2', name: 'x', input: { a: 1 } },
    ];
    const messages: ProviderMessage[] = [
      { role: 'assistant', text: 'ok', toolCalls: [{ callId: 'call_2', name: 'x', args: { a: 1 } }], raw },
      TAIL,
    ];

    expect(await sentMessages(messages, true)).toEqual([{ role: 'assistant', content: raw }, MARKED_TAIL]);

    expect(await sentMessages(messages, false)).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'ok' },
          { type: 'tool_use', id: 'call_2', name: 'x', input: { a: 1 } },
        ],
      },
      MARKED_TAIL,
    ]);
  });

  it('batches tool results into one user message of tool_result blocks, in order, with is_error mapped and images nested inside the block', async () => {
    const messages: ProviderMessage[] = [
      {
        role: 'tool',
        results: [
          { callId: 'call_1', name: 'a', content: 'ok', isError: false },
          { callId: 'call_2', name: 'b', content: 'bad', isError: true },
          { callId: 'call_3', name: 'c', content: 'view attached', isError: false, image: 'data:image/png;base64,QUJD' },
        ],
      },
      TAIL,
    ];

    expect(await sentMessages(messages)).toEqual([
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'call_1', is_error: false, content: 'ok' },
          { type: 'tool_result', tool_use_id: 'call_2', is_error: true, content: 'bad' },
          {
            type: 'tool_result',
            tool_use_id: 'call_3',
            is_error: false,
            content: [
              { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } },
              { type: 'text', text: 'view attached' },
            ],
          },
        ],
      },
      MARKED_TAIL,
    ]);
  });

  it('sends a plain user message as string content, or with images nested alongside the text when present', async () => {
    const messages: ProviderMessage[] = [
      { role: 'user', text: 'build a tower' },
      { role: 'user', text: 'like this', images: ['data:image/png;base64,QUJD'] },
      TAIL,
    ];

    expect(await sentMessages(messages)).toEqual([
      { role: 'user', content: 'build a tower' },
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } },
          { type: 'text', text: 'like this' },
        ],
      },
      MARKED_TAIL,
    ]);
  });
});
