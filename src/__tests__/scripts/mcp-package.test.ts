/**
 * The npm package of the local MCP program, as a user's agent host meets it: built, packed by npm,
 * unpacked in a folder that is not the clone and started there with plain Node, with nothing
 * installed beside it; then paired with this commit's page over real loopback HTTP. A publication
 * needs this tier to have passed for its commit, so what fails here never reaches npm.
 */
import { afterAll, beforeAll, describe, expect, vi } from 'vitest';
import { execFileSync, execSync, spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import { PROGRAM_FILE, bundleProblems, packedFiles, publicationProblems } from '../../../scripts/mcp/publish-package-core.mts';
import { lendSeat, outsideLink } from '../../agent/exec/live-link';
import { CONNECT_TOOL, HOST_CONFIG, PROGRAM_PACKAGE, pairingLink, readPairingCode } from '../../agent/exec/live-wire';
import { createRunner } from '../../agent/exec/runner';
import { agentSessionPort } from '../../agent/exec/session-port';
import { makeToolDeps } from '../../agent/exec/tool-deps';
import { pageOffer } from '../../agent/exec/tool-host';
import { deriveView } from '../../agent/core/view/project-view';
import { useAgentSession } from '../../agent/session/session-store';
import { DEPLOY_TARGETS } from '../../platform/build/deploy-targets';
import { createDefaultRegistry } from '../../rules';
import { useEditorStore } from '../../state/store';
import { makeTemplate } from '../_support/map-state';
import { spec } from '../_support/spec';

vi.mock('../../pipelines/moderation/text/run/reviewer', async (importOriginal) => ({
  ...await importOriginal<object>(),
  ReviewWorkerLease: class { dispose() {} },
  reviewText: async () => ({ allowed: true }),
}));

interface Reply { id?: number; result?: Record<string, unknown> }

/** Waits for `held` without a clock of its own: the test's hang limit alone bounds it. */
async function until(held: () => boolean): Promise<void> {
  while (!held()) await new Promise((done) => setTimeout(done, 10));
}

describe('the npm package of the local program', () => {
  const work = mkdtempSync(join(tmpdir(), 'petit-mcp-package-'));
  const built = join(work, 'built');
  const unpacked = join(work, 'unpacked');
  let manifest: { name: string; version: string; bin: Record<string, string> };
  let program = '';
  let tarball = '';

  beforeAll(() => {
    const script = fileURLToPath(new URL('../../../scripts/mcp/build-package.mts', import.meta.url));
    execFileSync(process.execPath, [script, '--out', built], { stdio: 'pipe' });
    // As a publication packs it: npm reads the folder's manifest, with no network. Through the shell,
    // since npm is a .cmd shim on Windows, and with no path in the command, which the shell would split.
    const packed = execSync('npm pack --pack-destination .. --silent', { cwd: built, encoding: 'utf8' }).trim().split(/\r?\n/).pop()!;
    tarball = join(work, packed);
    // A bare file name: GNU tar reads a drive letter's colon as a remote host.
    execFileSync('tar', ['-xzf', packed], { cwd: work });
    renameSync(join(work, 'package'), unpacked);
    manifest = JSON.parse(readFileSync(join(unpacked, 'package.json'), 'utf8')) as typeof manifest;
    program = join(unpacked, manifest.bin[PROGRAM_PACKAGE]!);
  });
  afterAll(() => { rmSync(work, { recursive: true, force: true }); });

  spec('ASST-120', 'is the program alone under the name the configuration asks for, at a version npm takes', () => {
    expect(manifest.name).toBe(PROGRAM_PACKAGE);
    expect((JSON.parse(HOST_CONFIG) as { mcpServers: Record<string, { args: string[] }> }).mcpServers.petitmaker!.args).toContain(`${manifest.name}@latest`);
    expect(manifest.bin).toEqual({ [PROGRAM_PACKAGE]: PROGRAM_FILE });
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
    const readme = readFileSync(join(unpacked, 'README.md'), 'utf8');
    expect(readme).toContain(`${PROGRAM_PACKAGE}@latest`);
    expect(readme, 'a public document').not.toContain('—');
  });

  spec('ASST-120', 'packs clean by the publication\'s own checks: the four files and no other, no dependency, no lifecycle script, Node\'s modules alone, under the ceiling, no credential-shaped string', () => {
    const read = packedFiles(gunzipSync(readFileSync(tarball)));
    expect('problem' in read ? read.problem : null).toBeNull();
    if (!('files' in read)) return;
    expect(bundleProblems(read.files)).toEqual([]);
    // The manifest as the publication judges it, but for the version and the tag, which only a release's tree has.
    const raw = JSON.parse(readFileSync(join(unpacked, 'package.json'), 'utf8')) as Record<string, unknown>;
    expect(publicationProblems({
      manifest: { ...raw, version: '1.0.0' }, programPresent: true, repository: undefined,
      ref: { type: 'branch', name: 'main' }, node: process.versions.node, npm: '99.0.0', dryRun: true,
    })).toEqual([]);
  });

  describe('started outside the clone', () => {
    let child: ChildProcessWithoutNullStreams;
    const waiting = new Map<number, (reply: Reply) => void>();
    let id = 0;
    const send = (method: string, params?: Record<string, unknown>): Promise<Reply> => new Promise((done) => {
      waiting.set(++id, done);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })}\n`);
    });

    beforeAll(() => {
      // As an agent host starts it through npx: the packed file, no flag, a working directory that is not the clone.
      child = spawn(process.execPath, [program], { cwd: work, stdio: ['pipe', 'pipe', 'pipe'] });
      child.stderr.resume();
      createInterface({ input: child.stdout }).on('line', (line) => {
        const reply = JSON.parse(line) as Reply;
        waiting.get(reply.id as number)?.(reply);
      });
    });
    // Windows keeps a folder that a running process works in, so the folder goes only after the program has exited.
    afterAll(async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = new Promise((done) => child.once('exit', done));
      child.kill();
      await exited;
    });

    spec('ASST-120', 'answers the handshake and gives the pairing code and a link for each site', async () => {
      const init = await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
      expect(init.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { version: manifest.version } });
      const how = await send('tools/call', { name: CONNECT_TOOL, arguments: {} });
      const text = (how.result!.content as { text: string }[])[0]!.text;
      const code = /[0-9A-Z]{4}(-[0-9A-Z]{4}){3}/.exec(text)![0];
      expect(readPairingCode(code), 'a whole code that names the port it listens on').toBeDefined();
      for (const target of Object.values(DEPLOY_TARGETS)) expect(text).toContain(pairingLink(target.canonicalOrigin, code));
    });

    spec('ASST-112', 'lists every tool and reading a page offers before any tab is paired, as the registry words them, and runs none', async () => {
      const offer = pageOffer();
      type Listed = { name: string; description: string; inputSchema: unknown; annotations?: { readOnlyHint?: boolean } };
      const listed = (await send('tools/list')).result!.tools as Listed[];
      const files = ['export_map', 'import_map', 'export_share_image', 'import_share_image', 'export_blueprints', 'import_blueprints'];
      expect(listed.map((tool) => tool.name)).toEqual([CONNECT_TOOL, ...files, ...offer.tools.map((tool) => tool.name)]);
      const asOffered = ({ name, description, inputSchema, annotations }: Listed) => (
        { name, description, parameters: inputSchema, readOnly: annotations?.readOnlyHint === true }
      );
      expect(listed.slice(1 + files.length).map(asOffered)).toEqual(JSON.parse(JSON.stringify(offer.tools)));
      const readings = (await send('resources/list')).result!.resources as { uri: string; name: string; description: string }[];
      const byName = ({ uri, name, description }: { uri: string; name: string; description: string }) => ({ uri, name, description });
      expect(readings.map(byName)).toEqual(offer.resources.map(byName));

      // A map tool called before the user has paired comes back with what the connect tool says.
      const early = await send('tools/call', { name: offer.tools[0]!.name, arguments: {} });
      const told = (early.result!.content as { text: string }[])[0]!.text;
      expect(early.result!.isError).toBe(true);
      const code = /[0-9A-Z]{4}(-[0-9A-Z]{4}){3}/.exec(told)![0];
      for (const target of Object.values(DEPLOY_TARGETS)) expect(told).toContain(pairingLink(target.canonicalOrigin, code));
    });

    spec('ASST-120', 'pairs with this commit\'s page over loopback HTTP, and a tool called by name changes the open map', async () => {
      const TREE = 'tree-ginkgo';
      const editor = () => useEditorStore.getState();
      const trees = () => [...editor().gridState!.objects.values()].filter((object) => object.catalogId === TREE).length;
      // The page: a map, its runner with an outside caller wired as the page wires one, and its own link.
      useAgentSession.getState().clearSession();
      editor().initMap(makeTemplate(20, 20), createDefaultRegistry());
      editor().setRegion([], 'agent');
      const runner = createRunner({
        providerId: 'claude', apiKey: '', model: 'unused', oversight: 'yolo',
        makeToolDeps: () => makeToolDeps({ vision: false, session: agentSessionPort }),
        makeOutsideDeps: (caller) => makeToolDeps({ vision: true, session: agentSessionPort, outside: caller }),
        registry: createDefaultRegistry(), session: agentSessionPort,
      });
      lendSeat((name) => runner.outside(name));
      // The page's requests go out as real HTTP to the program's port, under the origin a browser on the site sends.
      const origin = Object.values(DEPLOY_TARGETS)[0]!.canonicalOrigin;
      const real = globalThis.fetch;
      const asked: string[] = [];
      vi.stubGlobal('addEventListener', () => {});
      vi.stubGlobal('removeEventListener', () => {});
      vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
        asked.push(new URL(url).pathname);
        return real(url, { ...init, headers: { Origin: origin } });
      });
      try {
        const code = /[0-9A-Z]{4}(-[0-9A-Z]{4}){3}/.exec(((await send('tools/call', { name: CONNECT_TOOL, arguments: {} })).result!.content as { text: string }[])[0]!.text)![0];
        outsideLink.begin(code);
        await until(() => outsideLink.get().phase !== 'connecting');
        expect(outsideLink.get()).toEqual({ phase: 'connected', agent: 'test' });
        expect(asked.slice(0, 2)).toEqual(['/pair', '/open']);

        const placed = await send('tools/call', { name: 'place_object', arguments: { catalogId: TREE, x: 3, y: 5 } });
        expect(placed.result).toMatchObject({ isError: false });
        expect(trees()).toBe(1);
        expect(deriveView(useAgentSession.getState().log).current, 'the work is a job of the agent host that named itself').toMatchObject({ outside: 'test' });
        const read = await send('tools/call', { name: 'get_objects', arguments: { x1: 0, y1: 0, x2: 10, y2: 10 } });
        expect((read.result!.content as { text: string }[])[0]!.text).toContain(TREE);
      } finally {
        outsideLink.end();
        await until(() => outsideLink.get().phase !== 'connected');
        lendSeat(null);
        vi.unstubAllGlobals();
      }
    });

    spec('ASST-120', 'asked for the file mode, says that it runs from the source code and ends', () => {
      const asked = spawnSync(process.execPath, [program, '--dir', work], { cwd: work, encoding: 'utf8' });
      expect(asked.status).toBe(2);
      expect(asked.stdout).toBe('');
      expect(asked.stderr).toContain('source code');
    });
  });
});
