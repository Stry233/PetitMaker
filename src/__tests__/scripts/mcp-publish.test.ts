/**
 * The npm package's publication: what may be uploaded and from where. A wrong verdict here publishes
 * a development build, or a release under the wrong version, to every agent host that starts the
 * package, so each refusal is held by its reason.
 */
import { describe, expect, it } from 'vitest';
import {
  PACKED_FILES, PROGRAM_CEILING, PROGRAM_FILE, PROGRAM_FIRST_LINE, PUBLISH_NODE_FLOOR, PUBLISH_NPM_FLOOR, atLeast, bundleProblems, credentialShapes,
  digestProblem, githubRepository, laterVersion, packedFiles, programProblem, publicationProblems, publishedAlready, registryAnswer, registryUnreached,
  taggedVersion, uploadFailure,
  type PackedFile, type PublicationFacts,
} from '../../../scripts/mcp/publish-package-core.mts';
import { CONNECT_TOOL, PROGRAM_PACKAGE } from '../../agent/exec/live-wire';

const REPOSITORY = 'Stry233/PetitMaker';
const VERSION = '2.5.700';
const manifest = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: PROGRAM_PACKAGE, version: VERSION, type: 'module', bin: { [PROGRAM_PACKAGE]: `${PROGRAM_PACKAGE}.mjs` }, license: 'FSL-1.1-ALv2',
  repository: { type: 'git', url: `git+https://github.com/${REPOSITORY}.git` }, ...over,
});
/** A release's own tag run, as the workflow gives it to the script. */
const facts = (over: Partial<PublicationFacts> = {}): PublicationFacts => ({
  manifest: manifest(), programPresent: true, repository: REPOSITORY,
  ref: { type: 'tag', name: `v${VERSION}` }, node: '24.19.0', npm: '11.17.0', dryRun: false, ...over,
});
const refused = (over: Partial<PublicationFacts>): string => publicationProblems(facts(over)).join(' | ');

