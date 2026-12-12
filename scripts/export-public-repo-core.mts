// Export-manifest parsing, glob matching and file-set classification. The manifest content is
// authoritative; this module interprets it. Every function is pure except `listFiles` and
// `auditStatus`, which read the repository tree; copying and subprocesses stay in the CLI, so tests
// import this module without running either.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

// ---------------------------------------------------------------------------
// Minimal glob matcher.
//   - `**`  matches zero or more whole path segments (`foo/**`, `**/foo`, `a/**/b`).
//   - `*`   matches zero or more characters within a single path segment (never crosses `/`).
//   - anything else is matched literally (regex metacharacters are escaped).
// No `?` wildcard, brace expansion, character classes, extglob or negation: no manifest glob
// needs one, and adding one starts with this matcher and its unit tests.
// ---------------------------------------------------------------------------

const DOUBLESTAR_SLASH = '\u0001'; // placeholder for a leading/embedded "**/" segment
const SLASH_DOUBLESTAR = '\u0002'; // placeholder for a trailing "/**" segment
const BARE_DOUBLESTAR = '\u0003'; // placeholder for a standalone "**" with no adjacent slash

/** Every file under `dir`, relative to `base` with forward slashes, in directory order. Entries
 *  named in `skip` are left out at every depth. */
export function listFiles(dir: string, skip: readonly string[] = [], base = dir): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }) as Array<{ name: string; isDirectory(): boolean }>) {
    if (skip.includes(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full, skip, base));
    else out.push(relative(base, full).split(sep).join('/'));
  }
  return out;
}

/** The files `present` under a verified export that the export did not write (`exported`): what its
 *  install, build and tests left behind. */
export function strayFiles(present: readonly string[], exported: readonly string[]): string[] {
  const kept = new Set(exported);
  return present.filter((path) => !kept.has(path));
}

function escapeRegExpLiteral(s: string): string {
  // Escape regex metacharacters except '*' and '/', which the steps below handle specially.
  // '?' is escaped here (treated as a literal character, never a wildcard) — this matcher
  // intentionally doesn't support "?" single-char globbing; see the module doc comment.
  return s.replace(/[.+^${}()|[\]\\?]/g, '\\$&');
}

/** Compile one manifest glob into an anchored RegExp. */
export function globToRegExp(glob: string): RegExp {
  let pattern = escapeRegExpLiteral(glob);
  // Order matters: consume the two-character "**/" / "/**" tokens before any leftover bare
  // "**", and consume all of those before turning remaining lone '*' into a char-class — a
  // placeholder pass keeps the '*' inside those replacements from being re-matched by the
  // later single-'*' step.
  pattern = pattern.split('**/').join(DOUBLESTAR_SLASH);
  pattern = pattern.split('/**').join(SLASH_DOUBLESTAR);
  pattern = pattern.split('**').join(BARE_DOUBLESTAR);
  pattern = pattern.split('*').join('[^/]*');
  pattern = pattern.split(DOUBLESTAR_SLASH).join('(?:.*/)?');
  pattern = pattern.split(SLASH_DOUBLESTAR).join('(?:/.*)?');
  pattern = pattern.split(BARE_DOUBLESTAR).join('.*');
  return new RegExp(`^${pattern}$`);
}

export function matchesGlob(path: string, glob: string): boolean {
  return globToRegExp(glob).test(path);
}

export function matchesAny(path: string, globs: readonly string[]): boolean {
  return globs.some((g) => matchesGlob(path, g));
}

// ---------------------------------------------------------------------------
// Manifest parsing — reads the manifest's three fenced code blocks,
// ```globs-tier1 / ```globs-tier23 / ```globs-internal.
// ---------------------------------------------------------------------------

export interface ManifestGlobs {
  tier1: string[];
  tier23: string[];
  internal: string[];
  /** Paths removed by the next publish when present. Sync preserves unowned paths, so removals are
   *  explicit rather than inferred from the allowlist. Optional for manifests without retirements. */
  retired: string[];
}

function extractFencedBlock(markdown: string, info: string): string[] {
  const re = new RegExp('```' + info + '\\n([\\s\\S]*?)```', 'm');
  const match = re.exec(markdown);
  if (!match) {
    throw new Error(`public-repo-manifest.md: missing \`\`\`${info} fenced block`);
  }
  return (match[1] ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));
}

export function parseManifest(markdown: string): ManifestGlobs {
  return {
    tier1: extractFencedBlock(markdown, 'globs-tier1'),
    tier23: extractFencedBlock(markdown, 'globs-tier23'),
    internal: extractFencedBlock(markdown, 'globs-internal'),
    retired: extractFencedBlock(markdown, 'globs-retired'),
  };
}

