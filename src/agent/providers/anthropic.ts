/**
 * Anthropic's browser SDK adapter and the sole provider module that imports its SDK.
 * It owns Anthropic's tool-result, image, thinking and cache-control wire shapes. Raw content
 * blocks replay only to the same model because their signatures and tool-use shapes are
 * provider-specific. Errors and aborts become terminal stream events.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { ProviderMessage } from '../core/loop/project-messages';
import type { FinalToolCall, StopReason, StreamEvent, Usage } from '../core/types';
import { parseDataUrl } from '../../platform/remote/data-url';
import { streamFailureEvent } from './http-failure';
import { reasoningBody } from './reasoning';
import type { Adapter, AdapterRequest } from '../core/adapter';

/** Adaptive thinking and the answer share this budget. */
const DEFAULT_MAX_TOKENS = 32000;

/** Anthropic permits `cache_control` on these content block types. */
const MARKABLE = new Set(['text', 'tool_result', 'tool_use', 'image']);

/** An unrecognized value is treated as bare PNG base64. */
function imageBlock(dataUrl: string): Anthropic.ImageBlockParam {
  const { mime, base64 } = parseDataUrl(dataUrl) ?? { mime: 'image/png', base64: dataUrl };
  return { type: 'image', source: { type: 'base64', media_type: mime as Anthropic.Base64ImageSource['media_type'], data: base64 } };
}

function userContent(text: string, images: string[] | undefined): Anthropic.MessageParam['content'] {
  if (!images || images.length === 0) return text;
  return [...images.map(imageBlock), { type: 'text', text }];
}

function assistantContent(
  text: string,
  toolCalls: { callId: string; name: string; args: Record<string, unknown> }[],
): Anthropic.ContentBlockParam[] | string {
  const blocks: Anthropic.ContentBlockParam[] = [];
  if (text) blocks.push({ type: 'text', text });
  for (const call of toolCalls) blocks.push({ type: 'tool_use', id: call.callId, name: call.name, input: call.args });
  return blocks.length > 0 ? blocks : '(no text)';
}

function toAnthropicMessages(messages: ProviderMessage[], sameModel: boolean): Anthropic.MessageParam[] {
  return messages.map((m): Anthropic.MessageParam => {
    if (m.role === 'user') return { role: 'user', content: userContent(m.text, m.images) };
    if (m.role === 'assistant') {
      if (Array.isArray(m.raw) && sameModel) return { role: 'assistant', content: m.raw as Anthropic.ContentBlockParam[] };
      return { role: 'assistant', content: assistantContent(m.text, m.toolCalls) };
    }
    return {
      role: 'user',
      content: m.results.map((r) => ({
        type: 'tool_result' as const,
        tool_use_id: r.callId,
        is_error: r.isError,
        content: r.image ? [imageBlock(r.image), { type: 'text' as const, text: r.content }] : r.content,
      })),
    };
  });
}

/** The conversation's breakpoints: the system prefix owns the fourth of Anthropic's four. */
const CONVERSATION_BREAKPOINTS = 3;

/** `messages[i]` with a breakpoint on its last eligible block, or null when it has none. Raw echo
 *  blocks may be shared with the log, so marking is copy-on-write. */
function marked(m: Anthropic.MessageParam): Anthropic.MessageParam | null {
  if (typeof m.content === 'string') return { ...m, content: [{ type: 'text', text: m.content, cache_control: { type: 'ephemeral' } }] };
  const last = m.content[m.content.length - 1];
  if (!last || !MARKABLE.has(last.type)) return null;
  return { ...m, content: [...m.content.slice(0, -1), { ...last, cache_control: { type: 'ephemeral' } } as Anthropic.ContentBlockParam] };
}

/**
 * Places breakpoints at the end of this request and where the two requests before it ended (the
 * message before each of the latest assistant turns). When a trim or a dropped picture changes the
 * replay near its end, an earlier request's entry is still within reach, so the provider re-reads
 * from there instead of writing the whole prefix again at the cache-write price.
 */