describe('the npm package\'s publication', () => {
  it('lets a release\'s own tag upload the version that tag names', () => {
    expect(publicationProblems(facts())).toEqual([]);
    expect(taggedVersion({ type: 'tag', name: `v${VERSION}` })).toBe(VERSION);
  });

  it('never uploads a development build, whatever the ref says', () => {
    for (const ref of [{ type: 'tag', name: 'v2.5.700-dev' }, { type: 'tag', name: `v${VERSION}` }, { type: 'branch', name: 'main' }]) {
      for (const dryRun of [false, true]) {
        expect(refused({ manifest: manifest({ version: '2.5.700-dev' }), ref, dryRun }), `${ref.name} ${dryRun}`).toContain('development build');
      }
    }
  });

  it('uploads only for a release tag: a branch, a pull request\'s ref and a tag of another form may only rehearse', () => {
    for (const ref of [{ type: 'branch', name: 'main' }, { type: 'branch', name: `v${VERSION}` }, { type: undefined, name: undefined }, { type: 'branch', name: '12/merge' }]) {
      expect(refused({ ref }), String(ref.name)).toContain('only for a release tag');
      expect(publicationProblems(facts({ ref, dryRun: true })), `rehearsing on ${String(ref.name)}`).toEqual([]);
    }
    for (const name of ['release', 'v2.5', `v${VERSION}-rc1`, `${VERSION}`, `v${VERSION}; echo`]) {
      expect(taggedVersion({ type: 'tag', name }), name).toBeUndefined();
      expect(refused({ ref: { type: 'tag', name } }), name).toContain('not a release tag');
    }
  });

  it('refuses a tag that names another version than the tree builds, in a rehearsal too', () => {
    for (const dryRun of [false, true]) expect(refused({ ref: { type: 'tag', name: 'v2.5.701' }, dryRun })).toContain('names version 2.5.701');
  });

  it('holds the package to the repository that publishes, letter for letter', () => {
    expect(githubRepository(`git+https://github.com/${REPOSITORY}.git`)).toBe(REPOSITORY);
    expect(githubRepository(`https://github.com/${REPOSITORY}`)).toBe(REPOSITORY);
    for (const other of ['https://gitlab.com/Stry233/PetitMaker', 'git@github.com:Stry233/PetitMaker.git', `https://github.com/${REPOSITORY}/tree/main`, undefined]) {
      expect(githubRepository(other), String(other)).toBeUndefined();
    }
    expect(refused({ repository: 'someone/PetitMaker' })).toContain('this job runs in someone/PetitMaker');
    expect(refused({ repository: REPOSITORY.toLowerCase() })).toContain('letter for letter');
    expect(refused({ manifest: manifest({ repository: undefined }) })).toContain('names no GitHub repository');
  });

  it('refuses a runner whose npm or Node cannot prove the run\'s identity, by a line that says which', () => {
    expect(atLeast(PUBLISH_NPM_FLOOR, PUBLISH_NPM_FLOOR)).toBe(true);
    expect(atLeast('11.5.0', PUBLISH_NPM_FLOOR)).toBe(false);
    expect(atLeast('11.10.0', PUBLISH_NPM_FLOOR)).toBe(true);
    expect(atLeast('12.0.0', PUBLISH_NPM_FLOOR)).toBe(true);
    expect(atLeast('(not found)', PUBLISH_NPM_FLOOR)).toBe(false);
    expect(refused({ npm: '11.3.0' })).toContain(`npm 11.3.0 is older than ${PUBLISH_NPM_FLOOR}`);
    expect(refused({ node: '20.19.0' })).toContain(`Node 20.19.0 is older than ${PUBLISH_NODE_FLOOR}`);
  });

  it('refuses a package that is not the one program: another name, dependencies, no program, no licence', () => {
    expect(refused({ manifest: manifest({ name: 'petitmaker' }) })).toContain('is named petitmaker');
    expect(refused({ manifest: manifest({ dependencies: { left: '1.0.0' } }) })).toContain('declares dependencies');
    expect(refused({ programPresent: false })).toContain('no program');
    expect(refused({ manifest: manifest({ license: undefined }) })).toContain('no licence');
    expect(refused({ manifest: manifest({ private: true }) })).toContain('private');
  });

  it('requires the built program to answer at the built version with the connect tool and the page\'s tools', () => {
    const tools = [{ name: CONNECT_TOOL }, { name: 'place_object' }];
    const expected = { version: VERSION, connectTool: CONNECT_TOOL };
    expect(programProblem({ version: VERSION, tools }, expected)).toBeNull();
    expect(programProblem({ version: '2.5.699', tools }, expected)).toContain('as version 2.5.699');
    expect(programProblem({ version: VERSION, tools: [{ name: CONNECT_TOOL }] }, expected)).toContain('lists no tool of the page');
    expect(programProblem({ version: VERSION, tools: undefined }, expected)).toContain('does not begin with');
  });

  it('reads a version the registry already has as done, one it lacks as to upload, and no answer as unknown', () => {
    expect(registryAnswer({ status: 0, stdout: `${VERSION}\n`, stderr: '' }, VERSION)).toBe('published');
    expect(registryAnswer({ status: 0, stdout: '', stderr: '' }, VERSION)).toBe('absent');
    expect(registryAnswer({ status: 1, stdout: '', stderr: 'npm error code E404\nnpm error 404 Not Found' }, VERSION)).toBe('absent');
    expect(registryAnswer({ status: 1, stdout: '', stderr: 'npm error code ECONNREFUSED' }, VERSION)).toBe('unknown');
    expect(registryAnswer({ status: null, stdout: '', stderr: '' }, VERSION)).toBe('unknown');
  });

  it('tells a version already published, a registry out of reach and a publisher npm did not accept apart, and none is the package\'s fault', () => {
    for (const said of ['npm error code E409', 'npm error code EPUBLISHCONFLICT', 'npm error You cannot publish over the previously published versions: 2.5.700.']) {
      expect(publishedAlready(said), said).toBe(true);
    }
    expect(publishedAlready('npm error code E403\nnpm error 403 Forbidden')).toBe(false);
    for (const code of ['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'E503']) expect(registryUnreached(`npm error code ${code}`), code).toBe(true);
    expect(registryUnreached('npm error code E403')).toBe(false);
    for (const code of ['ENEEDAUTH', 'E401', 'E403']) expect(uploadFailure(`npm error code ${code}`), code).toMatch(/publisher.*Nothing was uploaded.*Correct the setting/s);
    expect(uploadFailure('npm error code E404\nnpm error 404 Not Found - PUT https://registry.npmjs.org/petitmaker-mcp')).toContain('publisher');
    expect(uploadFailure('npm error code E400')).toMatch(/Nothing was uploaded.*whole or not at all/s);
  });

  it('reads a release as older than the registry\'s default only where it is: a development build of the same numbers comes first', () => {
    expect(laterVersion('2.5.701', '2.5.700')).toBe(true);
    expect(laterVersion('2.6.0', '2.5.999')).toBe(true);
    expect(laterVersion('2.5.668-dev', '2.5.700')).toBe(false);
    expect(laterVersion('2.5.700', '2.5.700-dev')).toBe(true);
    expect(laterVersion('2.5.700-dev', '2.5.700')).toBe(false);
    expect(laterVersion('2.5.700', '2.5.700')).toBe(false);
    for (const none of ['', 'latest', 'undefined']) expect(laterVersion(none, '2.5.700'), none).toBe(false);
  });

  it('refuses a manifest that holds what the build never writes: a script npm would run, a registry of its own', () => {
    expect(refused({ manifest: manifest({ scripts: { prepublishOnly: 'node x.js' } }) })).toContain('never writes: scripts');
    expect(refused({ manifest: manifest({ publishConfig: { registry: 'https://registry.example' } }) })).toContain('never writes: publishConfig');
  });
});

describe('the tarball the publishing job is handed', () => {
  const PROGRAM = `package/${PROGRAM_FILE}`;
  const EXPECTED = PACKED_FILES;
  // As the bundler writes it: the code's strings in double quotes, the embedded list's own quotes escaped.
  const CLEAN = PROGRAM_FIRST_LINE + '\nimport {\n\tcreateServer\n} from "node:http";\nvar offer = {\n\t"description": "Use require(\'x\') or import(\\"y\\") in a script, from \\"z\\"."\n};\n';
  /** One entry of a tar archive: a header block, then the data padded to the block. */
  function entry(name: string, text: string, type = '0', mode = '644'): Uint8Array {
    const data = new TextEncoder().encode(text);
    const block = new Uint8Array(512 + Math.ceil(data.length / 512) * 512);
    const put = (at: number, value: string): void => { block.set(new TextEncoder().encode(value), at); };
    put(0, name); put(100, mode.padStart(7, '0')); put(124, data.length.toString(8).padStart(11, '0')); put(156, type);
    block.set(data, 512);
    return block;
  }
  const tar = (...entries: Uint8Array[]): Uint8Array => {
    const out = new Uint8Array(entries.reduce((sum, part) => sum + part.length, 0) + 1024);
    let at = 0;
    for (const part of entries) { out.set(part, at); at += part.length; }
    return out;
  };
  const whole = (program = CLEAN): Uint8Array[] => [
    entry('package/package.json', '{}'), entry('package/README.md', '# readme'), entry('package/LICENSE', 'licence'), entry(PROGRAM, program, '0', '755'),
  ];
  const read = (archive: Uint8Array): Map<string, PackedFile> => {
    const got = packedFiles(archive, EXPECTED);
    if (!('files' in got)) throw new Error(got.problem);
    return got.files;
  };
  const problem = (archive: Uint8Array): string => { const got = packedFiles(archive, EXPECTED); return 'problem' in got ? got.problem : ''; };

  it('is taken only at the digest the build gave', () => {
    const digest = 'ab'.repeat(32);
    expect(digestProblem(digest, digest)).toBeNull();
    expect(digestProblem(digest, 'cd'.repeat(32))).toContain('not the file the build made');
    for (const none of [undefined, '', 'sha256:abcd', digest.toUpperCase()]) expect(digestProblem(none, digest), String(none)).toContain('gave no SHA-256');
  });

  it('is read as the package\'s four plain files, with their bytes', () => {
    const files = read(tar(...whole()));
    expect([...files.keys()].sort()).toEqual([...EXPECTED].sort());
    expect(new TextDecoder().decode(files.get(PROGRAM)!.data)).toBe(CLEAN);
  });

  it('is refused for a file the package does not have, a link, a path out of the package, a file twice or a file missing', () => {
    expect(problem(tar(...whole(), entry('package/.npmrc', 'registry=https://registry.example/')))).toContain('package/.npmrc, which the package does not have');
    expect(problem(tar(...whole(), entry('package/../outside', 'x')))).toContain('does not have');
    expect(problem(tar(...whole().slice(0, 3), entry(PROGRAM, '', '2')))).toContain('not a plain file');
    expect(problem(tar(...whole(), entry('package/LICENSE', 'again')))).toContain('twice');
    expect(problem(tar(...whole().slice(0, 3)))).toContain(`lacks ${PROGRAM}`);
    expect(problem(tar(...whole()).subarray(0, 700))).toMatch(/cut short|lacks/);
  });

  it('passes a clean program, whatever its descriptions say in prose', () => {
    expect(bundleProblems(read(tar(...whole())), PROGRAM)).toEqual([]);
  });

  it('is refused for a program whose import statements name anything but Node\'s own modules, each by its name', () => {
    const imports = (code: string): string => bundleProblems(read(tar(...whole(`${PROGRAM_FIRST_LINE}\n${code}\n`))), PROGRAM).join(' | ');
    expect(imports('import { build } from "vite";')).toContain('imports vite');
    expect(imports('import {\n\tbuild,\n\tpreview\n} from "vite";')).toContain('imports vite');
    expect(imports("import 'left-pad';")).toContain('imports left-pad');
    expect(imports('export { z } from "zod";')).toContain('imports zod');
    expect(imports('import { readFileSync } from "node:fs";\nimport {\n\tcreateServer\n} from "node:http";')).toBe('');
    // However the bundler quotes it, a call a tool's description writes out is prose: only a statement that starts a line is read.
    for (const prose of ['var d = { "description": "Use require(\\"fs\\") here." };', "var d = { 'description': 'Use require(\"fs\") or import(\"x\"), from \"y\".' };"]) {
      expect(imports(prose), prose).toBe('');
    }
  });

  it('is refused for a program over the ceiling or without the line that runs it', () => {
    const heavy = `${PROGRAM_FIRST_LINE}\n${'/* engine */'.repeat(Math.ceil(PROGRAM_CEILING / 12) + 1)}`;
    expect(bundleProblems(read(tar(...whole(heavy))), PROGRAM).join(' ')).toContain(`over the ceiling of ${PROGRAM_CEILING}`);
    expect(bundleProblems(read(tar(...whole('console.log(1);\n'))), PROGRAM).join(' ')).toContain('does not begin with the line');
  });

  it('is refused for a file that holds the shape of a credential, and not for prose about keys', () => {
    const shaped = ['npm_' + 'a1B2'.repeat(9), '//registry.npmjs.org/:_authToken=x', 'ghp_' + 'Z9'.repeat(18), '-----BEGIN OPENSSH PRIVATE KEY-----', 'sk-ant-' + 'k3'.repeat(20)];
    for (const text of shaped) {
      expect(credentialShapes(text), text.slice(0, 12)).not.toEqual([]);
      const files = read(tar(...whole().slice(0, 1), entry('package/README.md', `key: ${text}`), ...whole().slice(2)));
      expect(bundleProblems(files, PROGRAM).join(' '), text.slice(0, 12)).toContain('package/README.md holds what looks like');
    }
    for (const prose of ['Paste an API key from a model provider.', 'risk-free task-list sk-short npm_config_registry', 'the pairing code 1DWS-ABCD-EFGH-JKMN']) {
      expect(credentialShapes(prose), prose).toEqual([]);
    }
  });
});
