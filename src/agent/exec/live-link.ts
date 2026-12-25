/**
 * The page's end of the live connection to the local MCP program (`live-wire.ts`): the page's one
 * link, an external store a surface reads and calls, held by the module so it outlives the panel.
 * Off, it does nothing: no request leaves the page before `begin` is given a code, and a code is
 * kept in memory only for the pairing step a pairing link filled (`offer`) or until the proofs of
 * the one attempt it began are made, after which nothing holds its secret; so every connection is
 * begun by the user, with a code typed or handed over by a pairing link.
 *
 * The page checks that the program holds the code before it proves the same in return, and the
 * code's secret is sent to no one. Connected, the page polls the program, serves what it asks through
 * the runner's outside seat (`runner.ts:outside`), so every call is a step of a job in the panel, and
 * posts each answer. Of the program's words only the agent host's name reaches the user, as text from
 * outside.
 */
import { isRecord } from '../../core/base/guards';
import { createSignal } from '../../core/base/signal';
import { APP_VERSION } from '../../platform/build/build-info';
import { SUPPORTS_OUTSIDE_AGENT } from '../../platform/build/edition';
import { localReachStates } from '../../platform/remote/local-reach';
import { handFileIn, takeFileOut } from '../../editor/live/handed-file';
import { callerName } from './outside-seat';
import type { OutsideCaller } from './runner';
import {
  HOST_SETUP, LIVE_PATHS, LIVE_WIRE, PAGE_AWAY_MS, PAIRING_CODE_CHARS, groupPairingCode, liveAddress, proofText, readPairingCode,
  type AnswerRequest, type GoneReply, type LiveAsk, type LiveResult, type OpenReply, type OpenRequest, type PairReply, type PairRequest,
  type PollReply, type PollRequest, type SessionRequest,
} from './live-wire';

/**
 * Why a code began no connection. `absent`: no program answered where the code points. `wrong-code`: the text is no
 * code, or the program there does not hold it. `blocked`: the browser says this site may not reach the user's own
 * machine, which only some browsers can tell the page; elsewhere a blocked request reads as `absent`. `mismatch`: the
 * program is of a version this page does not speak with.
 */
type LinkFailure = 'absent' | 'wrong-code' | 'blocked' | 'mismatch';
/** How a connection ended without the user ending it: the program went or stopped answering, or the program paired
 *  with another page. The user's own ending leaves nothing to say and goes straight to off. */
type LinkEnding = 'gone' | 'replaced';

export type LinkState =
  | { phase: 'off' }
  /** A code is awaited; nothing has been asked of the user's machine. `offered` is a whole code a link handed the
   *  page, in the code's groups, which the step's field takes; the user begins with it or leaves it. */
  | { phase: 'waiting'; offered?: string }
  | { phase: 'connecting' }
  /** `agent` is the agent host's own name for itself, on one line and cut, or empty where it gave none: text from
   *  outside, to be shown in quotation marks. */
  | { phase: 'connected'; agent: string }
  | { phase: 'failed'; why: LinkFailure }
  | { phase: 'ended'; why: LinkEnding };

/** The pause before a failed request is tried again, in ms. */
const RETRY_MS = 1_000;
/** How many attempts in a row may find the program unreachable before the page reads it as gone: about
 *  `PAGE_AWAY_MS` of trying. Attempts are counted, not the clock, so minutes in which the page ran no code (a tab the
 *  browser froze, a computer asleep) count for nothing. */
const AWAY_TRIES = Math.ceil(PAGE_AWAY_MS / RETRY_MS);

const OFF: LinkState = { phase: 'off' };
let state: LinkState = OFF;
const published = createSignal();
const say = (next: LinkState): void => { state = next; published.emit(); };

/** What seats an outside caller: the page's runner, lent by its host while the panel holds it. */
type Seater = (name: string) => OutsideCaller;
let seater: Seater | null = null;

/** One attempt and the connection it becomes; a newer attempt or an end aborts it, and its late answers are dropped. */
interface Round {
  stop: AbortController;
  port: number;
  agent: string;
  request?: SessionRequest;
  /** The agent's seat at the runner lent now, taken at its first ask and again once another runner is lent. */
  seat?: { by: Seater; caller: OutsideCaller };
}
let round: Round | null = null;

