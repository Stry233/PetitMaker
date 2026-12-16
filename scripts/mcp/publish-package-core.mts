/**
 * What the npm package's publication checks before anything is uploaded, as pure verdicts over what
 * the caller read (`publish-package.mts`): the runner's tools, the built package's manifest, the
 * ref the job runs for, and the registry's answers. Each problem is one line a person can act on.
 */

import { PROGRAM_PACKAGE } from '../../src/agent/exec/live-wire.ts';

/** The package's shape, which its build writes and its publication and tests hold it to. */
/** The one program of the package, by the name its `bin` gives. */
export const PROGRAM_FILE = `${PROGRAM_PACKAGE}.mjs`;
/** The program's first line, which lets a system run it under Node. */
export const PROGRAM_FIRST_LINE = '#!/usr/bin/env node';
/** Every file of the package, as a tarball names it. */
export const PACKED_FILES: readonly string[] = ['package.json', 'README.md', 'LICENSE', PROGRAM_FILE].map((name) => `package/${name}`);
/** The oldest Node release line the program runs on, which the build targets and the manifest's `engines` states. */
export const PROGRAM_NODE_FLOOR = 20;
/** The oldest npm and Node that publish by npm's trusted publishing (an identity the workflow run proves, no token). */
export const PUBLISH_NPM_FLOOR = '11.5.1';
export const PUBLISH_NODE_FLOOR = '22.14.0';

/** A release's version: three numbers and nothing after them. A development build ends in `-dev` and is never one. */
const RELEASE_VERSION = /^\d+\.\d+\.\d+$/;

/** Whether `version` is `floor` or later, by its three numbers; text that is no version is not. */
export function atLeast(version: string, floor: string): boolean {
  const numbers = (text: string): number[] | undefined => /^v?(\d+)\.(\d+)\.(\d+)/.exec(text.trim())?.slice(1).map(Number);
  const have = numbers(version), need = numbers(floor);
  if (!have || !need) return false;
  for (let i = 0; i < 3; i++) if (have[i] !== need[i]) return have[i]! > need[i]!;
  return true;
}

/** The repository a `repository.url` names on GitHub, as `owner/name` in the address's own case, or undefined for
 *  any other address. npm holds a package published by trusted publishing to the repository that ran the job. */
export function githubRepository(url: unknown): string | undefined {
  if (typeof url !== 'string') return undefined;
  return /^(?:git\+)?https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(url)?.[1];
}

/** The ref a run is for, as GitHub's own environment states it (`GITHUB_REF_TYPE`, `GITHUB_REF_NAME`). */
export interface RunRef { type: string | undefined; name: string | undefined }

/** The version a release tag names (`v2.5.700` names `2.5.700`), or undefined for any other ref. */
export function taggedVersion(ref: RunRef): string | undefined {
  const version = ref.type === 'tag' && ref.name?.startsWith('v') ? ref.name.slice(1) : undefined;
  return version !== undefined && RELEASE_VERSION.test(version) ? version : undefined;
}

/** Every key the build writes into the package's manifest; another is refused, `scripts` and `publishConfig` among them. */
const MANIFEST_KEYS: readonly string[] = ['name', 'version', 'description', 'type', 'bin', 'files', 'engines', 'license', 'homepage', 'repository', 'keywords'];

export interface PublicationFacts {
  /** The built folder's `package.json`, as parsed. */
  manifest: Record<string, unknown>;
  /** Whether the file `bin` names stands in the built folder. */
  programPresent: boolean;
  /** The repository the job runs in, `owner/name` (`GITHUB_REPOSITORY`). */
  repository: string | undefined;
  ref: RunRef;
  node: string;
  npm: string;
  /** Whether this run only rehearses: everything but the upload. */
  dryRun: boolean;
}

/**
 * Every reason the built package may not be uploaded by this run, none when it may. A rehearsal is
 * held to the same checks except the tag: an upload happens only for the tag that names the built
 * version, so never from a branch and never a development build.
 */
