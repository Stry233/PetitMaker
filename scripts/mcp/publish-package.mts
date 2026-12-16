/**
 * The three parts of the npm package's publication, which `.github/workflows/public-npm.yml` runs
 * in separate jobs so that the one npm takes as the publisher runs nothing a dependency wrote:
 *
 *   node scripts/mcp/publish-package.mts pack --out <folder> [--dir <built folder>]
 *   node scripts/mcp/publish-package.mts publish [--dry-run] [--no-registry]
 *   node scripts/mcp/publish-package.mts confirm [--wait <seconds>]
 *
 * `pack` runs where the package was built (`build-package.mts`), with no identity and no
 * registry. It checks the runner's Node and npm, the built manifest, the ref and the repository,
 * packs the folder into `--out`, checks the packed files (exactly the package's four, the program
 * clean), writes the packed program alone into an empty folder outside the tree and starts it
 * there, requiring its handshake and its tool list, and states the tarball's SHA-256 as the step
 * output `digest`.
 *
 * `publish` runs in the job with the identity, from a checkout of this script, its core and
 * `src/agent/exec/live-wire.ts` alone: it needs no installed package and runs nothing the build
 * made. It takes the tarball from the folder `PETIT_NPM_TARBALL_DIR` names (the one `.tgz` there)
 * and the digest from `PETIT_NPM_DIGEST`, refuses a tarball of another digest, reads the tarball's
 * files as bytes and repeats every check that needs no built code, asks the registry whether the
 * version is there (ending as done if it is, and saying so loudly where the registry's file is not
 * this tarball), refuses a release older than the registry's `latest`, and uploads that same
 * tarball with `npm publish --tag latest`.
 * With `--dry-run` npm uploads nothing and the ref need not be a tag. It states `uploaded` as a
 * step output.
 *
 * `confirm` runs after an upload, with no identity: it reads the registry until it lists the
 * version and compares the integrity it gives with the tarball's. A difference fails; a version
 * not listed within the wait is a warning, since the registry may only be slow to show it.
 *
 * A run ends in one of four ways, told apart by its last line and its exit status: done (0);
 * `refused:` a definite fault of the package or the ref, one line each (1); `not judged:` the
 * registry could not be reached, so nothing was decided and the job is run again (75); `not
 * published:` npm did not take the upload for a reason that is not the package's, such as the
 * publisher's setting (2). A fault of the script itself ends as not judged. Nothing here measures time against a limit but the wait for a program
 * that hangs and the bounded waits on the registry. The ref and the repository are read from the
 * environment GitHub sets (`GITHUB_REF_TYPE`, `GITHUB_REF_NAME`, `GITHUB_REPOSITORY`), and npm
 * runs by an argument list, never a shell.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { CONNECT_TOOL, PROGRAM_PACKAGE } from '../../src/agent/exec/live-wire.ts';
import {
  PROGRAM_FILE, bundleProblems, digestProblem, laterVersion, packedFiles, programProblem, publicationProblems, publishedAlready, registryAnswer,
  registryUnreached, uploadFailure, type PackedFile,
} from './publish-package-core.mts';

/** How long the built program has to answer its first two requests, in ms: a hang, not a slow start. */
const ANSWER_WAIT_MS = 120_000;
/** The most a package tarball may unzip to, in bytes: many times the package, and no more than memory takes easily. */
const UNPACKED_BYTES = 16 * 1024 * 1024;
/** The pauses before the registry is asked again where it did not answer, in ms. */
const REGISTRY_RETRY_MS = [5_000, 15_000, 45_000];
/** How long `confirm` waits for the registry to list an uploaded version, in seconds, and between its readings, in ms. */
const LISTING_WAIT_S = 900;
const LISTING_PAUSE_MS = 20_000;
/** The dist-tag a release is published under: stated, since npm refuses to choose it where the registry's is a later version. */
const RELEASE_TAG = 'latest';
const EXIT = { done: 0, refused: 1, notPublished: 2, notJudged: 75 } as const;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const [mode, ...argv] = process.argv.slice(2);
let dryRun = false, askRegistry = true, built = join(root, 'dist-mcp', PROGRAM_PACKAGE), out: string | undefined, waitSeconds = LISTING_WAIT_S;
const usage = (): never => {
  console.error('usage: node scripts/mcp/publish-package.mts pack --out <folder> [--dir <built folder>]\n'
    + '       node scripts/mcp/publish-package.mts publish [--dry-run] [--no-registry]\n'
    + '       node scripts/mcp/publish-package.mts confirm [--wait <seconds>]');
  process.exit(64);
};
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--no-registry' && mode === 'publish') askRegistry = false;
  else if (argv[i] === '--dry-run' && mode === 'publish') dryRun = true;
  else if (argv[i] === '--dir' && mode === 'pack' && argv[i + 1] !== undefined) built = resolve(argv[++i]!);
  else if (argv[i] === '--out' && mode === 'pack' && argv[i + 1] !== undefined) out = resolve(argv[++i]!);
  else if (argv[i] === '--wait' && mode === 'confirm' && /^\d+$/.test(argv[i + 1] ?? '')) waitSeconds = Number(argv[++i]);
  else usage();
}
if (!['pack', 'publish', 'confirm'].includes(mode ?? '') || (mode === 'pack' && out === undefined)) usage();