/** All globs that mark a path as belonging in the public export (tier 1 ∪ tier 2/3). */
export function publicGlobs(manifest: ManifestGlobs): string[] {
  return [...manifest.tier1, ...manifest.tier23];
}

// A leading doublestar segment withholds matching basenames inside otherwise-public trees. These
// patterns take precedence over the allowlist.
//
// Every other internal glob names its own path, which no public glob should also claim, so an
// overlap there stays reported as a manifest authoring bug (`classifyPaths`). The cost of this
// shape is that a careless by-name entry would silently withhold something meant to ship,
// which is why the "known real public files ARE included" check exists.
function withholdingGlobs(manifest: ManifestGlobs): string[] {
  return manifest.internal.filter((g) => g.startsWith('**/'));
}

export function isPublicPath(path: string, manifest: ManifestGlobs): boolean {
  if (matchesAny(path, withholdingGlobs(manifest))) return false;
  return matchesAny(path, publicGlobs(manifest));
}

export function isInternalPath(path: string, manifest: ManifestGlobs): boolean {
  return matchesAny(path, manifest.internal);
}

/**
 * Every tracked path must be classified as public XOR internal. Returns:
 *   - unclassified: matches neither list (hygiene bug — a new file was never filed into a tier)
 *   - conflicting: matches both a public glob and an internal glob (manifest authoring bug —
 *     an internal glob is unintentionally shadowing something meant to ship, or vice versa)
 */
export function classifyPaths(
  paths: readonly string[],
  manifest: ManifestGlobs
): { unclassified: string[]; conflicting: string[] } {
  const unclassified: string[] = [];
  const conflicting: string[] = [];
  for (const p of paths) {
    const pub = isPublicPath(p, manifest);
    const int = isInternalPath(p, manifest);
    if (pub && int) conflicting.push(p);
    else if (!pub && !int) unclassified.push(p);
  }
  return { unclassified, conflicting };
}

/** The subset of `paths` that should be copied into the public export. */
export function selectPublicPaths(paths: readonly string[], manifest: ManifestGlobs): string[] {
  return paths.filter((p) => isPublicPath(p, manifest));
}

/** Copied paths that also match an internal glob. */
export function findLeakedPaths(copiedPaths: readonly string[], manifest: ManifestGlobs): string[] {
  return copiedPaths.filter((p) => isInternalPath(p, manifest));
}

/** Internal paths checked directly in the produced snapshot. */
export const DENYLIST_SPOTCHECK: readonly string[] = [
  'artifacts',
  'dist-lite',
  'petitmaker-lite.zip',
  'AGENTS.md',
  'CLAUDE.md',
  'docs/internal',
  'docs/internal/deprecated/PRD.md',
  'docs/internal/deprecated/build.md',
  'docs/internal/deprecated/EXTENSIBILITY.md',
  'docs/internal/deprecated/CODE_REVIEW.md',
  'docs/internal/design',
  'docs/internal/deprecated',
  'docs/internal/legal',
  'docs/internal/references',
  'docs/internal/deployment',
  'docs/internal/deployment/legal-release-checklist.md',
  '.claude',
  '.superpowers',
  '.shots-tmp',
  'scripts/internal',
];

/** Withheld instruction-document basenames, checked at every output depth. */
export const AGENT_DOC_NAMES: readonly string[] = ['AGENTS.md', 'CLAUDE.md'];

/** Paths in `paths` whose basename is one of `names`. */
export function findByBasename(paths: readonly string[], names: readonly string[]): string[] {
  return paths.filter((p) => names.includes(p.slice(p.lastIndexOf('/') + 1)));
}

/** Files that necessarily hold instruction-document names as scanner data. */
export const AGENT_DOC_SCAN_EXEMPT: readonly string[] = [
  'scripts/export-public-repo-core.mts',
];

/** Finds shipped files that point at a withheld instruction document. */
export function findAgentDocPointers(
  files: ReadonlyArray<{ path: string; text: string }>,
): Array<{ path: string; name: string }> {
  const hits: Array<{ path: string; name: string }> = [];
  for (const { path, text } of files) {
    if (AGENT_DOC_SCAN_EXEMPT.includes(path)) continue;
    const name = AGENT_DOC_NAMES.find((n) => text.includes(n));
    if (name) hits.push({ path, name });
  }
  return hits;
}