export function publicationProblems(facts: PublicationFacts): string[] {
  const { manifest, ref } = facts;
  const problems: string[] = [];
  if (!atLeast(facts.node, PUBLISH_NODE_FLOOR)) problems.push(`Node ${facts.node} is older than ${PUBLISH_NODE_FLOOR}, the oldest that publishes by trusted publishing; raise .node-version.`);
  if (!atLeast(facts.npm, PUBLISH_NPM_FLOOR)) {
    problems.push(`npm ${facts.npm} is older than ${PUBLISH_NPM_FLOOR}, the oldest that publishes by trusted publishing; the Node that .node-version names must bring a later npm.`);
  }
  if (manifest.name !== PROGRAM_PACKAGE) problems.push(`The built package is named ${String(manifest.name)}, not ${PROGRAM_PACKAGE}.`);
  const version = typeof manifest.version === 'string' ? manifest.version : '';
  if (!RELEASE_VERSION.test(version)) {
    problems.push(`The built version is ${version || '(none)'}, which is not a release's: only a tree a release stamped builds one, and a development build is never published.`);
  }
  const tagged = taggedVersion(ref);
  if (ref.type === 'tag' && tagged === undefined) problems.push(`The tag ${String(ref.name)} is not a release tag (v<major>.<minor>.<patch>).`);
  if (tagged !== undefined && tagged !== version) problems.push(`The tag ${String(ref.name)} names version ${tagged}, but the tree builds ${version || '(none)'}.`);
  if (!facts.dryRun && tagged === undefined) problems.push('An upload runs only for a release tag; on any other ref this is a rehearsal (dry run).');
  const named = githubRepository((manifest.repository as { url?: unknown } | undefined)?.url);
  if (named === undefined) problems.push('The built package.json names no GitHub repository in repository.url, which npm compares with the repository that publishes.');
  else if (facts.repository !== undefined && named !== facts.repository) {
    problems.push(`repository.url names ${named}, but this job runs in ${facts.repository}; npm refuses a package whose repository is not the publisher's, letter for letter.`);
  }
  if (manifest.dependencies !== undefined || manifest.optionalDependencies !== undefined || manifest.peerDependencies !== undefined) {
    problems.push('The built package declares dependencies; the program is one file with none.');
  }
  if (manifest.private === true) problems.push('The built package is marked private.');
  // A script npm would run at the upload, a registry of the manifest's own choosing or anything else the build does not write.
  const strange = Object.keys(manifest).filter((key) => !MANIFEST_KEYS.includes(key) && !['dependencies', 'optionalDependencies', 'peerDependencies', 'private'].includes(key));
  if (strange.length > 0) problems.push(`The built package.json holds what the build never writes: ${strange.join(', ')}.`);
  if (typeof manifest.license !== 'string' || manifest.license === '') problems.push('The built package states no licence.');
  const bin = manifest.bin as Record<string, unknown> | undefined;
  if (typeof bin?.[PROGRAM_PACKAGE] !== 'string' || !facts.programPresent) problems.push(`The built package has no program under bin.${PROGRAM_PACKAGE}.`);
  return problems;
}

/** What the program's first answers must show: the handshake answered at the built version, and the tool list holding
 *  the connect tool first and the page's tools after it. Returns the problem, or null. */
export function programProblem(answers: { version: unknown; tools: unknown }, expected: { version: string; connectTool: string }): string | null {
  if (answers.version !== expected.version) return `The built program answered initialize as version ${String(answers.version)}, not ${expected.version}.`;
  const names = Array.isArray(answers.tools) ? answers.tools.map((tool) => (tool as { name?: unknown } | null)?.name) : [];
  if (names[0] !== expected.connectTool) return `The built program's tool list does not begin with ${expected.connectTool}.`;
  if (names.length < 2) return 'The built program lists no tool of the page: its embedded list is empty.';
  return null;
}

/** How the registry answered a question about one version of the package. */
export type RegistryAnswer = 'published' | 'absent' | 'unknown';

/** Reads `npm view <name>@<version> version`: its exit status, what it printed and what it said in error. A package or
 *  a version the registry does not have is absent; anything else that failed (no network, a server error) is unknown. */
export function registryAnswer(view: { status: number | null; stdout: string; stderr: string }, version: string): RegistryAnswer {
  if (view.status === 0) return view.stdout.includes(version) ? 'published' : 'absent';
  return /\bE404\b/.test(view.stderr) || /\bE404\b/.test(view.stdout) ? 'absent' : 'unknown';
}