const onGitHub = process.env.GITHUB_ACTIONS === 'true';
/** Ends the run with its lines under one head; on GitHub the first is also the run's annotation. */
const end = (head: 'refused' | 'not judged' | 'not published', lines: string[], status: number): never => {
  for (const line of lines) console.error(`${head}: ${line}`);
  if (onGitHub) console.log(`::error title=npm package ${head}::${lines[0]}`);
  process.exit(status);
};
const refuse = (faults: string[]): never => end('refused', faults, EXIT.refused);
const notJudged = (why: string, said: string[] = []): never => end('not judged', [`${why} Nothing was decided about the package: run this job again.`, ...said], EXIT.notJudged);
const output = (name: string, value: string): void => { if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`); };
// A fault of this script or of the runner is no judgement of the package.
process.on('uncaughtException', (err) => { console.error(err); notJudged(`The script failed before it could judge the package (${err instanceof Error ? err.message : String(err)}).`); });
process.on('unhandledRejection', (err) => { console.error(err); notJudged(`The script failed before it could judge the package (${err instanceof Error ? err.message : String(err)}).`); });
if (!askRegistry && !dryRun) refuse(['--no-registry is for a rehearsal: an upload asks the registry first.']);

/** npm by argument list, never through a shell: a tag's name or a path is data here. No lifecycle script runs. */
const npm = (args: string[], cwd: string): { status: number | null; stdout: string; stderr: string } => {
  const ran = spawnSync('npm', [...args, '--ignore-scripts'], { cwd, encoding: 'utf8' });
  return { status: ran.status, stdout: ran.stdout ?? '', stderr: ran.stderr ?? '' };
};
/** npm's own first words about a failure, without its stack. */
const npmSaid = (stderr: string): string[] => stderr.split('\n').filter((line) => /^npm error \S/.test(line) && !/^npm error\s+at /.test(line)).slice(0, 3);
const npmVersion = (): string => spawnSync('npm', ['--version'], { cwd: tmpdir(), encoding: 'utf8' }).stdout?.trim() || '(not found)';
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const ref = { type: process.env.GITHUB_REF_TYPE, name: process.env.GITHUB_REF_NAME };
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
/** A tarball's integrity as the registry states one: its SHA-512 in base 64. */
const integrityOf = (bytes: Uint8Array): string => `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
/** An empty folder for npm to run in, so no configuration of a tree or of a package steers it. */
const emptyFolder = (): string => mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), 'petit-npm-'));