const hex = (bytes: Uint8Array): string => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/** `text` signed with the code's secret, as the wire writes a proof. */
async function proof(secret: string, text: string): Promise<string> {
  const encode = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encode.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encode.encode(text))));
}

/** One POST to the program. The body is plain text, so the browser asks no preflight, and nothing of the page's
 *  (cookies, referrer, a cached answer) goes or comes with it. */
function post(port: number, path: string, body: unknown, signal?: AbortSignal, keepalive = false): Promise<Response> {
  return fetch(liveAddress(port, path), {
    method: 'POST', body: JSON.stringify(body), mode: 'cors', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
    ...(signal ? { signal } : {}), ...(keepalive ? { keepalive: true } : {}),
  });
}

/** Whether the browser says this site may not reach the user's machine, under any name it files that permission
 *  by. A browser with no such permission to ask about, or one that has not decided, says nothing. */
const reachDenied = async (): Promise<boolean> => (await localReachStates('loopback')).includes('denied');

function readAsk(value: unknown): LiveAsk | undefined {
  if (!isRecord(value) || typeof value.id !== 'number') return undefined;
  const { id, op } = value;
  if (op === 'tools' || op === 'resources') return { id, op };
  if (op === 'read' && typeof value.uri === 'string') return { id, op, uri: value.uri };
  if (op === 'call' && typeof value.name === 'string' && isRecord(value.input)) {
    const file = value.file === 'out' ? 'out' : isRecord(value.file) && typeof value.file.text === 'string' ? { text: value.file.text } : undefined;
    return { id, op, name: value.name, input: value.input, ...(file ? { file } : {}) };
  }
  return undefined;
}

/** The agent's seat at the runner lent now; undefined while none is. */
function seated(mine: Round): OutsideCaller | undefined {
  if (mine.seat && mine.seat.by !== seater) { mine.seat.caller.leave(); mine.seat = undefined; }
  if (!mine.seat && seater) mine.seat = { by: seater, caller: seater(mine.agent) };
  return mine.seat?.caller;
}

async function serve(mine: Round, ask: LiveAsk, signal: AbortSignal): Promise<LiveResult> {
  const caller = seated(mine);
  if (!caller) return { failed: 'PetitMaker\'s assistant is not open in the tab. Ask the user to open the assistant\'s panel there.' };
  try {
    if (ask.op === 'tools') return { tools: await caller.host.tools() };
    if (ask.op === 'resources') return { resources: await caller.host.resources() };
    if (ask.op === 'read') return { text: await caller.host.read(ask.uri) ?? null };
    if (!ask.file) return { answer: await caller.host.call(ask.name, ask.input, signal) };
    // A file crosses beside the call, so the job's record holds the call's words alone. The slots are emptied first and
    // after, so a file no command took stays with no later call.
    takeFileOut();
    handFileIn(ask.file === 'out' ? null : ask.file.text);
    try {
      const answer = await caller.host.call(ask.name, ask.input, signal);
      const file = ask.file === 'out' ? takeFileOut() : null;
      return { answer, ...(file !== null ? { file } : {}) };
    } finally {
      handFileIn(null);
    }
  } catch {
    // The wiring found no map to work on, the one thing a host's methods throw for.
    return { failed: 'PetitMaker has no map open to work on. Ask the user to open one.' };
  }
}

const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  const done = (): void => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
  const timer = setTimeout(done, ms);
  signal.addEventListener('abort', done, { once: true });
});

