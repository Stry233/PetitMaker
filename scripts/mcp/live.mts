/**
 * The live mode of the local MCP program: the agent host's calls are worked by the map open in the
 * user's PetitMaker tab. The program holds no map and no tool of the app's: it lists and calls what
 * the paired tab offers, so it always matches the site's version.
 *
 * The tab reaches the program, never the reverse (`src/agent/exec/live-wire.ts`): the program
 * listens on 127.0.0.1 alone, on a port the system picks, and answers a request only when it comes
 * from one of the product's own sites. It gives a session only to a page that proves it holds the
 * secret of the pairing code made at this start, after proving the same itself, and nothing but that
 * session's requests reach the agent host's calls. `createLiveSession` is that whole logic with no
 * socket in it; `listenLive` puts it on the port.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { isRecord } from '../../src/core/base/guards';
import { GAME_NAME } from '../../src/core/game/profile';
import { APP_NAME } from '../../src/i18n/terms/brand';
import { DEPLOY_TARGETS } from '../../src/platform/build/deploy-targets';
import {
  CONNECT_TOOL, LIVE_PATHS, LIVE_WIRE, PAGE_AWAY_MS, POLL_HOLD_MS, SECRET_CHARS, pairingCode, pairingLink, proofText, secretFrom,
  type GoneReply, type LiveAsk, type LiveResult, type OpenReply, type PairReply, type PollReply,
} from '../../src/agent/exec/live-wire';
import type { HostAnswer, HostResource, PageOffer, ToolHost } from '../../src/agent/exec/tool-host';
import type { HostTool } from '../../src/agent/tools';
import { MAX_IMPORT_BYTES } from '../../src/io/save/admission/limits';
import { liveFileTools, type FileCall } from './live-files.mts';
import type { OwnTool, SessionHandle } from './server-core.mts';

/** The sites whose pages the program answers: each deployment's own address and the address its releases are checked at. */
export const SITE_ORIGINS: readonly string[] = Object.values(DEPLOY_TARGETS).flatMap((target) => [target.canonicalOrigin, target.candidateOrigin]);
/** A page served from this machine, which is the app under development and admitted only where the program is started for it. */
const DEV_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
/** The program by the names a browser on this machine reaches it under; any other `Host` is a name pointed here from outside. */
const OWN_HOST = /^(127\.0\.0\.1|localhost)(:\d{1,5})?$/;

/** The file mode's tool that hands its map to the linked tab. */
const SEND_TOOL = 'session_send_to_tab';

/** The most a request's body may be, in bytes: an answer can carry a picture of the map, or a file as large as an import
 *  reads, written as text inside the answer's JSON. */
const LIVE_BODY_BYTES = 2 * MAX_IMPORT_BYTES;
/** How long a call waits for the tab's answer, the user's included, in ms. */
const CALL_WAIT_MS = 10 * 60_000;
/** How long a listing or a reading waits for the tab, in ms. */
const READ_WAIT_MS = 30_000;

const NOT_CONNECTED = `No ${APP_NAME} tab is connected to this server. Call ${CONNECT_TOOL} for the pairing code and what the user does with it.`;
const TAB_SILENT = `Not answered: the ${APP_NAME} tab stopped answering, most likely because it is in the background or the computer was asleep. The connection stands and goes on by itself once the tab answers again, with no new code. What this call may have changed is on the map in the tab. Tell the user, and call again once they are back in the tab.`;
const TAB_ENDED = `Not answered: the connection was ended in ${APP_NAME}. Tell the user; ${CONNECT_TOOL} gives the pairing code to connect again.`;
const TAB_REPLACED = `Not answered: another ${APP_NAME} tab was connected in this one's place. Read the tool list again and go on there if the user wants it.`;
/** How long a pairing the page opened waits for the page's proof, in ms, and how many may wait at once. */
const PAIRING_MS = 30_000;
const PAIRINGS_KEPT = 16;
const NO_ANSWER = `Not answered: ${APP_NAME} gave no answer in ${CALL_WAIT_MS / 60_000} minutes, most likely because the user has not answered a question about this call there. The call was withdrawn. Tell the user before calling again.`;
const WITHDRAWN = 'Cancelled.';
/** The most withdrawn calls kept for the tab to hear of. */
const WITHDRAWN_KEPT = 256;

