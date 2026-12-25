/**
 * The local MCP program's live mode in process, as the other end of a test: the live session with its
 * protocol side, which an agent host's requests are sent to, without a socket.
 */
import { createHmac } from 'node:crypto';

import { createLiveSession, type LiveHttpReply } from '../../../../scripts/mcp/live.mts';
import { createMcpServer, PROTOCOL_VERSIONS } from '../../../../scripts/mcp/server-core.mts';
import { LIVE_PATHS, LIVE_WIRE, proofText, readPairingCode, type LiveAsk, type LiveResult } from '../../../agent/exec/live-wire';
import type { PageOffer } from '../../../agent/exec/tool-host';

/** The port the scripted program says it listens on, and the bytes its secret is drawn from. */
export const PROGRAM_PORT = 49_200;
export const PROGRAM_BYTES = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);

export type LiveSession = ReturnType<typeof createLiveSession>;
export interface ProgramReply { id?: number; result?: Record<string, unknown>; error?: { code: number; message: string } }

/** A live session with its protocol side, after the handshake as the agent host `Test Host` unless `handshake` is off. */
export async function liveProgram(opts: { dev?: boolean; handshake?: boolean; offer: PageOffer; dirs?: readonly string[] }) {
  let agent = '';
  const session = createLiveSession({
    dev: opts.dev === true, agent: () => agent, random: () => PROGRAM_BYTES, offer: opts.offer, ...(opts.dirs ? { dirs: opts.dirs } : {}),
  });
  session.listening(PROGRAM_PORT);
  const notices: string[] = [];
  const lines: string[] = [];
  const server = createMcpServer({
    host: session.host, own: session.tools, instructions: session.instructions, handle: session.handle, absent: session.absent,
    forwards: true, unread: session.unread, watch: session.watch, named: (client) => { agent = client; },
    notify: (line) => { notices.push((JSON.parse(line) as { method: string }).method); lines.push(line); },
  });
  let id = 0;
  const receive = (message: Record<string, unknown>) => server.receive(JSON.stringify({ jsonrpc: '2.0', ...message }));
  const send = async (method: string, params?: Record<string, unknown>): Promise<ProgramReply> =>
    JSON.parse((await receive({ id: ++id, method, ...(params ? { params } : {}) }))!) as ProgramReply;
  if (opts.handshake !== false) await send('initialize', { protocolVersion: PROTOCOL_VERSIONS[0], capabilities: {}, clientInfo: { name: 'Test Host', version: '1' } });
  /** A call's answer: its text, whether it is an error, and the picture it carries as a data URL, where it carries one. */
  const called = async (name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean; image?: string }> => {
    const result = (await send('tools/call', { name, arguments: args })).result!;
    const parts = result.content as { type: string; text?: string; mimeType?: string; data?: string }[];
    const picture = parts.find((part) => part.type === 'image');
    return {
      text: parts.filter((part) => part.type === 'text').map((part) => part.text).join('\n'), isError: result.isError === true,
      ...(picture ? { image: `data:${picture.mimeType};base64,${picture.data}` } : {}),
    };
  };
  const listed = async (): Promise<string[]> => ((await send('tools/list')).result!.tools as { name: string }[]).map((tool) => tool.name);
  return { session, notices, lines, send, receive, called, listed, secret: readPairingCode(session.code())!.secret, nextId: () => ++id };
}

/** One request to the program as a browser page at `origin` sends it. */
export const postAs = (session: LiveSession, path: string, body: unknown, origin: string | null, host = `127.0.0.1:${PROGRAM_PORT}`): Promise<LiveHttpReply> =>
  session.answer({ method: 'POST', path, origin: origin ?? undefined, host, body: JSON.stringify(body) });
export const replyJson = (reply: LiveHttpReply): Record<string, unknown> => JSON.parse(reply.body || '{}') as Record<string, unknown>;

/** A scripted page at `origin`: it pairs with `secret` and then polls and answers by hand. */
export async function scriptedPage(session: LiveSession, secret: string, origin: string) {
  const hmac = (text: string): string => createHmac('sha256', secret).update(text).digest('hex');
  const nonce = 'ab'.repeat(16);
  const offered = replyJson(await postAs(session, LIVE_PATHS.pair, { wire: LIVE_WIRE, nonce }, origin));
  const opened = await postAs(session, LIVE_PATHS.open, { nonce: offered.nonce, proof: hmac(proofText('page', nonce, offered.nonce as string)), page: { version: 'test' } }, origin);
  const name = replyJson(opened).session as string;
  let seen = 0;
  return {
    opened,
    programProved: offered.proof === hmac(proofText('program', nonce, offered.nonce as string)),
    async poll(): Promise<{ status: number; asks: LiveAsk[]; withdrawn: number[]; ended?: string }> {
      const reply = await postAs(session, LIVE_PATHS.poll, { session: name, seen }, origin);
      const body = replyJson(reply) as { asks?: LiveAsk[]; withdrawn?: number[]; ended?: string };
      for (const ask of body.asks ?? []) seen = Math.max(seen, ask.id);
      return { status: reply.status, asks: body.asks ?? [], withdrawn: body.withdrawn ?? [], ...(body.ended ? { ended: body.ended } : {}) };
    },
    answer: (id: number, result: LiveResult) => postAs(session, LIVE_PATHS.answer, { session: name, id, result }, origin),
    end: () => postAs(session, LIVE_PATHS.end, { session: name }, origin),
  };
}
