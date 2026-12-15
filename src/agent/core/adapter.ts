/**
 * The adapter contract the loop runs against and both provider dialects (Anthropic,
 * OpenAI-compatible) implement in `providers/`. SDK-free: the loop and the tests read it without
 * either SDK.
 */
import type { ProviderMessage } from './loop/project-messages';
import type { StreamEvent } from './types';

/** What a model can do, merged from the bundled catalog and native discovery. */
export interface ModelCapabilities {
  name?: string;
  tools?: boolean;
  input?: string[];
  output?: string[];
  reasoning?: boolean;
  efforts?: string[];
  budget?: { min: number; max?: number };
  context?: number;
  /** Optional input budget after reserving room for the reply. */
  maxInput?: number;
  maxOutput?: number;
  /** The value a request sends for each named effort, where it differs from the name. */
  effortValues?: Record<string, string>;
}

/** One thinking setting a model offers: a named effort or a token budget. `wire` is the value the
 *  request sends for the effort, where it is not the effort's own name. */
export interface ThinkingChoice { effort?: string; budget?: number; wire?: string }

export interface AdapterRequest {
  system: string;
  messages: ProviderMessage[];
  tools: { name: string; description: string; parameters: Record<string, unknown> }[];
  model: string;
  /** True when the history was produced by this same provider+model; only then is `raw` echoed
   *  back into the request (see each adapter's message-mapping function). */
  sameModel: boolean;
  maxOutputTokens?: number;
  capabilities?: ModelCapabilities;
  thinking?: ThinkingChoice;
}

export interface Adapter {
  /** Never throws: every failure, including a mid-stream abort, ends the generator with one
   *  final event (`error`, or `done` with `stop: 'aborted'`) rather than rejecting. */
  stream(req: AdapterRequest, signal: AbortSignal): AsyncGenerator<StreamEvent>;
  listModels(signal: AbortSignal): Promise<string[]>;
}
