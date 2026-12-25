/**
 * Builds the npm package `petitmaker-mcp`, the local MCP program's live mode as one file an agent
 * host starts with `npx`, into a folder `npm pack` and `npm publish` accept:
 *
 *   node scripts/mcp/build-package.mts [--out <folder>]
 *
 * The folder (`dist-mcp/petitmaker-mcp/` unless `--out` names another; emptied first) holds the
 * bundled program `petitmaker-mcp.mjs`, a `package.json` with no dependencies whose version is the
 * app's computed version, a README for a player and the licence. The program is the entry
 * `package-entry.mts` with everything it imports, which is the protocol, the live session and
 * the loop: none of the editor's engine and no catalogue table, and the bundle is left readable.
 *
 * The program lists the tools and readings a page offers before a tab is connected, and holds that
 * list as data: this build reads it from the tools' registry in the source tree (`source.mts`,
 * as the from-source program does) and writes it into the bundle, each tool by its name, description
 * and schema (the ids a schema names among them) and each reading by its name and description, none
 * of their code or text. Vite reads no
 * configuration file and no environment file here. This script publishes nothing.
 */
import { copyFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { PROGRAM_FILE, PROGRAM_FIRST_LINE, PROGRAM_NODE_FLOOR } from './publish-package-core.mts';
import { openSource } from './source.mts';
import { HOST_CONFIG, PROGRAM_PACKAGE } from '../../src/agent/exec/live-wire.ts';
import { DEPLOY_TARGETS } from '../../src/platform/build/deploy-targets.ts';


const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2);
const named = argv[0] === '--out' ? argv[1] : undefined;
if (argv.length > 0 && (named === undefined || argv.length !== 2)) {
  console.error('usage: node scripts/mcp/build-package.mts [--out <folder>]');
  process.exit(2);
}
const out = named ? resolve(named) : join(root, 'dist-mcp', PROGRAM_PACKAGE);

const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const app = JSON.parse(read('package.json')) as { version: string; homepage: string; repository: { type: string; url: string } };
// Where the packages are not installed, the import of vite above has failed already.
const source = (await openSource(root))!;
const { version, info } = source;
/** What a page offers, as the registry in this tree says it. */
const { pageOffer } = await source.load('src/agent/exec/tool-host.ts') as typeof import('../../src/agent/exec/tool-host.ts');
const offer = pageOffer();
await source.close();
/** The licence by the identifier its own text gives it. */
const license = /^## Abbreviation\s+(\S+)/m.exec(read('LICENSE'))?.[1];
if (!license) throw new Error('LICENSE names no abbreviation to state as the package\'s licence');

const sites = Object.values(DEPLOY_TARGETS).map((target) => target.canonicalOrigin);
const repository = app.repository.url.replace(/\.git$/, '');

await build({
  root,
  configFile: false,
  envDir: false,
  logLevel: 'warn',
  publicDir: false,
  define: {
    __APP_VERSION__: JSON.stringify(version), __BUILD_NUMBER__: JSON.stringify(info.buildNumber), __BUILD_SHA__: JSON.stringify(info.sha),
    __PETIT_REPOSITORY__: JSON.stringify(repository), __PETIT_PAGE_OFFER__: JSON.stringify(offer),
  },
  ssr: { noExternal: true },
  build: {
    ssr: join(root, 'scripts/mcp/package-entry.mts'),
    outDir: out,
    emptyOutDir: true,
    minify: false,
    target: `node${PROGRAM_NODE_FLOOR}`,
    rollupOptions: { output: { codeSplitting: false, entryFileNames: PROGRAM_FILE, banner: PROGRAM_FIRST_LINE } },
  },
});

const readme = `# ${PROGRAM_PACKAGE}

Connects your own AI agent to PetitMaker, the map planner for the game Petit Planet, so the agent can read and edit the map open in your browser tab. Any agent that can use MCP servers works: a desktop assistant, a coding agent or a chat client.

You need Node.js ${PROGRAM_NODE_FLOOR} or newer. You do not need the source code, and you enter no key in PetitMaker: your model and account stay in your own agent.

## Add it to your agent

Add this server to your agent's MCP configuration:

\`\`\`json
${JSON.stringify(JSON.parse(HOST_CONFIG), null, 2)}
\`\`\`

An agent that asks for a command instead takes \`npx -y ${PROGRAM_PACKAGE}@latest\`. Your agent starts the program by itself.

## Connect

1. Open PetitMaker (${sites.join(' or ')}) in a browser on the same computer, with the map you want to work on.
2. Ask your agent to connect to PetitMaker. It shows you a link and a pairing code.
3. Open the link, which fills in the code in the assistant's panel, or choose the action there that connects an external agent and type the code. Then press Connect.

The code is new each time the program starts, and nothing connects until you press Connect.

## What to expect

- The agent's work shows in PetitMaker's assistant panel as a job. The oversight level you chose there decides which edits wait for your approval, and you can stop the job or take it back whole.
- Every edit passes the game's building rules, as an edit by PetitMaker's own assistant does.
- The program holds no map and runs none of the editor. It carries only the list of the tab's tools (their names, descriptions and arguments) and readings (their names), so your agent sees them from the start, and passes your agent's calls to the tab, which does the work on the site's own version.
- The program listens only on your own computer (127.0.0.1), answers only pages of PetitMaker's own sites, and connects only to a page that holds the pairing code. The code itself is never sent.
- Chrome asks whether the site may reach your local network: allow it. Safari does not let a page on a website reach a program on the same computer, so use another browser.

## Moving files between the tab and your agent

Four tools move files: \`export_map\` gets the open map as the same map file your own Export in Save and share writes, with its title and description, and \`export_blueprints\` gets blueprints as the blueprint file Export writes, each only after you accept the export notice in the tab; \`import_map\` stores a map file in the browser's map library as a new map, beside the map you have open, and \`import_blueprints\` adds the blueprints of a file to the library. A file passes as text in the call. To let your agent name files on disk instead, start the program with \`--live --dir <folder>\`: it then reads and writes files inside that folder alone, and writes only new files.

## Map files without a browser

The same program can also work on map files in a folder, with no browser. That mode runs from the source code: ${repository}

## Licence

${license}. The full text is in the LICENSE file.
`;

writeFileSync(join(out, 'README.md'), readme);
copyFileSync(join(root, 'LICENSE'), join(out, 'LICENSE'));
writeFileSync(join(out, 'package.json'), `${JSON.stringify({
  name: PROGRAM_PACKAGE,
  version,
  description: 'Connects an MCP agent to the map open in a PetitMaker browser tab.',
  type: 'module',
  bin: { [PROGRAM_PACKAGE]: PROGRAM_FILE },
  files: [PROGRAM_FILE],
  engines: { node: `>=${PROGRAM_NODE_FLOOR}` },
  license,
  homepage: app.homepage,
  // As npm itself writes a GitHub address, so a publish corrects nothing; npm compares it with the repository that publishes.
  repository: { type: app.repository.type, url: `git+${repository}.git` },
  keywords: ['mcp', 'petitmaker', 'petit-planet'],
}, null, 2)}\n`);

const kib = (path: string): string => `${(statSync(join(out, path)).size / 1024).toFixed(1)} KiB`;
console.log(`${PROGRAM_PACKAGE} ${version}: ${offer.tools.length} tools and ${offer.resources.length} readings listed, ${PROGRAM_FILE} ${kib(PROGRAM_FILE)}, README.md ${kib('README.md')}, LICENSE ${kib('LICENSE')} → ${out}`);
