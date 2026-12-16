// @vitest-environment jsdom
/** A custom endpoint as a relay serves it: the address typed without `/v1`, an http address, and a
 *  server that does not let web pages call it, each driven over a fetch that answers as that server does. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { createEndpointReading } from '../../../agent/connection/endpoint-reading';
import { defaultListModels } from '../../../agent/connection/model-discovery';
import { forgetRosters } from '../../../agent/connection/model-roster';
import { __resetAgentConnection, useAgentConnection } from '../../../agent/connection/connection-store';
import { buildAdapter } from '../../../agent/providers/connect';
import type { StreamEvent } from '../../../agent/core/types';

const KEY = 'relay-key-0123456789';
const RELAY = 'https://relay.example';

interface Sent { url: string; mode: RequestMode | undefined; auth: string | null }

/** A fetch answering as a relay that serves its API only under `/v1` and a dashboard page elsewhere.
 *  `cors: false` is a server that sends no cross-origin permission: the browser fails every request a
 *  page may read with a bare TypeError, and lets only an unreadable `no-cors` request through. `down`
 *  answers nothing at all. */
function relay({ cors = true, down = false, origin = RELAY }: { cors?: boolean; down?: boolean; origin?: string } = {}): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = request.url;
    sent.push({ url, mode: init?.mode, auth: request.headers.get('Authorization') });
    if (!url.startsWith(origin)) return new Response('', { status: 404 });
    if (down) throw new TypeError('Failed to fetch');
    if (init?.mode === 'no-cors') return new Response(null, { status: 200 });
    if (!cors) throw new TypeError('Failed to fetch');
    const path = new URL(url).pathname;
    if (path === '/v1/models') return Response.json({ object: 'list', data: [{ id: 'relay-model', object: 'model' }] });
    if (path === '/v1/chat/completions') {
      return new Response('data: {"choices":[{"index":0,"delta":{"content":"Hello"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }
    return new Response('<!doctype html><p>Relay dashboard</p>', { headers: { 'Content-Type': 'text/html' } });
  }));
  return sent;
}

const connection = () => useAgentConnection.getState();
const stops: (() => void)[] = [];

/** A started endpoint reading over the app's own model listing, the custom endpoint filed at `address`. */
function readingAt(address: string) {
  connection().pinProvider('custom');
  connection().connectKey('custom', KEY);
  connection().setCustomBaseUrl(address);
  const made = createEndpointReading({ listModels: defaultListModels });
  stops.push(made.start());
  return made;
}

async function settledReading(made: ReturnType<typeof readingAt>) {
  await vi.waitFor(() => expect(made.get().status).not.toBe('loading'), { timeout: 10_000 });
  return made.get();
}

async function turn(customBaseUrl: string): Promise<StreamEvent[]> {
  const adapter = buildAdapter({ providerId: 'custom', apiKey: KEY, customBaseUrl });
  const events: StreamEvent[] = [];
  const request = { system: 'Hello', messages: [], tools: [], model: 'relay-model', sameModel: true };
  for await (const event of adapter.stream(request, new AbortController().signal)) events.push(event);
  return events;
}

beforeEach(() => {
  localStorage.clear();
  forgetRosters();
  __resetAgentConnection();
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.unstubAllGlobals();
});

describe('an address typed without the API path', () => {
  spec('ASST-06', 'is tried once more with /v1 on the same host, and the answering address is saved and shown', async () => {
    const sent = relay();
    const made = readingAt(RELAY);
    const state = await settledReading(made);

    expect(state.models).toEqual(['relay-model']);
    expect(connection().customBaseUrl).toBe(`${RELAY}/v1`);
    expect(state.draft).toBe(`${RELAY}/v1`);
    const relayed = sent.filter((s) => s.auth !== null);
    expect(relayed.map((s) => new URL(s.url).origin), 'the key goes only to the typed host').toEqual(relayed.map(() => RELAY));
    expect(relayed.map((s) => new URL(s.url).pathname)).toEqual(['/models', '/v1/models']);
  });

  spec('ASST-06', 'is left as typed where it already ends in a version path or nothing answered there', async () => {
    let sent = relay();
    let state = await settledReading(readingAt(`${RELAY}/v1/`));
    expect(state.models).toEqual(['relay-model']);
    expect(connection().customBaseUrl).toBe(`${RELAY}/v1`);
    expect(sent.filter((s) => s.auth !== null)).toHaveLength(1);

    stops.splice(0).forEach((stop) => stop());
    forgetRosters();
    __resetAgentConnection();
    sent = relay({ down: true });
    state = await settledReading(readingAt(RELAY));
    expect(connection().customBaseUrl).toBe(RELAY);
    expect(sent.filter((s) => s.auth !== null).map((s) => new URL(s.url).pathname)).toEqual(['/models']);
    expect(state.endpointNote).toBe('unavailable');
  });
});

