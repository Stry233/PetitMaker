/**
 * How the unit files split. A file runs in Node unless it opens with a `// @vitest-environment jsdom`
 * docblock, a file in a shared folder runs in a module graph it shares with the other files of its
 * worker unless it shows a sign of needing a fresh one, a `.slow.` file runs in the slow tier
 * instead of `npm run test:run`, a `.contract.` file, which reads the source tree as text, runs in
 * the contracts project of `npm run guards`, and a test of the repository's tooling runs in the tooling
 * project of `npm run test:tooling`, outside every product tier.
 */
import { describe, it, expect } from 'vitest';
import { globSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { CONTRACTS, SHARED_UNIT_FILES, SLOW, TOOLING, UNIT_EXCLUDE } from '../../../vitest.config';
import { importEdges, parseSource, resolveScript } from '../_support/source-graph';

const ROOT = resolve(__dirname, '../../..');
const UNIT = globSync(['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.{ts,tsx,mts}'], { cwd: ROOT })
  .map((p) => p.split('\\').join('/'))
  .filter((p) => !/\.e2e\./.test(p) && !p.startsWith('src/__tests__/perf/'));
const text = new Map(UNIT.map((p) => [p, readFileSync(join(ROOT, p), 'utf8') as string]));
const DOCBLOCK = /^\/\/ @vitest-environment (\S+)$/m;
/** Testing Library imports that render into a document; `act` alone runs anywhere. */
const RENDERS = /import\s*\{[^}]*\b(render|renderHook|screen|fireEvent|within|waitFor)\b[^}]*\}\s*from '@testing-library\/react'|from '@testing-library\/user-event'/;
const jsdom = (p: string): boolean => DOCBLOCK.exec(text.get(p)!)?.[1] === 'jsdom';

/** The `vi` calls that replace a module, the clock, a global or the environment, or reload the graph. */
const SWAPS: ReadonlySet<string> = new Set([
  'mock', 'doMock', 'hoisted', 'importActual', 'importMock', 'useFakeTimers', 'setSystemTime', 'stubGlobal', 'stubEnv', 'resetModules',
]);
/** The `vi.<name>(…)` calls of `p`, read from its syntax tree. */
function runnerCalls(p: string): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'vi') out.push(node.expression.name.text);
    ts.forEachChild(node, visit);
  };
  visit(parseSource(join(ROOT, p), text.get(p)));
  return out;
}

const SUPPORT = join(ROOT, 'src/__tests__/');
const SOURCE_GRAPH = join(SUPPORT, '_support/source-graph.ts');
const STORE = join(ROOT, 'src/state/store.ts');
/** The repository scripts `file` loads at runtime, dynamic imports included; packages and JSON name none. */
const runtimeModules = (file: string): string[] =>
  importEdges(file).filter((e) => !e.typeOnly).flatMap((e) => resolveScript(file, e.spec) ?? []);
/** Whether `file` loads the editor store, itself or through the test support it loads. */
function reachesStore(file: string, seen = new Set<string>()): boolean {
  if (seen.has(file)) return false;
  seen.add(file);
  return runtimeModules(file).some((m) => m === STORE || (m.startsWith(SUPPORT) && reachesStore(m, seen)));
}
const contract = (p: string): boolean => /\.contract\.test\./.test(p);
const readsSourceGraph = (p: string): boolean => text.get(p)!.includes('source-graph') && runtimeModules(join(ROOT, p)).includes(SOURCE_GRAPH);

describe('test environments', () => {
  it('declares an environment only as the first line, and only jsdom or node', () => {
    const offenders = UNIT.filter((p) => {
      const m = DOCBLOCK.exec(text.get(p)!);
      return m && (!['jsdom', 'node'].includes(m[1]!) || m.index !== 0);
    });
    expect(offenders).toEqual([]);
  });

  it('runs every file that renders through Testing Library in jsdom', () => {
    const offenders = UNIT.filter((p) => RENDERS.test(text.get(p)!) && DOCBLOCK.exec(text.get(p)!)?.[1] !== 'jsdom');
    expect(offenders).toEqual([]);
  });
});

