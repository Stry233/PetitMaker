/**
 * The live mode of the local MCP program: who it answers, how a page pairs, what it lists and forwards
 * and what becomes of a call when the page goes. The page here is scripted by hand; the page's own link
 * against this program is `spec/assistant/outside-link.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { request } from 'node:http';

import { listenLive, SITE_ORIGINS } from '../../../scripts/mcp/live.mts';
import { STATELESS_VERSION } from '../../../scripts/mcp/server-core.mts';
import { CONNECT_TOOL, LIVE_PATHS, LIVE_WIRE, PAGE_AWAY_MS, POLL_HOLD_MS, pairingCode, pairingLink, readPairingCode, readPairingFragment, secretFrom, type LiveResult } from '../../agent/exec/live-wire';
import type { PageOffer } from '../../agent/exec/tool-host';
import { DEPLOY_TARGETS } from '../../platform/build/deploy-targets';
import { PROGRAM_BYTES, PROGRAM_PORT, liveProgram, postAs, replyJson, scriptedPage, type LiveSession, type ProgramReply } from '../_support/agent/live-program';
import { spec } from '../_support/spec';

const SITE = SITE_ORIGINS[0]!;
const BYTES = PROGRAM_BYTES;
const PORT = PROGRAM_PORT;

const TOOL = { name: 'place_object', description: 'Places one object.', parameters: { type: 'object' }, readOnly: false };
const READING = { uri: 'petitmaker://guide/rules', name: 'Building rules', description: 'Every rule.', mimeType: 'text/markdown' as const };
/** What a page offers, as the program is handed it: one tool beside one the scripted tab does not list, and one reading. */
const OFFER = { tools: [TOOL, { ...TOOL, name: 'view_map', readOnly: true }], resources: [READING] };
const OFFERED = ['live_connect', 'place_object', 'view_map'];

/** A live session with its protocol side, after the handshake as the agent host `Test Host`. */
const program = (dev = false, handshake = true, offer: PageOffer = OFFER) => liveProgram({ dev, handshake, offer });
/** One request to the program as a browser page at `origin` sends it. */
const post = (session: LiveSession, path: string, body: unknown, origin: string | null = SITE, host?: string) => postAs(session, path, body, origin, host);
const json = replyJson;
const page = (session: LiveSession, secret: string, origin = SITE) => scriptedPage(session, secret, origin);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the pairing code', () => {
  it('names the port and the secret, and reads back however a person types it', () => {
    const secret = secretFrom(BYTES);
    const code = pairingCode(50_123, secret);
    expect(code).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
    expect(readPairingCode(code)).toEqual({ port: 50_123, secret });
    expect(readPairingCode(` ${code.toLowerCase().replace(/-/g, ' ')} `)).toEqual({ port: 50_123, secret });
    expect(readPairingCode(code.replace(/0/g, 'o').replace(/1/g, 'l'))).toEqual({ port: 50_123, secret });
    expect(readPairingCode(code.slice(1))).toBeUndefined();
    expect(readPairingCode('0000-0000-0000-0000'), 'port zero is no port').toBeUndefined();
  });
});

