/**
 * The wire between the page and the local MCP program in its live mode, read by both ends: the
 * pairing code, the five addresses the program answers and what travels over each. The page asks and
 * the program answers, always: the program listens on the user's own machine and the page reaches it
 * over loopback HTTP, so nothing connects to the page.
 *
 * A pairing code is sixteen characters a person can type, in four groups. The first group is the
 * port the program listens on and the other twelve are its secret, sixty bits drawn afresh at every
 * start, so a code typed into the page says where the program is. A link may carry the code to the
 * page in its address's fragment (`pairingLink`), where it only fills the field a person would type
 * it into. The secret itself never crosses the wire: each end proves to the other that it holds it
 * (`proofText`), the program first, so a page sends nothing of the code to a program that is not the
 * one the user read it from.
 */
import type { HostTool } from '../tools';
import type { HostAnswer, HostResource } from './tool-host';

/** The wire's version: a page and a program that differ do not pair. */
export const LIVE_WIRE = 1;

/** Crockford's base 32: no I, L, O or U, so a code read aloud or typed from a screen has one reading. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const GROUP = 4;
const PORT_CHARS = 4;
/** The secret's length in characters, five bits each. */
export const SECRET_CHARS = 12;

/** The lowest port a program may listen on without privilege. */
const UNPRIVILEGED_PORT = 1024;

/** The characters of a whole code, without its hyphens: what a field counts to know a code is complete. */
export const PAIRING_CODE_CHARS = PORT_CHARS + SECRET_CHARS;

/** `bytes` as the secret's characters, five bits of the bytes each. */
export function secretFrom(bytes: Uint8Array): string {
  let bits = 0, held = 0, out = '';
  for (const byte of bytes) {
    held = (held << 8) | byte;
    bits += 8;
    while (bits >= 5 && out.length < SECRET_CHARS) {
      bits -= 5;
      out += ALPHABET[(held >>> bits) & 31];
    }
    held &= (1 << bits) - 1;
  }
  return out;
}

/** The code a person types for the program at `port` with `secret`: `PPPP-SSSS-SSSS-SSSS`. */
export function pairingCode(port: number, secret: string): string {
  let head = '';
  for (let shift = (PORT_CHARS - 1) * 5; shift >= 0; shift -= 5) head += ALPHABET[(port >>> shift) & 31];
  return (head + secret).replace(new RegExp(`(.{${GROUP}})(?=.)`, 'g'), '$1-');
}

/** `typed` as a field writes a code while it is typed: its letters and digits in capitals and in the code's groups,
 *  cut at a whole code's length, so a code pasted with or without hyphens reads the same. */
export function groupPairingCode(typed: string): string {
  const chars = typed.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, PAIRING_CODE_CHARS);
  return chars.replace(new RegExp(`(.{${GROUP}})(?=.)`, 'g'), '$1-');
}

/**
 * What a typed code names, or undefined for text that is no code. Case, spaces and hyphens do not
 * count, and the letters the alphabet leaves out read as the digits they are mistaken for. The port
 * is one a program listens on without privilege, as the program's own always is: a code written by
 * someone else cannot point the user's press at a system service's port.
 */
export function readPairingCode(typed: string): { port: number; secret: string } | undefined {
  const text = typed.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (text.length !== PORT_CHARS + SECRET_CHARS || [...text].some((char) => !ALPHABET.includes(char))) return undefined;
  let port = 0;
  for (const char of text.slice(0, PORT_CHARS)) port = port * 32 + ALPHABET.indexOf(char);
  return port >= UNPRIVILEGED_PORT && port <= 65535 ? { port, secret: text.slice(PORT_CHARS) } : undefined;
}

/** The npm package that carries the program, by the name an agent host starts it under. */
export const PROGRAM_PACKAGE = 'petitmaker-mcp';

/** The name the program's server goes under in an agent host's configuration. */
const HOST_SERVER = 'petitmaker';
/** How an agent host starts the program. It asks for the latest release at each start, so a restart takes the program
 *  that matches the site. */
const HOST_START = { command: 'npx', args: ['-y', `${PROGRAM_PACKAGE}@latest`] };

/** The entry an agent host's configuration takes to start the program, as one line of JSON. */
export const HOST_CONFIG = JSON.stringify({ mcpServers: { [HOST_SERVER]: HOST_START } });

/** The program's one tool before a tab is paired, which gives the pairing code and the pairing links. */
export const CONNECT_TOOL = 'live_connect';