describe('shared module graphs', () => {
  it('shares no file that declares jsdom, mocks a module, fakes the clock or touches the store', () => {
    expect(SHARED_UNIT_FILES.every((p) => text.has(p))).toBe(true);
    expect(SHARED_UNIT_FILES.filter(jsdom)).toEqual([]);
    expect(SHARED_UNIT_FILES.filter((p) => runnerCalls(p).some((name) => SWAPS.has(name)))).toEqual([]);
    expect(SHARED_UNIT_FILES.filter((p) => reachesStore(join(ROOT, p)))).toEqual([]);
  });

  it('reads a store import through test support as touching the store', () => {
    expect(reachesStore(join(SUPPORT, '_support/store.ts'))).toBe(true);
    expect(reachesStore(SOURCE_GRAPH)).toBe(false);
  });

  it('keeps the editing tools, the editor layer, the view input layer and the UI isolated', () => {
    const interactive = /^src\/__tests__\/(editor|ui|view\/interaction|tools\/(?!generation\/|placement\/))/;
    expect(SHARED_UNIT_FILES.filter((p) => interactive.test(p))).toEqual([]);
  });
});

describe('source contracts', () => {
  const contracts = UNIT.filter(contract);

  it('names a contract every test that loads nothing but the source graph and test support', () => {
    const textOnly = UNIT.filter((p) => !contract(p) && !/\.slow\./.test(p) && readsSourceGraph(p)
      && runtimeModules(join(ROOT, p)).every((m) => m.startsWith(SUPPORT)));
    expect(textOnly).toEqual([]);
  });

  it('keeps every contract a Node test of the source graph that swaps nothing', () => {
    expect(contracts.length).toBeGreaterThan(20);
    expect(contracts.filter((p) => !readsSourceGraph(p) || jsdom(p) || /\.slow\./.test(p))).toEqual([]);
    expect(contracts.filter((p) => runnerCalls(p).some((name) => SWAPS.has(name)))).toEqual([]);
  });

  it('runs the contracts in their own project, in npm run guards, and nowhere else', () => {
    const projected = globSync(CONTRACTS, { cwd: ROOT }).map((q) => q.split('\\').join('/'));
    expect(contracts.filter((p) => !projected.includes(p))).toEqual([]);
    expect(CONTRACTS.every((glob) => UNIT_EXCLUDE.includes(glob))).toBe(true);
    expect(SHARED_UNIT_FILES.filter(contract)).toEqual([]);
    const scripts = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;
    expect(scripts.guards).toMatch(/\bvitest run --project contracts\b/);
  });
});

const matching = (globs: string[]): string[] => globSync(globs, { cwd: ROOT }).map((q) => q.split('\\').join('/'));
/** The tests of the repository's own scripts and of the design evaluation. */
const tooling = (p: string): boolean => p.startsWith('scripts/') || p.startsWith('src/__tests__/_support/design-eval/');

describe('test tiers', () => {
  const slow = UNIT.filter((p) => /\.slow\./.test(p));

  it('keeps the slow tier out of the fast projects and nowhere else', () => {
    expect(SLOW.every((glob) => UNIT_EXCLUDE.includes(glob))).toBe(true);
    expect(SHARED_UNIT_FILES.filter((p) => /\.slow\./.test(p))).toEqual([]);
    expect(slow.filter((p) => !tooling(p) && !matching(SLOW).includes(p))).toEqual([]);
  });

  it('runs the tooling\'s tests in their own project, outside every product tier', () => {
    const projected = matching(TOOLING);
    expect(UNIT.filter((p) => tooling(p) && !contract(p) && !projected.includes(p))).toEqual([]);
    expect(projected.filter((p) => !tooling(p))).toEqual([]);
    expect(matching(SLOW).filter(tooling)).toEqual([]);
    expect(TOOLING.every((glob) => UNIT_EXCLUDE.includes(glob))).toBe(true);
    expect(SHARED_UNIT_FILES.filter(tooling)).toEqual([]);
    const scripts = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;
    expect(scripts['test:tooling']).toBe('vitest run --project tooling');
    expect(scripts['test:run']).toBe("vitest run --project 'unit-*'");
  });

  it('names a withheld slow test so the export still withholds it', () => {
    expect(UNIT.filter((p) => /\.internal\.slow\./.test(p))).toEqual([]);
  });
});