describe('the live mode of the MCP program', () => {
  spec('ASST-111', 'answers only its own addresses, asked by one of the product\'s own sites', async () => {
    const { session } = await program();
    const pair = { wire: LIVE_WIRE, nonce: 'ab'.repeat(16) };
    expect((await post(session, LIVE_PATHS.pair, pair)).status).toBe(200);
    for (const origin of ['https://petitmaker.example', 'http://localhost:5173', 'null', null]) {
      const refused = await post(session, LIVE_PATHS.pair, pair, origin);
      expect([refused.status, refused.headers['Access-Control-Allow-Origin'], refused.body], String(origin)).toEqual([403, undefined, '']);
    }
    expect((await post(session, LIVE_PATHS.pair, pair, SITE, 'petitmaker.example')).status, 'a name pointed at this machine from outside').toBe(403);
    expect((await post(session, '/elsewhere', pair)).status).toBe(403);
    expect((await session.answer({ method: 'GET', path: LIVE_PATHS.pair, origin: SITE, host: `127.0.0.1:${PORT}`, body: '' })).status).toBe(403);

    const preflight = (path: string, origin: string) => session.answer({ method: 'OPTIONS', path, origin, host: `127.0.0.1:${PORT}`, body: '' });
    expect(await preflight(LIVE_PATHS.poll, SITE)).toMatchObject({ status: 204, headers: { 'Access-Control-Allow-Origin': SITE, 'Access-Control-Allow-Methods': 'POST' } });
    expect((await preflight(LIVE_PATHS.poll, 'https://petitmaker.example')).status).toBe(403);
    expect((await preflight('/elsewhere', SITE)).status).toBe(403);

    const dev = (await program(true)).session;
    expect((await post(dev, LIVE_PATHS.pair, pair, 'http://localhost:5173')).status, 'the app under development, where the program is started for it').toBe(200);
  });

  spec('ASST-111', 'proves it holds the code, and gives a session only to a page that proves the same', async () => {
    const { session, secret } = await program();
    const stranger = await page(session, secretFrom(Uint8Array.from([9, 9, 9, 9, 9, 9, 9, 9])));
    expect(stranger.programProved, 'a page with another code reads that this program does not hold it').toBe(false);
    expect(stranger.opened.status).toBe(403);
    expect(session.handle.current()).toBeUndefined();
    expect((await post(session, LIVE_PATHS.poll, { session: 'ab'.repeat(16), seen: 0 })).status, 'a session it never gave').toBe(403);

    const paired = await page(session, secret);
    expect(paired.programProved).toBe(true);
    expect(json(paired.opened)).toMatchObject({ agent: 'Test Host' });
    expect(session.handle.current()).toBeDefined();
    expect(JSON.stringify(paired.opened) + session.instructions, 'the secret is never sent').not.toContain(secret);
  });

  spec('ASST-112', 'lists what a page offers from the first answer, and answers a map tool called before a tab is paired with the code and the links', async () => {
    const { session, notices, listed, called, send } = await program();
    expect(await listed(), 'the connect tool the page\'s prompt names, then the page\'s tools').toEqual([CONNECT_TOOL, ...OFFER.tools.map((tool) => tool.name)]);
    expect(await listed()).toEqual(OFFERED);
    const how = await called(CONNECT_TOOL);
    expect(how).toMatchObject({ isError: false, text: expect.stringContaining(session.code()) });
    const links = how.text.split('\n').map((line) => line.trim()).filter((line) => line.startsWith('https://'));
    expect(links, 'one pairing link for each of the product\'s sites').toEqual(Object.values(DEPLOY_TARGETS).map((target) => pairingLink(target.canonicalOrigin, session.code())));
    expect(links.map((link) => readPairingFragment(link.slice(link.indexOf('#')))), 'each read by the page as the code').toEqual(links.map(() => session.code()));

    // A host that goes straight to a map tool is told what the connect tool says, as a result it can act on.
    const early = await send('tools/call', { name: 'place_object', arguments: { x: 1 } });
    expect(early.error, 'never a protocol failure').toBeUndefined();
    const told = (early.result!.content as { text: string }[])[0]!.text;
    expect(early.result!.isError).toBe(true);
    expect(told).toContain(session.code());
    for (const link of links) expect(told).toContain(link);

    // The readings are listed too; one read before a tab is paired says why it has no text.
    expect(((await send('resources/list')).result!.resources as { uri: string }[]).map((resource) => resource.uri)).toEqual([READING.uri]);
    expect((await send('resources/read', { uri: READING.uri })).error!.message).toContain(CONNECT_TOOL);
    expect(notices).toEqual([]);
  });

  spec('ASST-112', 'passes a call to the paired tab by name for a host that read the list once, and gives a host that reads again the tab\'s own list', async () => {
    const { session, secret, notices, listed, send } = await program();
    expect(await listed(), 'the one reading of the list, before the user pairs').toEqual(OFFERED);
    const tab = await page(session, secret);
    expect(notices, 'a host that listens is still told').toEqual(['notifications/tools/list_changed', 'notifications/resources/list_changed']);

    // The call goes to the tab as it is: its list is not read first.
    const calling = send('tools/call', { name: 'place_object', arguments: { x: 3 } });
    const call = (await tab.poll()).asks[0]!;
    expect(call).toMatchObject({ op: 'call', name: 'place_object', input: { x: 3 } });
    await tab.answer(call.id, { answer: { content: 'Placed.', isError: false, image: 'data:image/png;base64,AAAA' } });
    expect((await calling).result).toEqual({ content: [{ type: 'text', text: 'Placed.' }, { type: 'image', mimeType: 'image/png', data: 'AAAA' }], isError: false });

    // A name the tab does not know is the tab's to refuse, in its own words.
    const unknown = send('tools/call', { name: 'no_such_tool', arguments: {} });
    const passed = (await tab.poll()).asks[0]!;
    expect(passed).toMatchObject({ op: 'call', name: 'no_such_tool' });
    await tab.answer(passed.id, { answer: { content: 'No tool is called no_such_tool.', isError: true } });
    expect((await unknown).result).toEqual({ content: [{ type: 'text', text: 'No tool is called no_such_tool.' }], isError: true });

    // A host that reads the list again is given the tab's own, and the tab's readings.
    const listing = listed();
    const asked = await tab.poll();
    expect(asked.asks).toEqual([{ id: expect.any(Number) as number, op: 'tools' }]);
    await tab.answer(asked.asks[0]!.id, { tools: [TOOL] });
    expect(await listing).toEqual(['live_connect', 'place_object']);
    const reading = send('resources/list');
    await tab.answer((await tab.poll()).asks[0]!.id, { resources: [{ uri: 'petitmaker://map', name: 'Map', description: 'The open map.', mimeType: 'text/plain' }] });
    expect(((await reading).result!.resources as { uri: string }[]).map((resource) => resource.uri)).toEqual(['petitmaker://map']);
  });

  spec('ASST-111', 'gives the one bare refusal to a session or a proof of the right length and other bytes', async () => {
    const { session, secret } = await program();
    const tab = await page(session, secret);
    // Thirty-two characters as a session's name has, each of more than one byte.
    expect((await post(session, LIVE_PATHS.poll, { session: 'é'.repeat(32), seen: 0 })).status).toBe(403);
    const offered = json(await post(session, LIVE_PATHS.pair, { wire: LIVE_WIRE, nonce: 'cd'.repeat(16) }));
    expect((await post(session, LIVE_PATHS.open, { nonce: offered.nonce, proof: 'é'.repeat(64), page: { version: 'test' } })).status).toBe(403);
    const held = tab.poll();
    await vi.advanceTimersByTimeAsync(POLL_HOLD_MS);
    expect((await held).status, 'the paired tab is untouched').toBe(200);
  });

  spec('ASST-113', 'tells the tab only of a withdrawn call it had heard of, and reads the tab\'s answer as the tab\'s alone', async () => {
    const { session, secret, receive, nextId, send } = await program();
    const tab = await page(session, secret);
    // Withdrawn before any poll carried it: the tab never hears of the call, in an ask or as withdrawn.
    const early = nextId();
    const unheard = receive({ id: early, method: 'tools/call', params: { name: 'place_object', arguments: {} } });
    await receive({ method: 'notifications/cancelled', params: { requestId: early } });
    expect(await unheard).toBeUndefined();
    const polled = tab.poll();
    await vi.advanceTimersByTimeAsync(POLL_HOLD_MS);
    expect(await polled).toMatchObject({ status: 200, asks: [], withdrawn: [] });

    // An answer shaped as the program's own word for a lost call is an answer the program cannot read.
    const calling = send('tools/call', { name: 'place_object', arguments: {} });
    const call = (await tab.poll()).asks[0]!;
    await tab.answer(call.id, { lost: 5 } as unknown as LiveResult);
    expect((await calling).result).toEqual({ content: [{ type: 'text', text: expect.stringContaining('cannot read') as string }], isError: true });
  });

  spec('ASST-113', 'sends an ask again when its delivery was lost, and runs none twice', async () => {
    const { session, secret, send } = await program();
    const tab = await page(session, secret);
    void send('tools/list');
    const lost = await post(session, LIVE_PATHS.poll, { session: json(tab.opened).session, seen: 0 });
    expect(json(lost).asks).toHaveLength(1);
    expect((await tab.poll()).asks, 'the page never heard of it, so it is sent again').toEqual([{ id: 1, op: 'tools' }]);
    await tab.answer(1, { tools: [] });
  });

  spec('ASST-113', 'answers the calls a tab held when it goes silent, when it ends the connection and when it never answers', async () => {
    const { session, secret, called, listed, notices } = await program();

    let tab = await page(session, secret);
    let calling = called('place_object');
    await tab.poll();
    await vi.advanceTimersByTimeAsync(PAGE_AWAY_MS);
    expect(await calling, 'a tab that stopped polling').toMatchObject({ isError: true, text: expect.stringContaining('stopped answering') });
    expect(session.handle.current()).toBeUndefined();
    expect(await listed(), 'what a page offers stands again').toEqual(OFFERED);
    expect((await tab.poll()), 'the tab is told its session ended').toMatchObject({ status: 410, ended: 'ended' });
    expect(notices.filter((method) => method.includes('tools'))).toHaveLength(2);

    tab = await page(session, secret);
    calling = called('place_object');
    await tab.poll();
    await tab.end();
    expect(await calling, 'a connection ended in the tab').toMatchObject({ isError: true, text: expect.stringContaining('ended in') });

    tab = await page(session, secret);
    calling = called('place_object');
    // The tab keeps polling for ten minutes and never answers the call.
    let withdrawn: number[] = [];
    for (let poll = 0; poll < 26; poll++) {
      const held = tab.poll();
      await vi.advanceTimersByTimeAsync(POLL_HOLD_MS);
      ({ withdrawn } = await held);
    }
    expect(await calling, 'a call the user never answered').toMatchObject({ isError: true, text: expect.stringContaining('gave no answer') });
    expect(withdrawn, 'the tab is told the call was withdrawn').toHaveLength(1);
    expect(session.handle.current()).toBeDefined();
  });

  spec('ASST-113', 'withdraws a call its client cancelled and sends no answer for it', async () => {
    const { session, secret, receive, nextId } = await program();
    const tab = await page(session, secret);
    const id = nextId();
    const calling = receive({ id, method: 'tools/call', params: { name: 'place_object', arguments: {} } });
    const call = (await tab.poll()).asks[0]!;
    await receive({ method: 'notifications/cancelled', params: { requestId: id } });
    expect(await calling).toBeUndefined();
    expect((await tab.poll()).withdrawn).toEqual([call.id]);
  });

  spec('ASST-111', 'gives way to the page that pairs next, and tells the first it was replaced', async () => {
    const { session, secret, called } = await program();
    const first = await page(session, secret);
    const calling = called('place_object');
    await first.poll();
    const second = await page(session, secret);
    expect(await calling).toMatchObject({ isError: true });
    expect(await first.poll()).toMatchObject({ status: 410, ended: 'replaced' });
    const held = second.poll();
    await vi.advanceTimersByTimeAsync(POLL_HOLD_MS);
    expect((await held).status).toBe(200);
  });

  spec('ASST-115', 'names the connected tab by a handle for a client without a handshake, and tells its subscription of each change', async () => {
    const { session, secret, receive, lines, nextId } = await program(false, false);
    const META = { 'io.modelcontextprotocol/protocolVersion': STATELESS_VERSION, 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'Test Host' } };
    const ask = async (method: string, params: Record<string, unknown> = {}): Promise<ProgramReply> =>
      JSON.parse((await receive({ id: nextId(), method, params: { ...params, _meta: META } }))!) as ProgramReply;
    const text = (reply: ProgramReply): string => (reply.result!.content as { text: string }[]).map((part) => part.text).join('\n');

    expect(await receive({ id: 'listen', method: 'subscriptions/listen', params: { _meta: META, notifications: { toolsListChanged: true, resourcesListChanged: true } } })).toBeUndefined();
    expect(text(await ask('tools/call', { name: 'live_connect' })), 'no tab, so no handle').not.toMatch(/tab-[0-9a-f]{16}/);
    const tab = await page(session, secret);
    expect(json(tab.opened).agent, 'the client named itself in its requests').toBe('Test Host');
    const told = lines.map((line) => JSON.parse(line) as { method: string; params: { _meta: Record<string, unknown>; notifications?: unknown } });
    expect(told.map((notice) => [notice.method, notice.params._meta['io.modelcontextprotocol/subscriptionId']])).toEqual([
      ['notifications/subscriptions/acknowledged', 'listen'], ['notifications/tools/list_changed', 'listen'], ['notifications/resources/list_changed', 'listen'],
    ]);
    expect(told[0]!.params.notifications).toEqual({ toolsListChanged: true, resourcesListChanged: true });

    const handle = /tab-[0-9a-f]{16}/.exec(text(await ask('tools/call', { name: 'live_connect' })))![0];
    expect(handle).not.toBe(json(tab.opened).session);
    const listing = ask('tools/list');
    await tab.answer((await tab.poll()).asks[0]!.id, { tools: [TOOL] });
    const tools = (await listing).result!.tools as { name: string; inputSchema: { required?: string[] } }[];
    expect(tools.map((tool) => [tool.name, tool.inputSchema.required?.includes('handle') === true])).toEqual([['live_connect', false], ['place_object', true]]);

    // A call under the handle reaches the tab without it; one under another handle never leaves the program.
    const calling = ask('tools/call', { name: 'place_object', arguments: { x: 3, handle } });
    const call = (await tab.poll()).asks[0]!;
    expect(call).toMatchObject({ op: 'call', input: { x: 3 } });
    expect('handle' in (call as { input: object }).input).toBe(false);
    await tab.answer(call.id, { answer: { content: 'Placed.', isError: false } });
    expect((await calling).result).toMatchObject({ resultType: 'complete', isError: false });
    const stale = ask('tools/call', { name: 'place_object', arguments: { x: 3, handle: 'tab-0000000000000000' } });
    expect((await stale).result).toMatchObject({ isError: true });

    // The subscription ends where its request is cancelled.
    await receive({ method: 'notifications/cancelled', params: { requestId: 'listen' } });
    lines.length = 0;
    await tab.end();
    expect(lines).toEqual([]);
  });

  it('listens on the loopback address alone and serves a page\'s request there', async () => {
    vi.useRealTimers();
    const { session } = await program();
    const server = await listenLive(session);
    try {
      const at = server.address() as { address: string; port: number };
      expect(at.address).toBe('127.0.0.1');
      expect(readPairingCode(session.code())!.port).toBe(at.port);
      const ask = (origin: string) => fetch(`http://127.0.0.1:${at.port}${LIVE_PATHS.pair}`, { method: 'POST', headers: { Origin: origin }, body: JSON.stringify({ wire: LIVE_WIRE, nonce: 'ab'.repeat(16) }) });
      const answered = await ask(SITE);
      expect([answered.status, answered.headers.get('access-control-allow-origin')]).toEqual([200, SITE]);
      expect((await ask('https://petitmaker.example')).status).toBe(403);

      // A request it does not admit is refused on its headers: no body is waited for, and the session is not asked.
      const asked = vi.spyOn(session, 'answer');
      const refused = await new Promise<number>((resolve, reject) => {
        const unfinished = request({ host: '127.0.0.1', port: at.port, path: LIVE_PATHS.answer, method: 'POST', headers: { Origin: 'https://petitmaker.example', 'Content-Length': 1_000_000 } });
        unfinished.on('response', (res) => { resolve(res.statusCode ?? 0); unfinished.destroy(); });
        unfinished.on('error', reject);
        unfinished.write('{"id":');
      });
      expect(refused).toBe(403);
      expect(asked).not.toHaveBeenCalled();
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });
});
