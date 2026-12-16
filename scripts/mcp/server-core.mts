/**
 * The Model Context Protocol over a tool host, for an agent host that starts the local program:
 * `createMcpServer` speaks the protocol's messages and knows only the `ToolHost` interface and the
 * tools of its own it is handed. It opens no socket and no file and imports nothing of the editor,
 * so the npm package's program, which forwards to a browser tab, carries it without the engine. The
 * two modes are `file.mts`, a map held in memory beside map files, and `live.mts`, which
 * listens for the user's own browser tab.
 */
import { isRecord } from '../../src/core/base/guards';
import { APP_NAME } from '../../src/i18n/terms/brand';
import { APP_VERSION } from '../../src/platform/build/build-info';
import type { HostAnswer, ToolHost } from '../../src/agent/exec/tool-host';

/** The protocol revisions that open with an `initialize` handshake, newest first. */
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;
/** The revision with no handshake: every request says its version in `_meta`, and nothing is kept between requests. */
export const STATELESS_VERSION = '2026-07-28';

/** A tool of the program's own, beside the host's. */
export interface OwnTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  readOnly: boolean;
  run(args: Record<string, unknown>): Promise<HostAnswer>;
}

/**
 * The name of what a session's tools work on (the map in hand, the connected tab), for a client of the stateless
 * revision, which keeps nothing by its connection. The protocol applies it by one rule: every tool of the host takes
 * the handle as one more argument and is refused with another, every tool of the program's own ends its answer with
 * the handle that stands, and a reading of the host's state is listed and read under it.
 */
export interface SessionHandle {
  /** The handle that stands, or undefined where nothing does. */
  current(): string | undefined;
  /** What the argument says of itself in each tool's schema. */
  description: string;
  /** The line a tool of the program's own ends on while a handle stands. */
  says(handle: string): string;
  /** The answer to a call that names no handle or another. */
  stale: string;
  /** What the instructions say of the rule. */
  rule: string;
}

interface McpServerOptions {
  /** The host calls go to now. */
  host(): ToolHost;
  own: readonly OwnTool[];
  instructions: string;
  /** What a call the host cannot take now is answered with, where the host comes and goes while a client holds its
   *  list; undefined, or no such option, lets the call go on. */
  absent?(name: string): HostAnswer | undefined;
  /** The host answers for every name itself, one it does not offer included, so a call is passed on by name without
   *  its list being read first: the list a client holds may be older than the host. Without it a name the host does
   *  not list is the protocol's unknown tool. */
  forwards?: boolean;
  /** Why a reading the host lists gave no text now, where it can say; the words of the protocol's refusal. */
  unread?(): string | undefined;
  /** Writes a line the client did not ask for: a notice that a list changed, or that a subscription stands. */
  notify?(line: string): void;
  /** Hears each change of the host's lists, where they change. */
  watch?(listener: () => void): void;
  /** Hears the name the client gave itself. */
  named?(client: string): void;
  handle: SessionHandle;
}

type Id = string | number;
type Reply = { jsonrpc: '2.0'; id: Id | null; result: unknown } | { jsonrpc: '2.0'; id: Id | null; error: { code: number; message: string; data?: unknown } };

const PARSE_ERROR = -32700, INVALID_REQUEST = -32600, METHOD_NOT_FOUND = -32601, INVALID_PARAMS = -32602, INTERNAL_ERROR = -32603;
/** Resource not found, as the handshake revisions number it; the stateless revision answers invalid params. */
const RESOURCE_NOT_FOUND = -32002;
const UNSUPPORTED_VERSION = -32022;
/** The handle's argument, one name for every tool of every host. */
const HANDLE = 'handle';
const META = {
  version: 'io.modelcontextprotocol/protocolVersion', capabilities: 'io.modelcontextprotocol/clientCapabilities',
  client: 'io.modelcontextprotocol/clientInfo', server: 'io.modelcontextprotocol/serverInfo', subscription: 'io.modelcontextprotocol/subscriptionId',
} as const;
/** The results a stateless client may keep: none here outlives the request, since each reads the map or the pairing as it stands. */
const FRESH = { ttlMs: 0, cacheScope: 'private' } as const;

class ProtocolError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) { super(message); }
}


