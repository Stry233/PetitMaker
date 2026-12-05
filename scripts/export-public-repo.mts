// CLI that copies the export manifest's allowlist into a clean snapshot and independently checks
// the result for withheld files. Pure parsing and classification live in export-public-repo-core.mts
// so tests can import them without invoking filesystem writes or subprocesses.
//
// Usage:
//   vite-node scripts/export-public-repo.mts --out <dir>              copy the allowlist
//   vite-node scripts/export-public-repo.mts --out <dir> --verify      + install and run, inside <dir>,
//                                                                       the release build each host runs
//
// --verify repeats no test: a release requires Check editions to have passed on this commit. It proves
// the allowlist builds on its own as each host builds it, and that each output fits its host's limits.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

import {
  AGENT_DOC_NAMES,
  auditStatus,
  DENYLIST_SPOTCHECK,
  findAgentDocPointers,
  findAiAttribution,
  findWithheldPointers,
  findByBasename,
  findLeakedPaths,
  isProbablyText,
  listFiles,
  parseManifest,
  publicGitignore,
  selectPublicPaths,
  shouldRefuseVerify,
  strayFiles,
  type ManifestGlobs,
} from './export-public-repo-core.mts';

interface Args { out?: string; verify: boolean }

function parseArgs(argv: string[]): Args {
  if (argv.includes('--allow-open-audit')) {
    throw new Error('--allow-open-audit is no longer supported; omit --verify for an inspection-only export.');
  }
  const outIdx = argv.indexOf('--out');
  const out = outIdx !== -1 ? argv[outIdx + 1] : undefined;
  if (!out) throw new Error('usage: vite-node scripts/export-public-repo.mts --out <dir> [--verify]');
  return { out, verify: argv.includes('--verify') };
}

/** `git ls-files -z` — NUL-separated so filenames with non-ASCII bytes aren't quote-escaped. */
function gitTrackedFiles(rootDir: string): string[] {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: rootDir, maxBuffer: 1024 * 1024 * 64 }) as {
    toString(enc: string): string;
  };
  return out
    .toString('utf8')
    .split('\0')
    .filter((p) => p.length > 0);
}

function copyAllowlisted(rootDir: string, outDir: string, paths: readonly string[]): void {
  for (const rel of paths) {
    const src = join(rootDir, rel);
    const dest = join(outDir, rel);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
  }
}

/** Explicit denylist re-scan: none of these known-internal names may exist in the output. */
function spotCheckDenylist(outDir: string): string[] {
  return DENYLIST_SPOTCHECK.filter((name) => existsSync(join(outDir, name)));
}

// Verification uses a throwaway git commit because the exported hygiene tests inspect tracked
// files. The temporary repository has the same one-snapshot shape as the published checkout.
function initGitSnapshot(outDir: string): void {
  const run = (args: string[]) => {
    const result = spawnSync('git', args, { cwd: outDir, stdio: 'inherit' });
    if (result.status !== 0) {
      throw new Error(`[export-public-repo] git snapshot init failed: git ${args.join(' ')} (exit ${result.status})`);
    }
  };
  run(['init', '-q']);
  run(['add', '-A']);
  run(['-c', 'user.email=export@localhost', '-c', 'user.name=export-public-repo', 'commit', '-q', '-m', 'export snapshot']);
}

/** Removes every directory under `dir` left empty, deepest first; `dir` itself stays. */
function pruneEmptyDirs(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = join(dir, entry.name);
    pruneEmptyDirs(full);
    if (readdirSync(full).length === 0) rmdirSync(full);
  }
}

/** Runs what each host runs on the published tree: one install, then the release build of each deploy
 *  target, which fails on a file over the per-file size limit or a file count over that target's host
 *  limit. The global build runs with PETIT_TARGET unset, as Cloudflare runs it. */
function runVerify(outDir: string, exported: readonly string[]): void {
  console.log(`[export-public-repo] --verify: install and the release build of each host in ${outDir}`);
  initGitSnapshot(outDir);
  const { PETIT_TARGET: _inherited, ...baseEnv } = process.env;
  try {
    for (const [args, env, what] of [
      [['ci', '--ignore-scripts'], baseEnv, 'the install'],
      [['run', 'build:release'], { ...baseEnv, PETIT_TARGET: 'cn' }, 'the Chinese host'],
      [['run', 'build:release'], baseEnv, 'the global host'],
    ] as const) {
      console.log(`[export-public-repo] --verify: npm ${args.join(' ')} for ${what}`);
      const result = spawnSync('npm', args, { cwd: outDir, stdio: 'inherit', env });
      if (result.status !== 0) {
        throw new Error(`[export-public-repo] verify step failed for ${what}: npm ${args.join(' ')} (exit ${result.status})`);
      }
    }
  } finally {
    // Restore the output to exactly the files the export wrote: whatever the install and build left
    // behind goes, whichever tool wrote it and wherever.
    for (const heavy of ['.git', 'node_modules']) rmSync(join(outDir, heavy), { recursive: true, force: true });
    for (const path of strayFiles(listFiles(outDir), exported)) rmSync(join(outDir, path), { force: true });
    pruneEmptyDirs(outDir);
  }
  console.log('[export-public-repo] --verify passed: the exported public repo installs and builds for both hosts within their limits.');
}