interface LiveOptions {
  /** Whether a page served from this machine is answered too, for the app under development. */
  dev: boolean;
  /** The agent host's name for itself, as its handshake gave it. */
  agent(): string;
  /** What a page offers, listed while no tab is connected: an agent host may read the lists once, before the user
   *  has connected a tab, and never again. The program runs none of it. */
  offer: PageOffer;
  /** The secret's source, eight bytes a start. */
  random?: () => Uint8Array;
  /** The map of a file mode session run with this link (`file.mts`), as a map file, so a tool hands it to the tab; with
   *  it, the session carries only the link and its own tools, and its instructions speak of the link alone. */
  sessionMap?: () => { text: string; name: string } | { refusal: string };
  /** The directories the file tools read and write in, by their real paths (`live-files.mts:liveDirs`); none, and
   *  files pass only as text in the calls. */
  dirs?: readonly string[];
}

/** One request to the program's port, as the listener read it. */
export interface LiveHttpRequest {
  method: string;
  path: string;
  origin: string | undefined;
  host: string | undefined;
  body: string;
  /** Settles if the client goes before it is answered. */
  gone?: Promise<void>;
}
export interface LiveHttpReply { status: number; headers: Record<string, string>; body: string }

/** What became of an ask: what the tab answered, or the program's own words for why it did not. The tab's answer is
 *  kept apart, so nothing a page sends reads as the program's words. */
type Outcome = { got: LiveResult } | { lost: string };
interface Pending { settle(outcome: Outcome): void }
interface Paired {
  id: string;
  /** The pairing by the name a stateless client carries: never the session's own name, which stays between the tab and the program. */
  handle: string;
  /** The asks not yet answered, oldest first; a poll is sent those the tab has not received. */
  asks: LiveAsk[];
  /** The asks a poll's reply has carried to the tab and that are not yet answered. */
  carried: Set<number>;
  /** The calls withdrawn after the tab heard of them, whose answer has not come back, and whether one was added since
   *  the last poll's answer. */
  withdrawn: number[];
  news: boolean;
  pending: Map<number, Pending>;
  /** Releases the poll held open, where one is. */
  release?: () => void;
  away?: ReturnType<typeof setTimeout>;
  /** The tab has sent no poll for `PAGE_AWAY_MS`: frozen, asleep or closed without a word. Its calls are answered at
   *  once until it polls again, which it does on the same session; a closed tab's session stands until another page
   *  pairs or the program ends. */
  silent: boolean;
}

/** Whether two texts are the same bytes, in time that does not tell where they differ; texts of unequal byte length are not. */
function same(a: string, b: string): boolean {
  const one = Buffer.from(a), other = Buffer.from(b);
  return one.length === other.length && timingSafeEqual(one, other);
}
const nonceLike = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{16,64}$/.test(value);

function readTools(value: unknown): HostTool[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const tools = value.filter((tool): tool is HostTool => isRecord(tool) && typeof tool.name === 'string' && typeof tool.description === 'string' && isRecord(tool.parameters) && typeof tool.readOnly === 'boolean');
  return tools.length === value.length ? tools : undefined;
}

function readResources(value: unknown): HostResource[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const resources = value.filter((entry): entry is HostResource => isRecord(entry) && typeof entry.uri === 'string' && typeof entry.name === 'string' && typeof entry.description === 'string'
    && (entry.mimeType === 'text/plain' || entry.mimeType === 'text/markdown') && (entry.state === undefined || entry.state === true));
  return resources.length === value.length ? resources : undefined;
}

function readAnswer(value: unknown): HostAnswer | undefined {
  if (!isRecord(value) || typeof value.content !== 'string' || typeof value.isError !== 'boolean') return undefined;
  return { content: value.content, isError: value.isError, ...(typeof value.image === 'string' ? { image: value.image } : {}) };
}