/** A tool's answer as a call result: its words, and its picture where it has one. */
function callResult(answer: HostAnswer): { content: unknown[]; isError: boolean } {
  const picture = answer.image ? /^data:([^;,]+);base64,(.*)$/s.exec(answer.image) : null;
  return {
    content: [{ type: 'text', text: answer.content }, ...(picture ? [{ type: 'image', mimeType: picture[1], data: picture[2] }] : [])],
    isError: answer.isError,
  };
}

/** A tool's schema with the handle as one more required argument. */
function withHandle(schema: Record<string, unknown>, description: string): Record<string, unknown> {
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const required = Array.isArray(schema.required) ? schema.required as unknown[] : [];
  return { ...schema, properties: { ...properties, [HANDLE]: { type: 'string', description } }, required: [...required, HANDLE] };
}

/**
 * The protocol over `opts.host()`. `receive` takes one line from the client and gives the line to
 * answer with, or undefined where none is owed. A tool's refusal is a call result with `isError`;
 * only a message the protocol itself cannot serve is a JSON-RPC error.
 *
 * Both eras are served from one process. A request that says its version in `_meta` is of the
 * stateless revision and is served by itself: it needs no handshake, and what it works on is named
 * by the handle it carries (`SessionHandle`). An `initialize` opens the handshake revisions, whose
 * client holds the session by its connection and is shown no handle.
 */