async function main(): Promise<void> {
  const { out, verify } = parseArgs(process.argv.slice(2));
  const rootDir = process.cwd();
  const status = auditStatus(rootDir);
  if (verify && shouldRefuseVerify(status)) {
    throw new Error(
      '[export-public-repo] REFUSED: verification requires a ledger with one CLOSED audit status '
      + `and no unresolved permission rows (${status.noneYetCount} row(s) still "none-yet"). `
      + 'A missing or malformed ledger also blocks verification. Omit --verify for inspection only.',
    );
  }
  // Callers may provide a relative or absolute output path.
  const outDir = resolve(rootDir, out!);

  const manifestPath = join(rootDir, 'docs', 'internal', 'deployment', 'public-repo-manifest.md');
  const manifest: ManifestGlobs = parseManifest(readFileSync(manifestPath, 'utf8'));

  const tracked = gitTrackedFiles(rootDir);
  const toCopy = selectPublicPaths(tracked, manifest);

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  copyAllowlisted(rootDir, outDir, toCopy);

  // Recheck the selected output independently of the allowlist pass.
  const leaked = findLeakedPaths(toCopy, manifest);
  if (leaked.length > 0) {
    throw new Error(
      `[export-public-repo] LEAK: ${leaked.length} copied path(s) match an internal glob ` +
        `(manifest conflict — a public glob and an internal glob both matched):\n` +
        leaked.map((p) => `  ${p}`).join('\n')
    );
  }
  const spotted = spotCheckDenylist(outDir);
  if (spotted.length > 0) {
    throw new Error(
      `[export-public-repo] LEAK: known-internal path(s) exist in the output by name:\n` +
        spotted.map((p) => `  ${p}`).join('\n')
    );
  }
  // Agent-instruction files can occur at any depth, so scan by basename.
  const denied = findByBasename(listFiles(outDir), AGENT_DOC_NAMES);
  if (denied.length > 0) {
    throw new Error(
      `[export-public-repo] LEAK: agent-instruction file(s) exist in the output:\n` +
        denied.map((p) => `  ${p}`).join('\n')
    );
  }

  const copiedText = toCopy
    .map((p) => ({ path: p, bytes: readFileSync(join(outDir, p)) as Uint8Array }))
    .filter(({ bytes }) => isProbablyText(bytes))
    .map(({ path, bytes }) => ({ path, text: Buffer.from(bytes).toString('utf8') }));

  // Public files cannot point to agent instructions that the snapshot omits.
  const pointers = findAgentDocPointers(copiedText);
  if (pointers.length > 0) {
    throw new Error(
      `[export-public-repo] INTERNAL POINTER: ${pointers.length} copied file(s) name an ` +
        `agent-instruction file the public repository does not have. State the fact in the shipped ` +
        `file and keep the pointer in the agent doc:\n` +
        pointers.map(({ path, name }) => `  ${path}: ${name}`).join('\n')
    );
  }

  // A shipped document's instructions must work in the snapshot, which withholds the private tree.
  const docs = copiedText.filter(({ path }) => path.endsWith('.md'));
  const scripts = (JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')) as { scripts?: Record<string, string> }).scripts ?? {};
  const withheld = findWithheldPointers(docs, tracked, manifest, scripts);
  if (withheld.length > 0) {
    throw new Error(
      `[export-public-repo] WITHHELD POINTER: ${withheld.length} shipped document reference(s) name ` +
        `a path or script the public repository does not have:\n` +
        withheld.map(({ path, name }) => `  ${path}: ${name}`).join('\n')
    );
  }

  // The snapshot declares project authorship without development-history trailers.
  const attributed = findAiAttribution(copiedText);
  if (attributed.length > 0) {
    throw new Error(
      `[export-public-repo] AI ATTRIBUTION: ${attributed.length} copied file(s) contain a commit-trailer ` +
        `attribution, which the public repository does not carry (authorship is declared in the project's ` +
        `own documents):\n` +
        attributed.map(({ path, marker }) => `  ${path}: ${marker}`).join('\n')
    );
  }

  writeFileSync(join(outDir, '.gitignore'), publicGitignore(), 'utf8');

  console.log(`[export-public-repo] copied ${toCopy.length}/${tracked.length} tracked files into ${outDir}`);
  console.log('[export-public-repo] leak check passed (no internal-glob match, no denylisted path present).');

  if (status.open) {
    console.warn(
      '[export-public-repo] WARNING: asset-provenance review is not verifiably closed '
      + `(${status.noneYetCount} unresolved permission row(s)). This export is for inspection only.`,
    );
  }

  if (verify) runVerify(outDir, [...toCopy, '.gitignore']);
}

main().catch((err) => {
  console.error('[export-public-repo] failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