function withConversationBreakpoints(messages: Anthropic.MessageParam[]): Anthropic.MessageParam[] {
  const ends: number[] = [messages.length - 1];
  for (let i = messages.length - 1; i > 0 && ends.length < CONVERSATION_BREAKPOINTS; i--) {
    if (messages[i]?.role === 'assistant' && i - 1 < ends[ends.length - 1]!) ends.push(i - 1);
  }
  const out = [...messages];
  for (const at of ends) {
    // The latest request's end falls back to the last message that can carry a breakpoint.
    for (let i = at; i >= 0; i--) {
      const m = out[i] && marked(out[i]!);
      if (m) { out[i] = m; break; }
      if (at !== messages.length - 1) break;
    }
  }
  return out;
}

function mapStop(reason: Anthropic.Message['stop_reason']): StopReason {
  if (reason === 'tool_use') return 'tool-calls';
  if (reason === 'max_tokens') return 'length';
  if (reason === 'refusal') return 'refused';
  return 'stop'; // All remaining terminal reasons end the turn without tool calls.
}

function usageOf(u: Anthropic.Message['usage']): Usage {
  return {
    input: u.input_tokens,
    context: u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
    output: u.output_tokens,
    cacheRead: u.cache_read_input_tokens ?? undefined,
    cacheWrite: u.cache_creation_input_tokens ?? undefined,
  };
}

export function createAnthropicAdapter(opts: { apiKey: string; baseUrl?: string }): Adapter {
  const client = new Anthropic({ apiKey: opts.apiKey, baseURL: opts.baseUrl, maxRetries: 0, dangerouslyAllowBrowser: true });

  return {
    async *stream(req: AdapterRequest, signal: AbortSignal): AsyncGenerator<StreamEvent> {
      try {
        const sdkStream = client.messages.stream(
          {
            model: req.model,
            max_tokens: req.maxOutputTokens ?? DEFAULT_MAX_TOKENS,
            ...(req.capabilities?.reasoning && !req.capabilities.budget ? { thinking: { type: 'adaptive' as const } } : {}),
            ...reasoningBody('anthropic', req.thinking, req.capabilities),
            system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
            tools: req.tools.map((t) => ({
              name: t.name,
              description: t.description,
              input_schema: t.parameters as Anthropic.Tool['input_schema'],
            })),
            messages: withConversationBreakpoints(toAnthropicMessages(req.messages, req.sameModel)),
          },
          { signal },
        );

        // Input JSON deltas carry only a block index, so retain the tool ID from block start.
        // finalMessage() supplies the parsed arguments and raw echo after live deltas are emitted.
        const callIdByIndex = new Map<number, string>();
        for await (const event of sdkStream) {
          if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
            callIdByIndex.set(event.index, event.content_block.id);
            yield { t: 'tool-start', callId: event.content_block.id, name: event.content_block.name };
          } else if (event.type === 'content_block_delta') {
            if (event.delta.type === 'text_delta') yield { t: 'text', delta: event.delta.text };
            else if (event.delta.type === 'thinking_delta') yield { t: 'reasoning', delta: event.delta.thinking };
            else if (event.delta.type === 'input_json_delta') {
              const callId = callIdByIndex.get(event.index);
              if (callId !== undefined) yield { t: 'tool-args', callId, delta: event.delta.partial_json };
            }
          }
        }

        const final = await sdkStream.finalMessage();
        const finalCalls: FinalToolCall[] = [];
        for (const block of final.content) {
          if (block.type !== 'tool_use') continue;
          const args = block.input as Record<string, unknown>;
          const rawArgs = JSON.stringify(args);
          finalCalls.push({ callId: block.id, name: block.name, args, rawArgs });
        }

        yield {
          t: 'done',
          stop: mapStop(final.stop_reason),
          usage: usageOf(final.usage),
          raw: final.content,
          final: finalCalls,
        };
      } catch (err) {
        yield streamFailureEvent(err, signal.aborted, [opts.apiKey]);
      }
    },

    async listModels(signal: AbortSignal): Promise<string[]> {
      const ids: string[] = [];
      for await (const m of client.models.list(null, { signal })) ids.push(m.id);
      return ids;
    },
  };
}