describe('a plain http address', () => {
  spec('ASST-06', 'is refused with its own note, apart from an address that cannot be read at all', () => {
    connection().pinProvider('custom');
    const made = createEndpointReading({ listModels: defaultListModels });
    stops.push(made.start());
    made.edit('http://relay.example/v1');
    made.confirm();
    expect(made.get().endpointNote).toBe('http');
    made.edit('http://');
    made.confirm();
    expect(made.get().endpointNote).toBe('invalid');
    made.edit('http://localhost:1234/v1');
    made.confirm();
    expect(made.get().endpointNote).not.toBe('http');
    expect(connection().customBaseUrl).toBe('http://localhost:1234/v1');
  });
});

describe('a plain http address on the local network', () => {
  const LOCAL = 'http://192.168.1.6:3425';

  spec('ASST-06', 'is filed as typed, without its credentials, where any other plain http address is refused', () => {
    connection().pinProvider('custom');
    const made = createEndpointReading({ listModels: defaultListModels });
    stops.push(made.start());
    const local = [
      'http://192.168.1.6:3425/v1', 'http://10.0.0.2:8080/v1', 'http://172.16.0.1/v1', 'http://172.31.255.254:3000/v1',
      'http://169.254.10.1:3000', 'http://gateway.local:3425/v1', 'http://[fd12:3456::1]:3425/v1', 'http://[fe80::1]:3425/v1',
    ];
    for (const address of local) {
      made.edit(address);
      made.confirm();
      expect(made.get().endpointNote, address).toBeNull();
      expect(connection().customBaseUrl, address).toBe(address);
    }
    made.edit('http://user:secret@192.168.1.6:3425/v1');
    made.confirm();
    expect(connection().customBaseUrl).toBe('http://192.168.1.6:3425/v1');
    for (const address of ['http://172.32.0.1/v1', 'http://192.169.1.1/v1', 'http://local.example/v1', 'http://[2001:db8::1]/v1']) {
      made.edit(address);
      made.confirm();
      expect(made.get().endpointNote, address).toBe('http');
    }
    expect(connection().customBaseUrl).toBe('http://192.168.1.6:3425/v1');
  });

  spec('ASST-06', 'lists its models and answers a turn where the browser lets the page reach it', async () => {
    relay({ origin: LOCAL });
    const state = await settledReading(readingAt(`${LOCAL}/v1`));
    expect(state.endpointNote).toBeNull();
    expect(state.models).toEqual(['relay-model']);
    expect(await turn(`${LOCAL}/v1`)).toContainEqual(expect.objectContaining({ t: 'text', delta: 'Hello' }));
  });

  spec('ASST-06', 'that nothing answers says the browser may have blocked it, apart from a gateway that refuses web pages', async () => {
    relay({ origin: LOCAL, down: true });
    expect((await settledReading(readingAt(`${LOCAL}/v1`))).endpointNote).toBe('local-blocked');
    expect(await turn(`${LOCAL}/v1`)).toContainEqual(expect.objectContaining({ t: 'error', error: expect.objectContaining({ cls: 'local-network' }) }));

    stops.splice(0).forEach((stop) => stop());
    forgetRosters();
    __resetAgentConnection();
    relay({ origin: LOCAL, cors: false });
    expect((await settledReading(readingAt(`${LOCAL}/v1`))).endpointNote).toBe('blocked');
  });

  spec('ASST-06', 'that nothing answers while the page holds local network access reads as a server that does not answer', async () => {
    vi.stubGlobal('navigator', { ...navigator, permissions: { query: async () => ({ state: 'granted' }) } });
    relay({ origin: LOCAL, down: true });
    expect((await settledReading(readingAt(`${LOCAL}/v1`))).endpointNote).toBe('unavailable');
  });
});

describe('a server that does not allow web pages to call it', () => {
  spec('ASST-06', 'is told apart from one that does not answer, in the model listing and in a turn', async () => {
    const sent = relay({ cors: false });
    const state = await settledReading(readingAt(`${RELAY}/v1`));
    expect(state.endpointNote).toBe('blocked');
    const events = await turn(`${RELAY}/v1`);
    expect(events).toContainEqual(expect.objectContaining({ t: 'error', error: expect.objectContaining({ cls: 'cors' }) }));
    const probes = sent.filter((s) => s.mode === 'no-cors');
    expect(probes.length).toBeGreaterThan(0);
    expect(probes.every((s) => s.auth === null && s.url.startsWith(`${RELAY}/v1/`)), 'the probe carries no key and stays on the typed address').toBe(true);

    stops.splice(0).forEach((stop) => stop());
    forgetRosters();
    __resetAgentConnection();
    relay({ down: true });
    expect((await settledReading(readingAt(`${RELAY}/v1`))).endpointNote).toBe('unavailable');
    expect(await turn(`${RELAY}/v1`)).toContainEqual(expect.objectContaining({ t: 'error', error: expect.objectContaining({ cls: 'network' }) }));
  });
});
