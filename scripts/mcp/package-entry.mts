/**
 * The program of the npm package `petitmaker-mcp`, which an agent host starts with
 * `npx -y petitmaker-mcp@latest`: the live mode of the local MCP program alone, bundled into one
 * file by `build-package.mts`. It holds the protocol, the live session and the loop and nothing
 * of the editor's engine or the catalogue's table: the paired PetitMaker tab works every call. What
 * a page offers is in the bundle as a list, written by the build, so a client sees it before a tab
 * is paired.
 *
 *   petitmaker-mcp [--live] [--dev] [--live --dir <directory of files>]
 *
 * A start that names no mode is the live mode. `--dev` also answers a page served from this machine,
 * for the app under development, and `--live --dir` names a directory the live mode's file tools may
 * read and write files in. The file mode (`--dir` alone) runs from the source code and is answered
 * here with where that is. Standard output carries protocol messages only.
 */
import { launchOptions, liveServed, protocolOutput, serveStdio } from './stdio.mts';
import type { PageOffer } from '../../src/agent/exec/tool-host';

// Before any module that might print loads.
const send = protocolOutput();

/** Where the source code is, and what a page offers as the tools' registry says it: the package's build writes both
 *  into this file (`build-package.mts`), which runs only as that build's output. */
declare const __PETIT_REPOSITORY__: string;
declare const __PETIT_PAGE_OFFER__: PageOffer;

const { PROGRAM_PACKAGE } = await import('../../src/agent/exec/live-wire');
const options = launchOptions(process.argv.slice(2), 'live');
if (!options) {
  console.error(`usage: npx -y ${PROGRAM_PACKAGE}@latest [--live] [--dev] [--dir <directory of files>]`);
  process.exit(2);
}
if (!options.live) {
  console.error(`${PROGRAM_PACKAGE} works on the map open in a browser tab. The file mode (--dir) runs from the source code: ${__PETIT_REPOSITORY__}`);
  process.exit(2);
}

const { createMcpServer } = await import('./server-core.mts');
const { createLiveSession, listenLive } = await import('./live.mts');
const { liveDirs } = await import('./live-files.mts');
let dirs: string[];
try {
  dirs = liveDirs(options.dirs);
} catch (err) {
  console.error(`${err instanceof Error ? err.message : String(err)}. Give --dir an existing directory.`);
  process.exit(2);
}
await serveStdio(await liveServed({ createMcpServer, createLiveSession, listenLive }, { dev: options.dev, offer: __PETIT_PAGE_OFFER__, dirs }, send), send);
process.exit(0);
