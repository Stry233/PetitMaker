/**
 * Starts the PetitMaker MCP server on the standard streams, for an agent host's `command` and `args`,
 * in one of two modes:
 *
 *   node /absolute/path/to/scripts/mcp/server.mts --dir /absolute/path/to/maps [--dir <more>] [--in-place]
 *   node /absolute/path/to/scripts/mcp/server.mts --live [--dev]
 *
 * The file mode works on map files. `--dir` names a directory map files may be read and written in,
 * and may be given more than once; a relative path in a call is read against the first. `--in-place`
 * lets a save replace the file a map was opened from. It opens no socket.
 *
 * The live mode works on the map open in the user's PetitMaker tab (`live.mts`). It listens on
 * 127.0.0.1 alone, on a port the system picks, for that tab, which the user connects with the
 * pairing code this start made; `--dev` also answers a page served from this machine, for the app
 * under development. The npm package `petitmaker-mcp` is this mode alone, bundled, with no clone
 * (`build-package.mts`); both run the one loop of `stdio.mts`.
 *
 * Either needs Node as `.node-version` names it and the clone's installed dependencies, and runs the
 * app's modules from source through Vite, as the test runner does (`source.mts`). Standard output carries protocol
 * messages only: everything else goes to standard error. Neither reads an environment file.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSource } from './source.mts';
import { launchOptions, liveServed, protocolOutput, serveStdio, type Served } from './stdio.mts';

// Before any module that might print loads.
const send = protocolOutput();

const options = launchOptions(process.argv.slice(2));
if (!options) {
  console.error('usage: node scripts/mcp/server.mts --dir <directory of map files> [--dir <another>] [--in-place]\n       node scripts/mcp/server.mts --live [--dev]');
  process.exit(2);
}

// A host starts this program from any directory, so every path here is made from the script's own place.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
// The clone's installed packages: without them nothing runs, and the user is told what to do about it.
const source = await openSource(root);
if (!source) {
  console.error(`The packages of ${root} are not installed. Run "npm ci" there once, then start this again.`);
  process.exit(1);
}
const core = await source.load('scripts/mcp/server-core.mts') as typeof import('./server-core.mts');

let served: Served;
if (options.live) {
  const live = await source.load('scripts/mcp/live.mts') as typeof import('./live.mts');
  // What a page offers, read from the tools' registry itself: the list a client is given before a tab is connected.
  const { pageOffer } = await source.load('src/agent/exec/tool-host.ts') as typeof import('../../src/agent/exec/tool-host');
  served = await liveServed({ createMcpServer: core.createMcpServer, ...live }, { dev: options.dev, offer: pageOffer() }, send);
} else {
  const file = await source.load('scripts/mcp/file.mts') as typeof import('./file.mts');
  let session: ReturnType<typeof file.createFileSession>;
  try {
    session = file.createFileSession(options);
  } catch (err) {
    // A directory that is none: the one thing a file session's start refuses.
    console.error(`${err instanceof Error ? err.message : String(err)}. Give --dir an existing directory of map files.`);
    process.exit(2);
  }
  served = {
    server: core.createMcpServer({ host: session.host, own: session.tools, instructions: session.instructions, handle: session.handle, notify: send }),
    concurrent: false,
  };
}

await serveStdio(served, send);
await source.close();
process.exit(0);