/** A repository path as a document writes one: a run of path characters holding a slash or a dot,
 *  which names a file, a folder (a dot folder too), a bare file name or a glob. */
const PATH_TOKEN = /(?:\*{1,2}|[\w-])*(?:[./](?:\*{1,2}|[\w-])+)+\/?/g;
/** `npm run <script>` in prose or a command block. */
const NPM_RUN = /\bnpm run ([\w:-]+)/g;

/** The tracked paths a document token names: the path itself, everything under it as a folder,
 *  the paths a glob token matches, or the paths ending in it. */
function pathsNamedBy(token: string, tracked: readonly string[]): string[] {
  const bare = token.replace(/\/$/, '');
  if (bare.includes('*')) {
    // A glob opens with a star or holds a slash; `word.**` is Markdown bold after a sentence.
    if (!bare.startsWith('*') && !bare.includes('/')) return [];
    const glob = bare.includes('/') ? bare : `**/${bare}`;
    return tracked.filter((p) => matchesGlob(p, glob));
  }
  const exact = tracked.filter((p) => p === bare || p.startsWith(`${bare}/`));
  if (exact.length) return exact;
  return tracked.filter((p) => p.endsWith(`/${bare}`));
}

/**
 * Finds shipped documents that send a public reader to something the snapshot withholds: a path,
 * folder or glob every tracked match of which stays internal, or an `npm run` script whose command
 * names one. A token naming no tracked path, or at least one public path, is left alone.
 */
export function findWithheldPointers(
  docs: ReadonlyArray<{ path: string; text: string }>,
  tracked: readonly string[],
  manifest: ManifestGlobs,
  npmScripts: Readonly<Record<string, string>>,
): Array<{ path: string; name: string }> {
  const verdicts = new Map<string, boolean>();
  const withheld = (token: string): boolean => {
    let verdict = verdicts.get(token);
    if (verdict === undefined) {
      const named = pathsNamedBy(token, tracked);
      verdict = named.length > 0 && named.every((p) => !isPublicPath(p, manifest));
      verdicts.set(token, verdict);
    }
    return verdict;
  };
  const hits: Array<{ path: string; name: string }> = [];
  for (const { path, text } of docs) {
    const names = new Set<string>();
    for (const [token] of text.matchAll(PATH_TOKEN)) if (withheld(token)) names.add(token);
    for (const [, script] of text.matchAll(NPM_RUN)) {
      const command = npmScripts[script!];
      if (command && [...command.matchAll(PATH_TOKEN)].some(([token]) => withheld(token))) names.add(`npm run ${script}`);
    }
    for (const name of names) hits.push({ path, name });
  }
  return hits;
}

/**
 * Commit-trailer style AI attribution. The public repository's history is created fresh
 * by the publish workflow, so the private repo's trailers never reach it — but a trailer
 * pasted into a file (a changelog entry, a doc quoting a commit) would, so the export
 * refuses to copy one. Authorship is declared once, in the project's own documents,
 * rather than repeated per commit.
 *
 * Matches the trailer/footer forms only. The product legitimately talks about LLM
 * providers (src/agent/**, the privacy doc's provider list), and none of that is
 * attribution, so the word "Claude" alone is not a marker.
 */
export const AI_ATTRIBUTION_MARKERS: readonly string[] = [
  'Co-Authored-By: Claude',
  'Co-authored-by: Claude',
  'Generated with [Claude Code]',
  'Co-Authored-By: Codex',
  'Co-authored-by: Codex',
];

/**
 * What applying a snapshot to the public checkout must do, decided per existing path.
 *
 * The public repository keeps its own history and may hold files that were never here
 * (issue templates, a funding file, anything added through GitHub's UI), and those survive
 * a publish. A path is ours to retire only when the previous publish commit contained it
 * and the manifest still calls it public, so a sync removes only what it once wrote and no
 * longer ships. A path we published whose manifest entry has since been removed is
 * `orphaned`, left for a maintainer to decide. A first publish deletes nothing.
 */
export interface PublicSyncPlan {
  /** Files the snapshot provides (copied over whatever is there). */
  write: string[];
  /** Published by us, still manifest-public, absent from this snapshot → delete. */
  deletions: string[];
  /** Never published by us → untouched. */
  foreign: string[];
  /** Published by us, but the manifest no longer claims it → left, needs a decision. */
  orphaned: string[];
}