/** What the prompt a user hands their own agent names, so the agent can add the program and ask it for the code: the
 *  server's name, its configuration entry, the same start as a plain command, and the tool to call. */
export const HOST_SETUP = {
  server: HOST_SERVER, config: HOST_CONFIG, command: [HOST_START.command, ...HOST_START.args].join(' '), tool: CONNECT_TOOL,
} as const;

/** The name a pairing code goes under in a page address's fragment: `https://<site>/#pair=<code>`. */
const PAIR_FRAGMENT = 'pair';

/** The address that opens the page at `origin` with `code` in its pairing step. The code rides in the fragment, which
 *  a browser sends to no server and keeps out of the referrer. */
export const pairingLink = (origin: string, code: string): string => `${origin}/#${PAIR_FRAGMENT}=${code}`;

/** The code a page address's fragment (`location.hash`) hands over: the fragment is `#pair=` and a whole code, and
 *  nothing else. Any other fragment gives undefined and is not this wire's to touch. */
export function readPairingFragment(fragment: string): string | undefined {
  const head = `#${PAIR_FRAGMENT}=`;
  if (!fragment.startsWith(head)) return undefined;
  const code = fragment.slice(head.length);
  return /^[0-9A-Za-z-]+$/.test(code) && readPairingCode(code) !== undefined ? code : undefined;
}

/** The program's addresses, each answering a POST whose body is one JSON value sent as plain text. */
export const LIVE_PATHS = { pair: '/pair', open: '/open', poll: '/poll', answer: '/answer', end: '/end' } as const;

/** The program at `port`, by the loopback address the site's policy admits. */
export const liveAddress = (port: number, path: string): string => `http://127.0.0.1:${port}${path}`;

/** How long the program holds a poll open with nothing to send, in ms. */
export const POLL_HOLD_MS = 25_000;
/** How long the program waits for the page's next poll before it reads the page as gone, in ms. */
export const PAGE_AWAY_MS = 30_000;

/**
 * What one end signs with the secret (HMAC-SHA-256, as lowercase hex) to prove it holds it: its side and both ends'
 * nonces, so a proof answers one pairing and cannot be played back as the other side's.
 */
export const proofText = (side: 'program' | 'page', pageNonce: string, programNonce: string): string => `petitmaker-live:${side}:${pageNonce}:${programNonce}`;

/** The page opens a pairing with a nonce of its own. */
export interface PairRequest { wire: number; nonce: string }
/** The program answers with its nonce and its proof, which the page checks before it says anything more. */
export interface PairReply { nonce: string; proof: string }
/** The page's proof, for the pairing the program's nonce names, and which version of the app it is. */
export interface OpenRequest { nonce: string; proof: string; page: { version: string } }
/** A session: the name every later request carries, and the agent host as it named itself to the program. */
export interface OpenReply { session: string; agent: string }
export interface SessionRequest { session: string }

/** A poll says the highest ask the page has received, so one whose delivery was lost is sent again and none runs twice. */
export interface PollRequest extends SessionRequest { seen: number }

/** One thing the program asks of the page's tool host; `id` names it in the page's answer and rises with each ask. */
export type LiveAsk =
  | { id: number; op: 'tools' }
  /** `file` carries a file beside the call (`editor/live/handed-file.ts`): the text of one it reads, or `out` for one it
   *  hands out, which comes back beside its answer. The program puts one such call to the page at a time. */
  | { id: number; op: 'call'; name: string; input: Record<string, unknown>; file?: { text: string } | 'out' }
  | { id: number; op: 'resources' }
  | { id: number; op: 'read'; uri: string };

/** A poll's answer: the asks the page has not received, and every call the program has withdrawn and not heard back
 *  of. No ask when the hold ran out. */
export interface PollReply { asks: LiveAsk[]; withdrawn: number[] }

/** Why a session a request names is no longer one: another page paired with the program, or the session ended. */
export interface GoneReply { ended: 'replaced' | 'ended' }

/** What the page answers an ask with, by its `op`, or that the page could not serve it. */
export type LiveResult =
  | { tools: HostTool[] }
  /** `file` is the text of a file the call handed out beside its answer. */
  | { answer: HostAnswer; file?: string }
  | { resources: HostResource[] }
  | { text: string | null }
  | { failed: string };

export interface AnswerRequest extends SessionRequest { id: number; result: LiveResult }