/** Polls until the connection ends, serving each ask as it comes; returns how it ended, or undefined once stopped. */
async function attend(mine: Round, request: SessionRequest): Promise<LinkEnding | undefined> {
  const { port, stop: { signal } } = mine;
  const asked = new Map<number, AbortController>();
  /** Posts one answer, again while the program cannot be reached and the connection stands. */
  const answer = async (id: number, result: LiveResult): Promise<void> => {
    const body: AnswerRequest = { ...request, id, result };
    for (let tries = 0; !signal.aborted && tries < AWAY_TRIES; tries++) {
      // Delivered where the program took it. One that no longer knows the session takes none, and the next poll says
      // so; any other refusal, like no answer at all, is tried again.
      const taken = await post(port, LIVE_PATHS.answer, body, signal).then((reply) => reply.ok || reply.status === 403 || reply.status === 410, () => false);
      if (taken) return;
      await pause(RETRY_MS, signal);
    }
  };
  let misses = 0;
  let seen = 0;
  try {
    while (!signal.aborted) {
      let reply: Response;
      try {
        reply = await post(port, LIVE_PATHS.poll, { ...request, seen } satisfies PollRequest, signal);
      } catch {
        if (signal.aborted) return undefined;
        if (++misses >= AWAY_TRIES) return 'gone';
        await pause(RETRY_MS, signal);
        continue;
      }
      const polled = await reply.json().catch(() => null) as Partial<PollReply & GoneReply> | null;
      // The program no longer knows the session: it gave it to another page, or ended it, or is another program.
      if (!reply.ok) return polled?.ended === 'replaced' ? 'replaced' : 'gone';
      // An answer that is no poll's reply is not the program heard: asked again after the pause, as a failed request is.
      if (!Array.isArray(polled?.asks)) {
        if (++misses >= AWAY_TRIES) return 'gone';
        await pause(RETRY_MS, signal);
        continue;
      }
      misses = 0;
      for (const id of Array.isArray(polled.withdrawn) ? polled.withdrawn : []) asked.get(id)?.abort();
      for (const raw of polled.asks) {
        const ask = readAsk(raw);
        if (!ask) {
          // An ask this page cannot read is passed and answered as failed, where it has a number to answer by: left
          // unanswered it would come back with every poll, and its caller would wait out the program's limit.
          const id = isRecord(raw) && typeof raw.id === 'number' ? raw.id : undefined;
          if (id !== undefined && id > seen) { seen = id; void answer(id, { failed: 'PetitMaker could not read this request. The page and the local program may be of different versions.' }); }
          continue;
        }
        if (ask.id <= seen) continue;
        seen = ask.id;
        const withdraw = new AbortController();
        asked.set(ask.id, withdraw);
        void serve(mine, ask, withdraw.signal).then((result) => answer(ask.id, result)).finally(() => { asked.delete(ask.id); });
      }
    }
    return undefined;
  } finally {
    for (const withdraw of asked.values()) withdraw.abort();
  }
}

/** Ends the round `mine` if it still stands: the agent's job is stopped and the store says `next`. */
function close(mine: Round, next: LinkState): void {
  if (round !== mine) return;
  round = null;
  mine.stop.abort();
  mine.seat?.caller.leave();
  removeEventListener('pagehide', leaving);
  say(next);
}

/** Tells the program the page is going, so the calls it holds are answered at once and not after its wait. */
function leaving(): void {
  if (round?.request) void post(round.port, LIVE_PATHS.end, round.request, undefined, true).catch(() => {});
}

/** The pairing: the program proves it holds the code, then the page does; the session the program then names. */
async function pair(mine: Round, secret: string): Promise<OpenReply | LinkFailure> {
  const { port, stop: { signal } } = mine;
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
  let reply: Response;
  try {
    reply = await post(port, LIVE_PATHS.pair, { wire: LIVE_WIRE, nonce } satisfies PairRequest, signal);
  } catch {
    return await reachDenied() ? 'blocked' : 'absent';
  }
  if (reply.status === 426) return 'mismatch';
  const offered = reply.ok ? await reply.json().catch(() => null) as Partial<PairReply> | null : null;
  // Whatever answered there is not the program that made this code: nothing more is said to it.
  if (!offered || typeof offered.nonce !== 'string' || offered.proof !== await proof(secret, proofText('program', nonce, offered.nonce))) return 'wrong-code';
  try {
    const mineProof = await proof(secret, proofText('page', nonce, offered.nonce));
    reply = await post(port, LIVE_PATHS.open, { nonce: offered.nonce, proof: mineProof, page: { version: APP_VERSION } } satisfies OpenRequest, signal);
  } catch {
    return 'absent';
  }
  const opened = reply.ok ? await reply.json().catch(() => null) as Partial<OpenReply> | null : null;
  if (!opened || typeof opened.session !== 'string') return 'wrong-code';
  return { session: opened.session, agent: typeof opened.agent === 'string' ? opened.agent : '' };
}