export function planPublicSync(
  exported: readonly string[],
  existing: readonly string[],
  previouslyPublished: readonly string[],
  manifest: ManifestGlobs,
): PublicSyncPlan {
  const snapshot = new Set(exported);
  const ours = new Set(previouslyPublished);
  const deletions: string[] = [];
  const foreign: string[] = [];
  const orphaned: string[] = [];
  for (const path of existing) {
    if (snapshot.has(path)) continue;
    // A recorded removal is a decision already taken, so it outranks every other rule.
    if (matchesAny(path, manifest.retired)) { deletions.push(path); continue; }
    // A path the manifest calls internal cannot have been published by us, so its presence
    // in our tree only means it was in the repository when we committed — it is the public
    // repository's own (this is what `.github/ISSUE_TEMPLATE/**` looks like from here).
    if (!ours.has(path) || isInternalPath(path, manifest)) foreign.push(path);
    else if (isPublicPath(path, manifest)) deletions.push(path);
    else orphaned.push(path);
  }
  return {
    write: [...exported].sort(),
    deletions: deletions.sort(),
    foreign: foreign.sort(),
    orphaned: orphaned.sort(),
  };
}

/** The scanner itself carries attribution markers as data. */
export const ATTRIBUTION_SCAN_EXEMPT: readonly string[] = [
  'scripts/export-public-repo-core.mts',
];

/** Paths whose text contains an AI-attribution trailer, with the marker found. */
export function findAiAttribution(
  files: ReadonlyArray<{ path: string; text: string }>,
): Array<{ path: string; marker: string }> {
  const hits: Array<{ path: string; marker: string }> = [];
  for (const { path, text } of files) {
    if (ATTRIBUTION_SCAN_EXEMPT.includes(path)) continue;
    const marker = AI_ATTRIBUTION_MARKERS.find((m) => text.includes(m));
    if (marker) hits.push({ path, marker });
  }
  return hits;
}

/** Binary files have no trailers to find and must not be decoded as text. A NUL byte is
 *  the practical tell (no UTF-8 text file contains one). */
export function isProbablyText(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, 8192);
  for (let i = 0; i < limit; i++) if (bytes[i] === 0) return false;
  return true;
}

/** Public `.gitignore` containing general development ignores without private repository paths. */
export function publicGitignore(): string {
  return [
    '# Dependencies',
    'node_modules/',
    '',
    '# Build output',
    'dist/',
    'dist-lite/',
    'dist-taptap/',
    'artifacts/',
    '*.zip',
    '',
    '# Local env files',
    '*.local',
    '.env',
    '.env.*',
    '',
    '# Editor directories and files',
    '.vscode/*',
    '!.vscode/extensions.json',
    '.idea/',
    '*.suo',
    '*.ntvs*',
    '*.njsproj',
    '*.sln',
    '*.sw?',
    '.tsbuild/',
    '',
    '# Logs and coverage',
    '*.log',
    'npm-debug.log*',
    'coverage/',
    '',
    '# OS files',
    '.DS_Store',
    'Thumbs.db',
    '',
    '# Python cache',
    '__pycache__/',
    '*.pyc',
    '.ruff_cache/',
    '',
  ].join('\n');
}
export interface AuditStatus {
  /** True unless the ledger has one `CLOSED` status and no unresolved permission rows. */
  open: boolean;
  /** Count of table rows whose permission-basis column is still "none-yet". */
  noneYetCount: number;
}

/** Parse the ledger status and count table rows with an unresolved permission basis. */
export function parseAssetProvenanceStatus(markdown: string): AuditStatus {
  const statuses = [...markdown.matchAll(/^\*\*STATUS:\s*audit\s+(\w+)\b/gim)];
  const noneYetCount = markdown.split(/\r?\n/).filter((line) => {
    if (!/^\s*\|.*\|\s*$/.test(line)) return false;
    return line.split('|').some((cell) => {
      const plain = cell.replace(/[*_`]/g, '').trim();
      return /^(?:permission basis:\s*)?none-yet\b/i.test(plain);
    });
  }).length;
  const open = statuses.length !== 1 || statuses[0]![1]!.toUpperCase() !== 'CLOSED' || noneYetCount > 0;
  return { open, noneYetCount };
}

/** Release verification needs the private ledger; ordinary public builds do not read it. */
export function auditStatus(repoRoot: string): AuditStatus {
  const path = join(repoRoot, 'docs', 'internal', 'legal', 'asset-provenance.md');
  if (!existsSync(path)) return { open: true, noneYetCount: 0 };
  return parseAssetProvenanceStatus(readFileSync(path, 'utf8'));
}

/** A successful verification requires both the review decision and complete permission rows. */
export function shouldRefuseVerify(status: AuditStatus): boolean {
  return status.open || status.noneYetCount > 0;
}