/** The files of a package tarball, read as bytes with nothing run, or the run refused for what it holds. */
function filesOf(bytes: Uint8Array): Map<string, PackedFile> {
  let tar: Uint8Array | undefined;
  try {
    tar = gunzipSync(bytes, { maxOutputLength: UNPACKED_BYTES });
  } catch {
    refuse([`The tarball is not a gzip archive, or unzips to more than ${UNPACKED_BYTES / (1024 * 1024)} MiB.`]);
  }
  const read = packedFiles(tar!);
  return 'files' in read ? read.files : refuse([read.problem]);
}

/** Holds a package's manifest and files to every check that runs none of it; `rehearsal` leaves the tag's check out. */
function judged(manifest: Record<string, unknown>, files: ReadonlyMap<string, PackedFile> | undefined, programPresent: boolean, rehearsal: boolean): string {
  const faults = [
    ...publicationProblems({
      manifest, programPresent, repository: process.env.GITHUB_REPOSITORY, ref,
      node: process.versions.node, npm: npmVersion(), dryRun: rehearsal,
    }),
    ...(files ? bundleProblems(files) : []),
  ];
  if (faults.length > 0) refuse(faults);
  return String(manifest.version);
}

/** The build's one tarball, from the folder the environment names. */
function downloaded(): { bytes: Uint8Array; files: Map<string, PackedFile>; manifest: Record<string, unknown>; path: string } {
  const from = process.env.PETIT_NPM_TARBALL_DIR;
  const tarballs = from && existsSync(from) ? readdirSync(from).filter((name) => name.endsWith('.tgz')) : [];
  if (!from || tarballs.length !== 1) refuse([`PETIT_NPM_TARBALL_DIR must name a folder holding the build's one tarball; ${from ?? '(unset)'} holds ${tarballs.length}.`]);
  const path = join(from!, tarballs[0]!);
  const bytes = readFileSync(path);
  const differs = digestProblem(process.env.PETIT_NPM_DIGEST, sha256(bytes));
  if (differs) refuse([differs]);
  const files = filesOf(bytes);
  const manifest = JSON.parse(new TextDecoder().decode(files.get('package/package.json')!.data)) as Record<string, unknown>;
  return { bytes, files, manifest, path };
}

/** What the registry says of one version: the integrity of what it lists, that it has none, or what npm said where the
 *  registry did not answer. */
type Listing = { integrity: string } | { absent: true } | { unreached: string[] };

/** Asks the registry for one version. A registry that does not answer is asked again after each pause. */
async function registryListing(version: string, pauses: readonly number[] = REGISTRY_RETRY_MS): Promise<Listing> {
  const cwd = emptyFolder();
  for (let attempt = 0; ; attempt++) {
    const view = npm(['view', `${PROGRAM_PACKAGE}@${version}`, 'version', 'dist.integrity', '--json', '--fetch-retries=1', '--fetch-retry-mintimeout=2000', '--fetch-retry-maxtimeout=5000'], cwd);
    const there = registryAnswer(view, version);
    if (there === 'published') return { integrity: (JSON.parse(view.stdout) as { 'dist.integrity'?: string })['dist.integrity'] ?? '' };
    if (there === 'absent') return { absent: true };
    if (attempt >= pauses.length) return { unreached: npmSaid(view.stderr) };
    console.log(`The registry did not answer (${npmSaid(view.stderr)[0] ?? 'no reason given'}); asking again in ${pauses[attempt]! / 1000} s.`);
    await sleep(pauses[attempt]!);
  }
}

/** Ends a run that found its version on the registry: done where the registry's file is the tarball, and done with a
 *  warning that names both where it is another, which a version published by hand from another machine's build may be. */