/**
 * The live session: the pairing, the tab's polls and answers, and the host the protocol calls, which
 * forwards to the tab. One tab is paired at a time; its going, by its own word or by its silence,
 * answers every call it held and tells `watch`'s listeners that the lists changed.
 */
export function createLiveSession(opts: LiveOptions): {
  /** The code the user types, once the port is known. */
  code(): string;
  listening(port: number): void;
  /** Whether a request's first line and headers are ones the program answers, before any body is read. */
  admits(request: Pick<LiveHttpRequest, 'method' | 'path' | 'origin' | 'host'>): boolean;
  answer(request: LiveHttpRequest): Promise<LiveHttpReply>;
  host(): ToolHost;
  tools: OwnTool[];
  instructions: string;
  /** What a call is answered with while no tab is paired: that it did not run, and how to connect, as the connect
   *  tool says it. */
  absent(name: string): HostAnswer | undefined;
  /** Why a listed reading gave no text: no tab is paired to give it. */
  unread(): string | undefined;
  watch(listener: () => void): void;
  handle: SessionHandle;
  /** The program is ending: the tab's session ends and every call is answered. */
  close(): void;
} {
  const secret = secretFrom((opts.random ?? (() => randomBytes(8)))());
  if (secret.length !== SECRET_CHARS) throw new Error('the pairing secret needs eight random bytes');
  const proof = (text: string): string => createHmac('sha256', secret).update(text).digest('hex');
  let port = 0;
  let paired: Paired | undefined;
  /** The session before this one, where another page's pairing took its place: its page is told so once it asks. */
  let replaced: string | undefined;
  /** The pairings opened and not yet proven, by the nonce this program gave each. */
  const pairings = new Map<string, { page: string; until: number }>();
  let minted = 0;
  const listeners: (() => void)[] = [];
  const changed = (): void => { for (const listener of listeners) listener(); };

  const admitted = (origin: string | undefined): origin is string => origin !== undefined
    && (SITE_ORIGINS.includes(origin) || (opts.dev && DEV_ORIGIN.test(origin)));

  /** The sessions this start gave and ended, newest last, so a page that still names one is told it ended. */
  const former: string[] = [];
  const formerSession = (id: string): boolean => former.some((ended) => same(ended, id));

  function end(session: Paired, words: string): void {
    if (paired !== session) return;
    paired = undefined;
    former.push(session.id);
    if (former.length > PAIRINGS_KEPT) former.shift();
    clearTimeout(session.away);
    session.release?.();
    for (const pending of [...session.pending.values()]) pending.settle({ lost: words });
    session.pending.clear();
    changed();
  }

  /** Starts the wait for the tab's next poll; a tab silent past it answers nothing until it polls again. */
  function expectPoll(session: Paired): void {
    clearTimeout(session.away);
    session.away = setTimeout(() => {
      if (paired !== session) return;
      session.silent = true;
      session.release?.();
      for (const pending of [...session.pending.values()]) pending.settle({ lost: TAB_SILENT });
      changed();
    }, PAGE_AWAY_MS);
  }

  /** Puts one ask to the tab and waits for its result: what the tab answered, or the words for why it did not. */
  function put(make: (id: number) => LiveAsk, waitMs: number, signal?: AbortSignal): Promise<Outcome> {
    const session = paired;
    if (!session) return Promise.resolve({ lost: NOT_CONNECTED });
    if (session.silent) return Promise.resolve({ lost: TAB_SILENT });
    if (signal?.aborted) return Promise.resolve({ lost: WITHDRAWN });
    return new Promise((resolve) => {
      const id = ++minted;
      const withdraw = (words: string): void => {
        // The tab is told only of an ask it heard of: one never carried is taken off the list and answers nothing.
        if (session.carried.has(id)) {
          session.withdrawn.push(id);
          if (session.withdrawn.length > WITHDRAWN_KEPT) session.withdrawn.shift();
          session.news = true;
        }
        settle({ lost: words });
        session.release?.();
      };
      const onAbort = (): void => withdraw(WITHDRAWN);
      const timer = setTimeout(() => withdraw(NO_ANSWER), waitMs);
      const settle = (outcome: Outcome): void => {
        if (!session.pending.delete(id)) return;
        session.carried.delete(id);
        session.asks = session.asks.filter((ask) => ask.id !== id);
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(outcome);
      };
      session.pending.set(id, { settle });
      signal?.addEventListener('abort', onAbort, { once: true });
      session.asks.push(make(id));
      session.release?.();
    });
  }

  /** A call's outcome as its caller is answered, with the file the tab handed out beside it. */
  function answered(outcome: Outcome): { answer: HostAnswer; file?: string } {
    if ('lost' in outcome) return { answer: { content: outcome.lost, isError: true } };
    const result = outcome.got;
    if ('failed' in result) return { answer: { content: String(result.failed).slice(0, 2_000), isError: true } };
    const answer = 'answer' in result ? readAnswer(result.answer) : undefined;
    if (!answer) return { answer: { content: `Not answered: ${APP_NAME} sent an answer this server cannot read.`, isError: true } };
    return { answer, ...('file' in result && typeof result.file === 'string' ? { file: result.file } : {}) };
  }

  /** The tail of the calls that carry a file, which go to the tab one at a time: the page holds one file each way. */
  let fileTurn: Promise<unknown> = Promise.resolve();
  const fileCall: FileCall = (input, file) => {
    // The page's app action, which runs the file command as a step of the agent's job.
    const turn = fileTurn.then(async () => answered(await put((id) => ({ id, op: 'call', name: 'run_app_action', input, file }), CALL_WAIT_MS)));
    fileTurn = turn.catch(() => undefined);
    return turn;
  };

  /** What the tab answered an ask with, or undefined where the program has only its own words for it. */
  const got = (outcome: Outcome): LiveResult | undefined => ('got' in outcome ? outcome.got : undefined);
  const host: ToolHost = {
    // The connected tab's own list is the list; with no tab, or one that did not answer, what a page offers stands.
    async tools() {
      if (!paired) return opts.offer.tools;
      const result = got(await put((id) => ({ id, op: 'tools' }), READ_WAIT_MS));
      return (result && 'tools' in result ? readTools(result.tools) : undefined) ?? opts.offer.tools;
    },
    async call(name, input, signal) {
      return answered(await put((id) => ({ id, op: 'call', name, input }), CALL_WAIT_MS, signal)).answer;
    },
    async resources() {
      if (!paired) return opts.offer.resources;
      const result = got(await put((id) => ({ id, op: 'resources' }), READ_WAIT_MS));
      return (result && 'resources' in result ? readResources(result.resources) : undefined) ?? opts.offer.resources;
    },
    async read(uri) {
      const result = got(await put((id) => ({ id, op: 'read', uri }), READ_WAIT_MS));
      return result && 'text' in result && typeof result.text === 'string' ? result.text : undefined;
    },
  };

  const cors = (origin: string): Record<string, string> => ({ 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Cache-Control': 'no-store' });
  const reply = (status: number, origin: string, body: unknown = {}): LiveHttpReply => ({ status, headers: { ...cors(origin), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  /** A request this program does not answer: nothing in it says why, or that a program is here for another site. */
  const REFUSED: LiveHttpReply = { status: 403, headers: { 'Cache-Control': 'no-store' }, body: '' };

  /** Whether a request is one this program answers at all, judged from its first line and headers alone: one of its
   *  own addresses, asked for with POST or as a preflight, by an admitted origin, under one of this machine's own
   *  names. The listener asks this before it takes a body in, and `answer` asks it again. */
  function admits(request: Pick<LiveHttpRequest, 'method' | 'path' | 'origin' | 'host'>): boolean {
    const known = (Object.values(LIVE_PATHS) as string[]).includes(request.path.split('?')[0]!);
    return known && admitted(request.origin) && OWN_HOST.test(request.host ?? '') && (request.method === 'POST' || request.method === 'OPTIONS');
  }

  async function answer(request: LiveHttpRequest): Promise<LiveHttpReply> {
    if (!admits(request)) return REFUSED;
    const path = request.path.split('?')[0]!;
    const origin = request.origin!;
    if (request.method === 'OPTIONS') {
      return {
        status: 204, body: '',
        headers: { ...cors(origin), 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Private-Network': 'true', 'Access-Control-Max-Age': '600' },
      };
    }
    let body: unknown;
    try { body = JSON.parse(request.body); } catch { body = undefined; }
    if (!isRecord(body)) return reply(403, origin);

    if (path === LIVE_PATHS.pair) {
      if (body.wire !== LIVE_WIRE) return reply(426, origin);
      if (!nonceLike(body.nonce)) return reply(403, origin);
      const now = Date.now();
      for (const [nonce, pairing] of pairings) if (pairing.until < now || pairings.size >= PAIRINGS_KEPT) pairings.delete(nonce);
      const nonce = randomBytes(16).toString('hex');
      pairings.set(nonce, { page: body.nonce, until: now + PAIRING_MS });
      // The program proves first: a page reads here whether this is the program its code came from.
      return reply(200, origin, { nonce, proof: proof(proofText('program', body.nonce, nonce)) } satisfies PairReply);
    }
    if (path === LIVE_PATHS.open) {
      const pairing = typeof body.nonce === 'string' ? pairings.get(body.nonce) : undefined;
      if (typeof body.nonce === 'string') pairings.delete(body.nonce);
      const due = pairing && pairing.until >= Date.now() ? proof(proofText('page', pairing.page, body.nonce as string)) : undefined;
      // The same refusal for a pairing that is none, one that ran out and a proof made with another code.
      if (due === undefined || typeof body.proof !== 'string' || !same(body.proof, due)) return reply(403, origin);
      // The page that holds the code now is the one the user means: a tab paired before gives way to it.
      if (paired) { replaced = paired.id; end(paired, TAB_REPLACED); }
      const session: Paired = { id: randomBytes(16).toString('hex'), handle: `tab-${randomBytes(8).toString('hex')}`, asks: [], carried: new Set(), withdrawn: [], news: false, pending: new Map(), silent: false };
      paired = session;
      expectPoll(session);
      changed();
      return reply(200, origin, { session: session.id, agent: opts.agent() } satisfies OpenReply);
    }

    const session = paired;
    if (!session || typeof body.session !== 'string' || !same(body.session, session.id)) {
      // A request that names no session this start gave is not answered at all.
      if (typeof body.session !== 'string' || !formerSession(body.session)) return reply(403, origin);
      return reply(410, origin, { ended: body.session === replaced ? 'replaced' : 'ended' } satisfies GoneReply);
    }

    if (path === LIVE_PATHS.end) {
      end(session, TAB_ENDED);
      return reply(200, origin);
    }
    if (path === LIVE_PATHS.answer) {
      const { id, result } = body;
      if (typeof id === 'number' && isRecord(result)) session.pending.get(id)?.settle({ got: result as LiveResult });
      session.withdrawn = session.withdrawn.filter((withdrawn) => withdrawn !== id);
      return reply(200, origin);
    }
    // A poll: answered at once with what the tab has not received, else held until there is something, the hold runs
    // out or the tab goes. An ask stays listed until it is answered, so one whose delivery was lost is sent again.
    const seen = typeof body.seen === 'number' ? body.seen : 0;
    const due = (): LiveAsk[] => session.asks.filter((ask) => ask.id > seen);
    session.release?.();
    clearTimeout(session.away);
    if (session.silent) {
      session.silent = false;
      changed();
    }
    if (due().length === 0 && !session.news) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, POLL_HOLD_MS);
        const release = (): void => { clearTimeout(timer); if (session.release === release) session.release = undefined; resolve(); };
        session.release = release;
        void request.gone?.then(release);
      });
    }
    if (paired !== session) return reply(410, origin, { ended: session.id === replaced ? 'replaced' : 'ended' } satisfies GoneReply);
    expectPoll(session);
    session.news = false;
    const asks = due();
    for (const ask of asks) session.carried.add(ask.id);
    return reply(200, origin, { asks, withdrawn: [...session.withdrawn] } satisfies PollReply);
  }

  /** Each of the product's sites by the address that opens it with the code in its pairing step. */
  const links = (code: string): string[] => Object.values(DEPLOY_TARGETS).map((target) => pairingLink(target.canonicalOrigin, code));
  const howTo = (): string => {
    const code = pairingCode(port, secret);
    return [
      `No ${APP_NAME} tab is connected to this server yet. Show the user this pairing code and these links, each on its own line, to use on this computer:`,
      `   Pairing code: ${code}`,
      ...links(code).map((link) => `   ${link}`),
      `A link opens ${APP_NAME} with the code already filled in, in the assistant's panel; the user opens whichever site they use, checks that the map there is the one to work on and presses Connect. Nothing connects until they press it.`,
      ...(opts.dev ? [`This server was started for the app under development too: a page served from this computer takes the code the same way, as ${pairingLink('<its address>', code)}.`] : []),
      `Without a link: the user opens ${APP_NAME} in a browser, chooses the action that connects an external agent in the assistant's panel (on the card that asks for a provider, or the last item of the provider list in the panel's settings) and types the code.`,
      `The code and the links are for this run of the server only. The other tools in this server's list work on the map in that tab: call them once the user has connected it, with no need to read the list again. ${CONNECT_TOOL} says whether a tab is connected.`,
    ].join('\n');
  };

  const fileTools = liveFileTools(opts.dirs ?? [], fileCall);
  const sessionMap = opts.sessionMap;
  if (sessionMap) {
    fileTools.push({
      name: SEND_TOOL,
      description: `Store the map in hand in this session in the connected ${APP_NAME} tab's map library as a new map, beside the map open there, which stays as it is; the user opens it from the library. It goes as the map file session_save_map writes, read as the app's Import map reads one and refused as it would refuse it. The user may be asked to approve it in the tab. It changes nothing on the map in hand and writes no file.`,
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      readOnly: false,
      run: async () => {
        const file = sessionMap();
        if ('refusal' in file) return { content: `Nothing was stored. ${file.refusal}`, isError: true };
        return (await fileCall({ id: 'files.import_map', name: file.name }, { text: file.text })).answer;
      },
    });
  }
  const tools: OwnTool[] = [{
    name: CONNECT_TOOL,
    description: `Say whether a ${APP_NAME} tab is connected to this server, and how to connect one: it gives the pairing code the user types in ${APP_NAME} and a link that opens ${APP_NAME} with the code filled in. Call it first, and whenever another tool answers that no tab is connected. It reads and changes nothing on the map.`,
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    readOnly: true,
    run: async () => ({
      isError: false,
      content: paired?.silent
        ? `A ${APP_NAME} tab is connected but has stopped answering, most likely because it is in the background or the computer was asleep; the connection goes on by itself once it answers again. If the user closed that tab, they connect another the same way:\n${howTo()}`
        : paired
        ? sessionMap
          ? `A ${APP_NAME} tab is connected. ${fileTools.map((tool) => tool.name).join(', ')} work with it now, each as a step of a job in the tab the user can stop.`
          : `A ${APP_NAME} tab is connected. The tools and resources in this server's lists work on its map now; your work shows in the tab as a job the user can stop or take back.`
        : howTo(),
    }),
  }, ...fileTools];

  const linkInstructions = [
    `This server also links to the user's ${APP_NAME} browser tab. Call ${CONNECT_TOOL} for the pairing code and the links to show the user, who connects there. Once a tab is connected, ${SEND_TOOL} stores the map in hand in the tab's map library as a new map, and ${fileTools.filter((tool) => tool.name !== SEND_TOOL).map((tool) => tool.name).join(', ')} move the app's own map files, Share Images and blueprint files between the tab and you. Each is a step of a job in the tab: the user may be asked there to approve it, a file goes out only once the user accepts the export notice, and one that comes in lands in the browser's library beside what is open. A path names a file inside ${(opts.dirs ?? []).join(', ')}, or a file passes in the call.`,
  ].join('\n');
  const instructions = sessionMap ? linkInstructions : [
    `${APP_NAME} plans maps for the game ${GAME_NAME}. This server works on the map open in the user's ${APP_NAME} browser tab, with the ${APP_NAME} assistant's own tools: every edit is judged by the game's building rules, and one they refuse comes back as an error that says why. The server holds no map itself.`,
    `The tools and resources are listed from the start and work once a tab is connected. Call ${CONNECT_TOOL} first: it gives the pairing code and the links to show the user, where a link opens ${APP_NAME} with the code filled in and the user connects there. Until then every other tool answers with the same code and links and runs nothing. The connected tab's own lists then stand in place of these, and a call is passed to the tab by name whichever list you read.`,
    'Your work shows in the tab as a job. The user may be asked there to approve an edit, and the call waits for their answer; they may decline it, stop the work or take it back. An answer that says a call was declined or the work was stopped means what it says: tell the user and ask before you go on.',
    `${fileTools.map((tool) => tool.name).join(', ')} move the app's own map files, Share Images and blueprint files between the tab and you, as steps of the same job: a file goes out only once the user accepts the export notice in the tab, and one that comes in lands in the browser's library beside what is open. ${(opts.dirs ?? []).length > 0 ? `A path names a file inside ${(opts.dirs ?? []).join(', ')}, or a file passes as text.` : 'A file passes as text: this server was started with no --dir, so it names no file on disk.'}`,
    'The resources are what the assistant itself reads: the map in hand, the catalogue with every item id, the rules and the traits, the skills, and the script kit, which to read before the first run_script.',
  ].join('\n');

  return {
    code: () => pairingCode(port, secret),
    listening(at) { port = at; },
    admits,
    answer,
    host: () => host,
    tools,
    instructions,
    absent: (name) => (paired || name === CONNECT_TOOL ? undefined : { content: `Not run: ${howTo()}`, isError: true }),
    unread: () => (paired ? undefined : NOT_CONNECTED),
    watch(listener) { listeners.push(listener); },
    handle: {
      current: () => paired?.handle,
      description: `The handle of the connected ${APP_NAME} tab, as ${CONNECT_TOOL} gives it once a tab is connected.`,
      says: (current) => `The connected tab's handle is ${current}: pass it as "handle" to every other tool.`,
      stale: `Not run: no connected tab has that handle. The connection it named has ended, another tab took its place, or none was named. Call ${CONNECT_TOOL} for the handle that stands.`,
      rule: `Every tool but ${CONNECT_TOOL} and the file tools (${fileTools.map((tool) => tool.name).join(', ')}) takes "handle", which names the connected tab: ${CONNECT_TOOL} gives it once a tab is connected, and each connection has a new one. The map's reading is listed under it.`,
    },
    close() { if (paired) end(paired, TAB_ENDED); },
  };
}

/**
 * Puts a live session on a port of 127.0.0.1 that the system picks, and tells the session which.
 * A request the session does not admit by its first line and headers is refused before any of its
 * body is taken in, and its connection is closed. An admitted body past the size bound is cut off
 * unanswered; nothing is served but the session's answers.
 */
export function listenLive(session: Pick<ReturnType<typeof createLiveSession>, 'admits' | 'answer' | 'listening'>): Promise<Server> {
  const server = createServer((req, res) => {
    const header = (name: string): string | undefined => { const value = req.headers[name]; return typeof value === 'string' ? value : undefined; };
    const asked = { method: req.method ?? '', path: req.url ?? '', origin: header('origin'), host: header('host') };
    if (!session.admits(asked)) {
      // The refusal `answer` gives, with nothing read: no reason, no CORS header, and the sender's body left on the wire.
      res.writeHead(403, { 'Cache-Control': 'no-store', Connection: 'close' }).end(() => { req.destroy(); });
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    const gone = new Promise<void>((resolve) => { res.on('close', () => { if (!res.writableEnded) resolve(); }); });
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > LIVE_BODY_BYTES) req.destroy();
      else chunks.push(chunk);
    });
    req.on('error', () => {});
    req.on('end', () => {
      void session.answer({ ...asked, body: Buffer.concat(chunks).toString('utf8'), gone })
        .then((answered) => { res.writeHead(answered.status, answered.headers).end(answered.body); })
        .catch((err: unknown) => { console.error('[mcp] live request failed', err); res.writeHead(500).end(); });
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      session.listening((server.address() as AddressInfo).port);
      resolve(server);
    });
  });
}