/** Whether npm refused an upload because that version is published already: its conflict status, or its words for a
 *  version that is there. Read off no real refusal yet; one that is not recognised ends the run as not published,
 *  which is then run again and finds the version, so a wrong guess here costs a red run and never an upload. */
export function publishedAlready(stderr: string): boolean {
  return /\b(E409|EPUBLISHCONFLICT)\b/.test(stderr)
    || /cannot publish over|previously published|already (?:been )?published|already exists/i.test(stderr);
}

/** Whether npm failed for want of the registry (no route, no name, a timeout, a server's own error) and not for
 *  anything about the package: such a run judged nothing. */
export function registryUnreached(stderr: string): boolean {
  return /\b(ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ERR_SOCKET_TIMEOUT|E50[0-4])\b/.test(stderr);
}

/** Why an upload npm refused most likely failed, after npm's own words: the publisher's setting where npm's codes
 *  say it was the identity, else npm's reason as it stands. Neither is a fault of the package. */
export function uploadFailure(stderr: string): string {
  if (/\b(ENEEDAUTH|E401|E403)\b/.test(stderr) || (/\bE404\b/.test(stderr) && /PUT/.test(stderr))) {
    return 'npm did not accept this run as the package\'s publisher: its trusted publisher on npmjs.com does not name this repository and this '
      + 'workflow file, or does not allow npm publish, or that setting expired unused. Nothing was uploaded. Correct the setting, then run this job again.';
  }
  return 'npm refused the upload for the reason above. Nothing was uploaded: a version is on the registry whole or not at all. Run this job again once it is fixed.';
}

/** The SHA-256 a build gave for its tarball against the one the downloaded tarball has; the problem, or null. */
export function digestProblem(expected: string | undefined, actual: string): string | null {
  if (expected === undefined || !/^[0-9a-f]{64}$/.test(expected)) return 'The build gave no SHA-256 for its tarball (64 lowercase hex characters).';
  return expected === actual ? null : `The tarball's SHA-256 is ${actual}, but the build packed ${expected}: it is not the file the build made.`;
}

/** One file of a package tarball: its bytes. */
export interface PackedFile { data: Uint8Array }

/**
 * The files of a package tarball, read from its bytes once unzipped, with nothing run and nothing written: exactly
 * the files named in `expected` (`PACKED_FILES` for the package), each a plain file. A link, a folder
 * entry, a path that leaves `package/`, a file not expected (an `.npmrc` would steer npm in that folder), a file
 * twice or a file missing is the problem returned.
 */
export function packedFiles(tar: Uint8Array, expected: readonly string[] = PACKED_FILES): { files: Map<string, PackedFile> } | { problem: string } {
  const text = (from: number, length: number): string => {
    const end = tar.subarray(from, from + length).indexOf(0);
    return new TextDecoder().decode(tar.subarray(from, from + (end < 0 ? length : end)));
  };
  const files = new Map<string, PackedFile>();
  for (let at = 0; at + 512 <= tar.length;) {
    if (tar.subarray(at, at + 512).every((byte) => byte === 0)) break;
    const prefix = text(at + 345, 155);
    const name = `${prefix ? `${prefix}/` : ''}${text(at, 100)}`;
    const size = Number.parseInt(text(at + 124, 12).trim() || '0', 8);
    const type = text(at + 156, 1);
    if (!Number.isFinite(size) || size < 0 || at + 512 + size > tar.length) return { problem: `The tarball is cut short or misstates the size of ${name}.` };
    if (type !== '0' && type !== '') return { problem: `The tarball holds ${name}, which is not a plain file (type ${type}).` };
    if (!expected.includes(name)) return { problem: `The tarball holds ${name}, which the package does not have.` };
    if (files.has(name)) return { problem: `The tarball holds ${name} twice.` };
    files.set(name, { data: tar.subarray(at + 512, at + 512 + size) });
    at += 512 + Math.ceil(size / 512) * 512;
  }
  const missing = expected.filter((name) => !files.has(name));
  return missing.length > 0 ? { problem: `The tarball lacks ${missing.join(', ')}.` } : { files };
}