function alreadyThere(version: string, listed: string, built: string): never {
  output('uploaded', 'false');
  if (listed === built) {
    console.log(`${PROGRAM_PACKAGE} ${version} is on the registry already, with the integrity of this run's tarball: nothing to upload.`);
  } else {
    const differs = `${PROGRAM_PACKAGE} ${version} is on the registry already with integrity ${listed || '(none)'}, but the tarball this run built has ${built}. `
      + 'Unless that version was published by hand from another build, find out who published it.';
    console.log(onGitHub ? `::warning title=npm package differs from this build::${differs}` : `warning: ${differs}`);
  }
  process.exit(EXIT.done);
}

/** A program's first answers, as an agent host asks for them, with the program's own folder as its working one. */
async function firstAnswers(program: string): Promise<{ version: unknown; tools: unknown }> {
  const child = spawn(process.execPath, [program], { cwd: dirname(program), stdio: ['pipe', 'pipe', 'ignore'] });
  const answers = new Map<number, { result?: Record<string, unknown> }>();
  const asked = new Promise<void>((done, failed) => {
    const timer = setTimeout(() => failed(new Error(`The built program gave no answer in ${ANSWER_WAIT_MS / 1000} s: it hangs.`)), ANSWER_WAIT_MS);
    child.on('error', (err) => failed(new Error(`The built program could not be started: ${err.message}`)));
    child.on('exit', (status) => { if (answers.size < 2) failed(new Error(`The built program ended (status ${String(status)}) before it answered initialize and tools/list.`)); });
    createInterface({ input: child.stdout }).on('line', (line) => {
      let message: { id?: number; result?: Record<string, unknown> };
      try { message = JSON.parse(line) as typeof message; } catch { failed(new Error('The built program wrote a line on standard output that is no protocol message.')); return; }
      if (typeof message.id === 'number') answers.set(message.id, message);
      if (answers.size === 2) { clearTimeout(timer); done(); }
    });
  });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'publication', version: '1' } } })}\n`);
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
  try {
    await asked;
  } finally {
    child.kill();
  }
  return { version: (answers.get(1)?.result?.serverInfo as { version?: unknown } | undefined)?.version, tools: answers.get(2)?.result?.tools };
}

if (mode === 'pack') {
  if (!existsSync(join(built, 'package.json'))) refuse([`There is no built package in ${built}: scripts/mcp/build-package.mts did not write one.`]);
  const manifest = JSON.parse(readFileSync(join(built, 'package.json'), 'utf8')) as Record<string, unknown>;
  const version = judged(manifest, undefined, existsSync(join(built, PROGRAM_FILE)), true);
  console.log(`${PROGRAM_PACKAGE} ${version}: the manifest, the runner's Node ${process.versions.node} and npm, and the ref ${ref.type ?? '(none)'} ${ref.name ?? ''} pass.`);

  mkdirSync(out!, { recursive: true });
  const packed = npm(['pack', '--pack-destination', out!, '--json'], built);
  const file = packed.status === 0 ? (JSON.parse(packed.stdout) as { filename?: string }[])[0]?.filename : undefined;
  if (!file || !existsSync(join(out!, file))) refuse(['npm could not pack the built folder.', ...npmSaid(packed.stderr)]);
  const bytes = readFileSync(join(out!, file!));
  const files = filesOf(bytes);
  const faults = bundleProblems(files);
  if (faults.length > 0) refuse(faults);

  // The packed program itself, alone in an empty folder outside the tree: no module but Node's own is in its reach, so
  // one it would load from a dependency stops it here.
  const alone = join(emptyFolder(), PROGRAM_FILE);
  writeFileSync(alone, files.get(`package/${PROGRAM_FILE}`)!.data);
  const answers = await firstAnswers(alone).catch((err: unknown) => refuse([err instanceof Error ? err.message : String(err)]));
  const unfit = programProblem(answers, { version, connectTool: CONNECT_TOOL });
  if (unfit) refuse([unfit]);
  console.log(`The packed program, started alone in ${dirname(alone)}, answers initialize and lists ${(answers.tools as unknown[]).length} tools.`);

  output('digest', sha256(bytes));
  console.log(`Packed ${join(out!, file!)}: the package's four files and nothing else, the program clean. SHA-256 ${sha256(bytes)}. Nothing was uploaded.`);
  process.exit(EXIT.done);
}