/** The connection a pairing made, served until it ends. The code's secret is not in reach here: `pair` has returned. */
async function connected(mine: Round, paired: OpenReply | LinkFailure): Promise<void> {
  if (round !== mine) return;
  if (typeof paired === 'string') { close(mine, { phase: 'failed', why: paired }); return; }
  mine.agent = callerName(paired.agent);
  mine.request = { session: paired.session };
  addEventListener('pagehide', leaving);
  say({ phase: 'connected', agent: mine.agent });
  const ending = await attend(mine, mine.request);
  if (ending) close(mine, { phase: 'ended', why: ending });
}

/**
 * The page's one live connection. It reaches nowhere before `begin` is given a code; `end` ends
 * whatever stands. A surface that shows a step for typing the code says so with `ask`.
 */
export const outsideLink = {
  get: (): LinkState => state,
  subscribe: (listener: () => void): (() => void) => published.subscribe(listener),
  /** How many characters a whole code has, its hyphens and spaces not counted. */
  codeChars: PAIRING_CODE_CHARS,
  /** What the prompt for the user's own agent names: the server, its configuration, the plain command and the tool. */
  setup: HOST_SETUP,
  /** `typed` as the field that takes a code shows it: grouped as a code is written. */
  grouped: groupPairingCode,
  /** Whether `typed` reads as a whole code, which is when a surface lets the user begin. */
  whole: (typed: string): boolean => readPairingCode(typed) !== undefined,
  /** A code is awaited: the state a surface's pairing step stands on. Nothing while a connection is being made or
   *  stands, or where the edition has no live connection. */
  awaitCode(): void {
    if (SUPPORTS_OUTSIDE_AGENT && !round) say({ phase: 'waiting' });
  },
  /** Hands the pairing step a whole code a link carried to the page: the step stands with the code in its field and
   *  nothing is asked of the user's machine. Nothing, and false, for text that is no whole code, while a connection is
   *  being made or stands, or where the edition has no live connection. */
  offer(code: string): boolean {
    if (!SUPPORTS_OUTSIDE_AGENT || round || readPairingCode(code) === undefined) return false;
    say({ phase: 'waiting', offered: groupPairingCode(code) });
    return true;
  },
  /** Begins a connection with the code the user typed; the outcome is the state. Nothing while a connection is being
   *  made or stands: the pairing step, the one surface that begins, does not stand then. */
  begin(code: string): void {
    if (!SUPPORTS_OUTSIDE_AGENT || round) return;
    const named = readPairingCode(code);
    if (!named) { say({ phase: 'failed', why: 'wrong-code' }); return; }
    const mine = round = { stop: new AbortController(), port: named.port, agent: '' };
    say({ phase: 'connecting' });
    // Whatever throws on the way (a browser without the means to sign, say) fails the attempt and leaves it there.
    void pair(mine, named.secret).then((paired) => connected(mine, paired)).catch(() => { close(mine, { phase: 'failed', why: 'absent' }); });
  },
  /** Ends the connection that stands, telling the program, and its job is stopped; gives up one being made; and
   *  leaves the pairing step or an ending behind. Each goes back to off. */
  end(): void {
    leaving();
    if (round) close(round, OFF);
    else if (state.phase !== 'off') say(OFF);
  },
};

/** Lends the link the page's runner to seat an agent at, or takes it away. A connection outlives the lending: its
 *  agent is refused in words while no runner is lent, and seated again at the next. The one lender
 *  (`runner-host.ts:attach`) lends once for a runner's life and takes back as the panel's column goes, so no job is
 *  under way at another runner when the lender changes; a seat taken from the earlier one leaves at the next ask. */
export function lendSeat(seat: Seater | null): void {
  seater = seat;
}