/** The most the program may weigh, in bytes: twice the protocol, the live session and the list of what a page offers.
 *  The editor's engine or the catalogue's table in the bundle passes it a hundred times over. */
export const PROGRAM_CEILING = 256 * 1024;

/** What a secret looks like when one is written into a file: the tokens of the registry and of the hosts this project
 *  uses, a private key's first line, and an auth line of an npm configuration. Each has a fixed head no prose has. */
const CREDENTIAL_SHAPES: readonly [string, RegExp][] = [
  ['an npm token', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['an npm configuration\'s auth line', /_authToken\s*=|\/\/registry\.npmjs\.org\/:_/],
  ['a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/],
  ['a private key', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ['a cloud access key', /\b(?:AKIA|LTAI)[0-9A-Za-z]{16,}\b/],
  ['a model provider\'s key', /\bsk-(?:ant-|or-|proj-)?[A-Za-z0-9_-]{32,}\b/],
];

/** The kinds of credential `text` holds the shape of, none for text that holds none. */
export function credentialShapes(text: string): string[] {
  return CREDENTIAL_SHAPES.filter(([, shape]) => shape.test(text)).map(([kind]) => kind);
}

/**
 * Every fault of the package's files as packed, none for a clean package: the program starts with the line that lets
 * a system run it, weighs under the ceiling, names no module in an import statement but Node's own, and no file
 * holds the shape of a credential. Read from the files' bytes; nothing is run. `files` is `packedFiles`' reading.
 *
 * The import statements are the bundle's own: one starts a line with `import` or `export` and names its module after
 * `from`, over as many lines as it takes, which no string of the embedded list can do, since a string's line breaks
 * are escaped. A module loaded by a call is not looked for here: the build's job proves it by starting the packed
 * program in an empty folder, where no module but Node's own can be found.
 */
export function bundleProblems(files: ReadonlyMap<string, PackedFile>, program = `package/${PROGRAM_FILE}`): string[] {
  const problems: string[] = [];
  const text = (name: string): string => new TextDecoder().decode(files.get(name)?.data ?? new Uint8Array());
  const code = text(program);
  const size = files.get(program)?.data.length ?? 0;
  if (!code.startsWith(`${PROGRAM_FIRST_LINE}\n`)) problems.push(`The program does not begin with the line that runs it under Node (${PROGRAM_FIRST_LINE}).`);
  if (size > PROGRAM_CEILING) {
    problems.push(`The program is ${size} bytes, over the ceiling of ${PROGRAM_CEILING}: something of the editor's engine or the catalogue's table is in the bundle.`);
  }
  const named = [...code.matchAll(/^(?:import|export)\b[^;'"]*?\bfrom\s*["']([^"']+)["']/gm), ...code.matchAll(/^import\s*["']([^"']+)["']/gm)].map((match) => match[1]!);
  const foreign = [...new Set(named.filter((name) => !name.startsWith('node:')))];
  if (foreign.length > 0) problems.push(`The program imports ${foreign.join(', ')}: it may import Node's own modules alone, and has no dependency to take another from.`);
  for (const name of files.keys()) {
    const shapes = credentialShapes(text(name));
    if (shapes.length > 0) problems.push(`${name} holds what looks like ${shapes.join(' and ')}.`);
  }
  return problems;
}

/** Whether release `a` is a later version than `b`, where `b` may be a development build of its numbers (`2.5.7-dev`
 *  comes before `2.5.7`); false where either is no version. */
export function laterVersion(a: string, b: string): boolean {
  const read = (text: string): { numbers: number[]; dev: boolean } | undefined => {
    const match = /^(\d+)\.(\d+)\.(\d+)(-.+)?$/.exec(text.trim());
    return match ? { numbers: match.slice(1, 4).map(Number), dev: match[4] !== undefined } : undefined;
  };
  const one = read(a), other = read(b);
  if (!one || !other) return false;
  for (let i = 0; i < 3; i++) if (one.numbers[i] !== other.numbers[i]) return one.numbers[i]! > other.numbers[i]!;
  return other.dev && !one.dev;
}