if (mode === 'publish') {
  const { bytes, files, manifest, path } = downloaded();
  const version = judged(manifest, files, files.has(`package/${PROGRAM_FILE}`), dryRun);
  console.log(`${PROGRAM_PACKAGE} ${version}: the tarball is the build's (SHA-256 ${sha256(bytes)}), holds the package's four files and nothing else, and passes for the ref ${ref.type ?? '(none)'} ${ref.name ?? ''}.`);

  if (askRegistry) {
    const listed = await registryListing(version);
    if ('unreached' in listed) {
      if (!dryRun) notJudged(`The registry did not say whether ${version} is published.`, listed.unreached);
      console.log('The registry did not answer whether this version is published; a rehearsal goes on without it.');
    } else if ('integrity' in listed) {
      alreadyThere(version, listed.integrity, integrityOf(bytes));
    } else {
      // The registry answers: a release older than the one it gives by default would take that place from it.
      const latest = npm(['view', PROGRAM_PACKAGE, `dist-tags.${RELEASE_TAG}`], emptyFolder()).stdout.trim();
      if (laterVersion(latest, version)) {
        refuse([`The registry's ${RELEASE_TAG} is ${latest}, a later version than ${version}: publishing this one would hand every user the older program. Releases are published in order.`]);
      }
    }
  }

  // The tarball itself, so what is published is the build's file byte for byte, under the tag stated.
  const upload = npm(['publish', path, '--tag', RELEASE_TAG, ...(dryRun ? ['--dry-run'] : [])], emptyFolder());
  process.stdout.write(upload.stdout);
  process.stderr.write(upload.stderr);
  if (upload.status !== 0) {
    if (publishedAlready(upload.stderr)) {
      const listed = await registryListing(version, []);
      alreadyThere(version, 'integrity' in listed ? listed.integrity : integrityOf(bytes), integrityOf(bytes));
    }
    if (registryUnreached(upload.stderr)) notJudged('The upload did not reach the registry.', npmSaid(upload.stderr));
    end('not published', [dryRun ? 'npm could not rehearse the upload, for the reason above.' : uploadFailure(upload.stderr)], EXIT.notPublished);
  }
  output('uploaded', dryRun ? 'false' : 'true');
  console.log(dryRun ? `Rehearsed: ${PROGRAM_PACKAGE} ${version} would be uploaded as ${RELEASE_TAG}. Nothing was.` : `Published ${PROGRAM_PACKAGE} ${version} as ${RELEASE_TAG}.`);
  process.exit(EXIT.done);
}

// After an upload: what the registry serves is what was built.
const { bytes, manifest } = downloaded();
const version = String(manifest.version);
const built512 = integrityOf(bytes);
for (const until = Date.now() + waitSeconds * 1000; ;) {
  const listed = await registryListing(version, []);
  if ('integrity' in listed) {
    if (listed.integrity !== built512) {
      end('refused', [
        `The registry serves ${PROGRAM_PACKAGE} ${version} with integrity ${listed.integrity || '(none)'}, but the tarball this run built and uploaded has ${built512}.`,
        'What users install is not what this release built. Deprecate the version on npmjs.com and find out who published it.',
      ], EXIT.refused);
    }
    console.log(`The registry lists ${PROGRAM_PACKAGE} ${version} with the integrity of the tarball this run built (${built512}).`);
    process.exit(EXIT.done);
  }
  if (Date.now() >= until) break;
  await sleep(Math.min(LISTING_PAUSE_MS, Math.max(0, until - Date.now())));
}
const late = `The registry does not list ${PROGRAM_PACKAGE} ${version} ${waitSeconds} s after the upload. It may only be slow: look at the package's page, and run this job again to compare.`;
console.log(onGitHub ? `::warning title=npm package not listed yet::${late}` : `warning: ${late}`);
process.exit(EXIT.done);
