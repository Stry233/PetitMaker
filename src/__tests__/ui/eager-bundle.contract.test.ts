/**
 * What the app downloads before anyone asks for anything. The LLM SDKs, the panel column, three.js
 * and the non-English locales stay off the first load only while no static import reaches them, so
 * this walks the static graph from `main.tsx` as a bundler does: a dynamic `import()` is a lazy chunk
 * and stops the walk, and `import type` is erased. A worker's walk follows its dynamic imports too:
 * its build emits every chunk they reach, and the warm schedule fetches each of them.
 */
import { describe, it, expect } from 'vitest';
import { dirname, relative, resolve } from 'node:path';
import { LOCALES } from '../../core/model/locale';
import { SRC, posix, resolveModule, runtimeSpecifiers, sourceFiles, sourceText, srcRelative, staticSpecifiers } from '../_support/source-graph';

/** Modules no first load may reach, with what makes each one heavy. */
const MUST_STAY_LAZY: ReadonlyArray<readonly [string, string]> = [
  ['agent/providers/anthropic.ts', 'the Anthropic SDK'],
  ['agent/providers/openai.ts', 'the OpenAI SDK'],
  ['ui/agent/column/PanelColumn.tsx', 'the tool layer and the provider adapters, behind the panel'],
  ['view/map3d/scene/map-renderer.ts', 'three.js'],
  ['config/catalog/models.ts', 'the 3D model table, a loader per sidecar, which travels with the scene and fetches each model on first draw'],
  ...LOCALES.filter((locale) => locale !== 'en').map((locale) =>
    [`i18n/locales/${locale}.ts`, 'a locale\'s interface table, fetched when the editor first shows that locale'] as const),
];

/** Each entry's graph, walked once for every test that reads it, keyed by entry and reach. */
const graphs = new Map<string, ReadonlyMap<string, string[]>>();

/** Every source file `entry` reaches through static specifiers (with `lazy`, dynamic imports too), as src-relative paths. */
function eagerGraph(entry = 'main.tsx', { lazy = false } = {}): ReadonlyMap<string, string[]> {
  const cacheKey = `${lazy ? 'lazy' : 'eager'}:${entry}`;
  const known = graphs.get(cacheKey);
  if (known) return known;
  const seen = new Map<string, string[]>(); // file -> the chain that reached it
  const walk = (file: string, chain: string[]): void => {
    const key = srcRelative(file);
    if (seen.has(key)) return;
    const here = [...chain, key];
    seen.set(key, here);
    for (const spec of (lazy ? runtimeSpecifiers : staticSpecifiers)(file)) {
      const next = resolveModule(file, spec);
      if (next) walk(next, here);
    }
  };
  walk(resolve(SRC, entry), []);
  graphs.set(cacheKey, seen);
  return seen;
}

describe('the first load', () => {
  it('does not reach the modules that are meant to arrive later', () => {
    const graph = eagerGraph();
    const found = MUST_STAY_LAZY
      .filter(([path]) => graph.has(path))
      // The chain names the import that has to become dynamic.
      .map(([path, why]) => `${path} (${why}) via ${graph.get(path)!.join(' -> ')}`);
    expect(found).toEqual([]);
  });

  it('reaches a pipeline only through its light doors, never its implementation', () => {
    const graph = eagerGraph();
    const doors = [
      ...sourceFiles(resolve(SRC, 'pipelines')).map(srcRelative).filter((path) => /^pipelines\/[a-z-]+\/(?:(?:[a-z]+-)?facts|loaders)\.ts$/.test(path)),
      // The content checks' entries start each check's worker on first use, so they load no matcher or model;
      // `text-check.ts` is the text check's alone.
      'pipelines/moderation/index.ts', 'pipelines/moderation/text-check.ts',
    ];
    const light = new Set(doors.flatMap((door) => [...eagerGraph(door).keys()]));
    const found = [...graph.keys()]
      .filter((path) => path.startsWith('pipelines/') && !light.has(path))
      .map((path) => `${path} via ${graph.get(path)!.join(' -> ')}`);
    expect(graph.has('pipelines/stylize/facts.ts')).toBe(true);
    expect(found).toEqual([]);
  });

  it('walks a graph that is really there, so a rename cannot quietly pass it', () => {
    const graph = eagerGraph();
    expect(graph.has('ui/shell/Shell.tsx')).toBe(true);
    // The character is eager (it stands on the entrance plate), so reaching it proves the walk
    // follows the shell's imports.
    expect(graph.has('ui/agent/character/CharacterHost.tsx')).toBe(true);
    expect(graph.has('ui/agent/character/Character.tsx')).toBe(true);
    // The panel it opens is behind a lazy import.
    expect(graph.has('ui/agent/PanelShell.tsx')).toBe(false);
  });
});

/** Every module worker entry the app spawns, read from its `new Worker(new URL(...))` sites. */
function workerEntries(): string[] {
  const out = new Set<string>();
  for (const path of sourceFiles()) {
    for (const m of sourceText(path).matchAll(/new Worker\(\s*new URL\(\s*['"]([^'"]+)['"]/g)) {
      out.add(posix(relative(SRC, resolve(dirname(path), m[1]!))));
    }
  }
  return [...out].sort();
}

describe('the workers', () => {
  it('never reach the 3D model table: each worker pays for every module it reaches, lazily or not', () => {
    const entries = workerEntries();
    expect(entries).toContain('tools/generation/run/candidate.worker.ts');
    // The map check reaches its OCR only through a dynamic import, so this proves the walk follows them.
    expect(eagerGraph('pipelines/moderation/map/review.worker.ts', { lazy: true }).has('pipelines/moderation/map/ocr.ts')).toBe(true);
    const found = entries.flatMap((entry) => {
      const graph = eagerGraph(entry, { lazy: true });
      return graph.has('config/catalog/models.ts') ? [`${entry} via ${graph.get('config/catalog/models.ts')!.join(' -> ')}`] : [];
    });
    expect(found).toEqual([]);
  });
});

describe('the assistant panel chunk', () => {
  it('loads neither SDK: a request fetches the one its provider speaks', () => {
    const graph = eagerGraph('ui/agent/column/PanelColumn.tsx');
    expect(graph.has('agent/exec/runner.ts')).toBe(true);
    const found = ['agent/providers/anthropic.ts', 'agent/providers/openai.ts']
      .filter((path) => graph.has(path))
      .map((path) => `${path} via ${graph.get(path)!.join(' -> ')}`);
    expect(found).toEqual([]);
  });
});