export function createMcpServer(opts: McpServerOptions): { receive(line: string): Promise<string | undefined> } {
  let initialized = false;
  const versions = [STATELESS_VERSION, ...PROTOCOL_VERSIONS];
  const serverInfo = { name: APP_NAME, version: APP_VERSION };
  const lists = opts.watch && opts.notify ? { listChanged: true } : {};
  /** The calls under way by request id, each with the signal a client's cancellation aborts. */
  const underWay = new Map<Id, AbortController>();
  /** The stateless clients' standing subscriptions by the id of the request that opened each, with the lists each hears of. */
  const subscriptions = new Map<Id, readonly ('tools' | 'resources')[]>();
  const notice = (method: string, params?: Record<string, unknown>): void => opts.notify?.(JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}) }));
  opts.watch?.(() => {
    if (initialized) for (const list of ['tools', 'resources']) notice(`notifications/${list}/list_changed`);
    for (const [id, heard] of subscriptions) for (const list of heard) notice(`notifications/${list}/list_changed`, { _meta: { [META.subscription]: id } });
  });

  /** The handle a stateless call's arguments must name, checked and taken off; the refusal where it does not. */
  function held(args: Record<string, unknown>): { args: Record<string, unknown> } | { refused: HostAnswer } {
    const { [HANDLE]: given, ...rest } = args;
    const current = opts.handle.current();
    return current !== undefined && given === current ? { args: rest } : { refused: { content: opts.handle.stale, isError: true } };
  }
  /** A state reading's address under the handle that stands, and back. */
  const under = (uri: string, handle: string): string => `${uri}/${handle}`;

  type Context = { signal: AbortSignal; stateless: boolean };
  const methods: Record<string, (params: Record<string, unknown>, context: Context) => Promise<Record<string, unknown>>> = {
    'tools/list': async (_, { stateless }) => ({
      tools: [
        ...opts.own.map((tool) => ({ ...tool, host: false })), ...(await opts.host().tools()).map((tool) => ({ ...tool, host: true })),
      ].map((tool) => ({
        name: tool.name, description: tool.description,
        inputSchema: stateless && tool.host ? withHandle(tool.parameters, opts.handle.description) : tool.parameters,
        ...(tool.readOnly ? { annotations: { readOnlyHint: true } } : {}),
      })),
      ...(stateless ? FRESH : {}),
    }),
    'tools/call': async (params, { signal, stateless }) => {
      const { name } = params;
      const args = params.arguments ?? {};
      if (typeof name !== 'string' || !isRecord(args)) throw new ProtocolError(INVALID_PARAMS, 'tools/call takes a tool name and an arguments object.');
      const own = opts.own.find((tool) => tool.name === name);
      if (own) {
        const answer = await own.run(args);
        const handle = stateless ? opts.handle.current() : undefined;
        return callResult(handle === undefined ? answer : { ...answer, content: `${answer.content}\n${opts.handle.says(handle)}` });
      }
      const absent = opts.absent?.(name);
      if (absent) return callResult(absent);
      const host = opts.host();
      if (!opts.forwards && !(await host.tools()).some((tool) => tool.name === name)) throw new ProtocolError(INVALID_PARAMS, `Unknown tool: ${name.slice(0, 128)}`);
      const named = stateless ? held(args) : { args };
      return callResult('refused' in named ? named.refused : await host.call(name, named.args, signal));
    },
    'resources/list': async (_, { stateless }) => {
      const resources = await opts.host().resources();
      if (!stateless) return { resources: resources.map(({ state: _state, ...resource }) => resource) };
      const handle = opts.handle.current();
      return {
        resources: resources.flatMap(({ state, ...resource }) => (
          !state ? [resource] : handle === undefined ? [] : [{ ...resource, uri: under(resource.uri, handle) }]
        )),
        ...FRESH,
      };
    },
    'resources/templates/list': async (_, { stateless }) => ({ resourceTemplates: [], ...(stateless ? FRESH : {}) }),
    'resources/read': async (params, { stateless }) => {
      const { uri } = params;
      if (typeof uri !== 'string') throw new ProtocolError(INVALID_PARAMS, 'resources/read takes a uri.');
      const host = opts.host();
      const resources = await host.resources();
      const handle = opts.handle.current();
      // A stateless client reads the host's state by the address its handle makes, and by no other.
      const listed = resources.find((resource) => (
        stateless && resource.state ? handle !== undefined && under(resource.uri, handle) === uri : resource.uri === uri
      ));
      const text = listed ? await host.read(listed.uri) : undefined;
      if (text === undefined || !listed) {
        throw new ProtocolError(stateless ? INVALID_PARAMS : RESOURCE_NOT_FOUND, (listed && opts.unread?.()) || 'Resource not found', { uri: uri.slice(0, 256) });
      }
      return { contents: [{ uri, mimeType: listed.mimeType, text }], ...(stateless ? FRESH : {}) };
    },
  };

  /** A request of the stateless revision, served by itself. */
  async function stateless(
    request: { id: Id; method: string; params: Record<string, unknown>; meta: Record<string, unknown> }, signal: AbortSignal,
  ): Promise<Record<string, unknown> | undefined> {
    const { id, method, params, meta } = request;
    const asked = meta[META.version];
    if (typeof asked !== 'string' || !isRecord(meta[META.capabilities])) {
      throw new ProtocolError(INVALID_PARAMS, `Every request names "${META.version}" and "${META.capabilities}" in params._meta.`);
    }
    if (asked !== STATELESS_VERSION) throw new ProtocolError(UNSUPPORTED_VERSION, 'Unsupported protocol version', { supported: versions, requested: asked.slice(0, 64) });
    const info = meta[META.client];
    const client = isRecord(info) ? info.name : undefined;
    if (typeof client === 'string') opts.named?.(client);
    const complete = (result: Record<string, unknown>): Record<string, unknown> => ({ resultType: 'complete', ...result, _meta: { [META.server]: serverInfo } });
    if (method === 'server/discover') {
      return complete({
        supportedVersions: versions, capabilities: { tools: lists, resources: lists },
        instructions: `${opts.instructions}\n${opts.handle.rule}`, ttlMs: 3_600_000, cacheScope: 'public',
      });
    }
    if (method === 'subscriptions/listen' && opts.notify) {
      // The subscription stands from its acknowledgement until the client cancels the request, which is never answered.
      const wanted = isRecord(params.notifications) ? params.notifications : {};
      const heard = opts.watch ? (['tools', 'resources'] as const).filter((list) => wanted[`${list}ListChanged`] === true) : [];
      notice('notifications/subscriptions/acknowledged', { _meta: { [META.subscription]: id }, notifications: Object.fromEntries(heard.map((list) => [`${list}ListChanged`, true])) });
      subscriptions.set(id, heard);
      // Cancelled, it is no longer under way: its controller goes with it.
      signal.addEventListener('abort', () => { subscriptions.delete(id); if (underWay.get(id)?.signal === signal) underWay.delete(id); }, { once: true });
      return undefined;
    }
    const run = Object.prototype.hasOwnProperty.call(methods, method) ? methods[method] : undefined;
    if (!run) throw new ProtocolError(METHOD_NOT_FOUND, 'Method not found.');
    return complete(await run(params, { signal, stateless: true }));
  }

  async function answer(method: string, params: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    if (method === 'ping') return {};
    if (method === 'initialize') {
      const asked = params.protocolVersion;
      initialized = true;
      const client = isRecord(params.clientInfo) ? params.clientInfo.name : undefined;
      if (typeof client === 'string') opts.named?.(client);
      return {
        // The version asked for where it is one of the handshake's, else its newest, which the client takes or leaves.
        protocolVersion: PROTOCOL_VERSIONS.find((version) => version === asked) ?? PROTOCOL_VERSIONS[0],
        capabilities: { tools: lists, resources: lists },
        serverInfo,
        instructions: opts.instructions,
      };
    }
    const run = Object.prototype.hasOwnProperty.call(methods, method) ? methods[method] : undefined;
    if (!run) throw new ProtocolError(METHOD_NOT_FOUND, `Method not found. This server answers protocol versions ${versions.join(', ')}.`);
    if (!initialized) {
      throw new ProtocolError(INVALID_REQUEST, `Not initialized: send "initialize" first, or name "${META.version}" in params._meta. This server answers protocol versions ${versions.join(', ')}.`);
    }
    return run(params, { signal, stateless: false });
  }

  async function one(message: unknown): Promise<Reply | undefined> {
    if (!isRecord(message) || message.jsonrpc !== '2.0') return { jsonrpc: '2.0', id: null, error: { code: INVALID_REQUEST, message: 'Not a JSON-RPC 2.0 message.' } };
    const { id, method } = message;
    // A response to a request this server never makes.
    if (typeof method !== 'string') return undefined;
    const request = typeof id === 'string' || typeof id === 'number';
    if (!request) {
      // A client withdraws a request it no longer waits on: the call is told, and its answer is not sent.
      const withdrawn = method === 'notifications/cancelled' && isRecord(message.params) ? message.params.requestId : undefined;
      if (typeof withdrawn === 'string' || typeof withdrawn === 'number') underWay.get(withdrawn)?.abort();
      return id === undefined ? undefined : { jsonrpc: '2.0', id: null, error: { code: INVALID_REQUEST, message: 'A request id is a string or a number.' } };
    }
    if (message.params !== undefined && !isRecord(message.params)) return { jsonrpc: '2.0', id, error: { code: INVALID_PARAMS, message: 'params is an object.' } };
    const params = message.params ?? {};
    // The era is the request's own: one that says its version in `_meta`, or asks what only that revision has.
    const meta = isRecord(params._meta) && META.version in params._meta ? params._meta : method === 'server/discover' ? {} : undefined;
    const call = new AbortController();
    underWay.set(id, call);
    let standing = false;
    try {
      const result = meta && method !== 'initialize' ? await stateless({ id, method, params, meta }, call.signal) : await answer(method, params, call.signal);
      // A subscription is answered by its notices, and stays under way until it is cancelled.
      standing = result === undefined;
      return call.signal.aborted || standing ? undefined : { jsonrpc: '2.0', id, result };
    } catch (err) {
      if (err instanceof ProtocolError) return { jsonrpc: '2.0', id, error: { code: err.code, message: err.message, ...(err.data !== undefined ? { data: err.data } : {}) } };
      console.error('[mcp] request failed', err);
      return { jsonrpc: '2.0', id, error: { code: INTERNAL_ERROR, message: 'Internal error.' } };
    } finally {
      if (!standing && underWay.get(id) === call) underWay.delete(id);
    }
  }

  return {
    async receive(line) {
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        return JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: PARSE_ERROR, message: 'Parse error.' } } satisfies Reply);
      }
      // Revision 2025-03-26 lets a client send several messages as one list.
      if (Array.isArray(message)) {
        if (message.length === 0) return JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: INVALID_REQUEST, message: 'An empty batch.' } } satisfies Reply);
        const replies: Reply[] = [];
        for (const entry of message) {
          const reply = await one(entry);
          if (reply) replies.push(reply);
        }
        return replies.length > 0 ? JSON.stringify(replies) : undefined;
      }
      const reply = await one(message);
      return reply ? JSON.stringify(reply) : undefined;
    },
  };
}
