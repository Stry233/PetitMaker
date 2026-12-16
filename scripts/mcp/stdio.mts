/**
 * The local MCP program on the standard streams, for both of its launchers: `server.mts`, which
 * runs the app's modules from a clone through Vite, and `package-entry.mts`, the bundled program
 * of the npm package. A launcher takes the protocol's output first, reads its options, makes its
 * server and hands it to `serveStdio`, which answers the client until the client closes the input.
 *
 * This module imports nothing of the app, so plain Node loads it before Vite is there.
 */
import { createInterface } from 'node:readline';
import type { createMcpServer } from './server-core.mts';
import type { createLiveSession, listenLive } from './live.mts';
import type { PageOffer } from '../../src/agent/exec/tool-host';

export type Launch = { live: false; dirs: string[]; inPlace: boolean } | { live: true; dev: boolean };

type Server = ReturnType<typeof createMcpServer>;

/** A server on the streams: `concurrent` takes each message as it comes, and `shut` runs once the input closed. */
export interface Served {
  server: Server;
  concurrent: boolean;
  shut?(): void;
}

/**
 * Takes standard output for the protocol, to be called before any module that might print loads:
 * whatever is written to standard output from then on is a log and goes to standard error, and the
 * function returned alone writes a protocol line.
 */
export function protocolOutput(): (line: string) => void {
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = process.stderr.write.bind(process.stderr) as typeof process.stdout.write;
  return (line) => { write(`${line}\n`); };
}

/**
 * What the arguments ask for, or null where they ask for nothing this program does. `bare` is the
 * mode a start that names none is: none for the program run from source, live for the package.
 */
export function launchOptions(argv: readonly string[], bare: 'live' | null = null): Launch | null {
  const dirs: string[] = [];
  let inPlace = false, live = false, dev = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--in-place') inPlace = true;
    else if (arg === '--live') live = true;
    else if (arg === '--dev') dev = true;
    else if (arg === '--dir' && argv[i + 1] !== undefined) dirs.push(argv[++i]!);
    else return null;
  }
  if (bare === 'live' && dirs.length === 0 && !inPlace) live = true;
  // The modes do not mix: a live start names no directory, and a file start no page.
  if (live) return dirs.length === 0 && !inPlace ? { live, dev } : null;
  return dirs.length > 0 && !dev ? { live, dirs, inPlace } : null;
}

/** The live mode's server, listening for the tab, from the protocol and the live session a launcher loaded and the
 *  page's offer it read: from the tools' registry where it runs from source, from its own bundle in the package. */
export async function liveServed(
  modules: { createMcpServer: typeof createMcpServer; createLiveSession: typeof createLiveSession; listenLive: typeof listenLive },
  start: { dev: boolean; offer: PageOffer }, send: (line: string) => void,
): Promise<Served> {
  let agent = '';
  const session = modules.createLiveSession({ ...start, agent: () => agent });
  const listener = await modules.listenLive(session);
  const server = modules.createMcpServer({
    host: session.host, own: session.tools, instructions: session.instructions, handle: session.handle, absent: session.absent,
    forwards: true, unread: session.unread, notify: send, watch: session.watch, named: (client) => { agent = client; },
  });
  console.error(`[mcp] live mode: waiting for a PetitMaker tab. Pairing code: ${session.code()}`);
  return { server, concurrent: true, shut: () => { session.close(); listener.close(); listener.closeAllConnections(); } };
}

/**
 * Answers the client until it closes the input, the one shutdown signal, then finishes what was
 * received. The file mode takes one message at a time, in the order received, so edits reach the
 * map in the order they were sent; a cancellation waits its turn like any message, behind the call
 * it names, so the file mode acts on none (its host runs each call to its end, and says so). The live mode takes each as it comes, since a call may wait on
 * the user while a cancellation or a listing arrives; the tab runs its calls one at a time, in the
 * order they reach it. A live session ends before the wait, which answers every call the tab held.
 */
export async function serveStdio({ server, concurrent, shut }: Served, send: (line: string) => void): Promise<void> {
  let last: Promise<void> = Promise.resolve();
  const working = new Set<Promise<void>>();
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on('line', (line) => {
    if (!line.trim()) return;
    const work = async (): Promise<void> => {
      const reply = await server.receive(line);
      if (reply !== undefined) send(reply);
    };
    const failed = (err: unknown): void => { console.error('[mcp] failed on a message', err); };
    if (concurrent) {
      const one = work().catch(failed).finally(() => { working.delete(one); });
      working.add(one);
    } else last = last.then(work).catch(failed);
  });
  await new Promise<void>((done) => { lines.on('close', done); });
  shut?.();
  await last;
  await Promise.all(working);
}
