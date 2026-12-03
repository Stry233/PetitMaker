/**
 * An operation that speaks to the user can only ever have one caller. These modules run below the
 * layer that knows what a toast is, and the import check is what keeps it that way: it resolves
 * each import edge to the module it loads, so a renamed binding or a moved module cannot slip past.
 */
import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import ts from 'typescript';
import { SRC, globalReads, importEdges, modulePath, parseSource, resolveModule, srcRelative, walkFiles } from '../_support/source-graph';

/** What an operation's code must not do, read from its syntax tree: a call by name (a bare name or a
 *  method of that name) or a global it reads, `globalThis` and `self` included. */
const FORBIDDEN: readonly { calls?: RegExp; global?: string; why: string }[] = [
  { calls: /^showToast$/, why: 'shows a toast' },
  { calls: /^translate\w*$/, why: 'localizes its own message' },
  { global: 'window', why: 'reaches for the window' },
  { global: 'document', why: 'reaches for the document' },
];

/** The names `file` calls, bare or as a method: `showToast` of `showToast(…)` and of `bus.showToast(…)`. */
function calledNames(file: string, text?: string): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee)) out.push(callee.text);
      else if (ts.isPropertyAccessExpression(callee)) out.push(callee.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(parseSource(file, text));
  return out;
}

/** Every way `file` speaks for itself, as `why`. */
function narrations(file: string, text?: string): string[] {
  const calls = calledNames(file, text);
  const globals = globalReads(file, FORBIDDEN.flatMap((f) => f.global ?? []), text);
  return FORBIDDEN.filter((f) => (f.calls ? calls.some((name) => f.calls!.test(name)) : globals.includes(f.global!))).map((f) => f.why);
}

/** The modules an operation must not load at runtime, src-relative without extension. */
const FORBIDDEN_MODULES: readonly { test: (module: string) => boolean; why: string }[] = [
  { test: (m) => m === 'platform/channels/toast-bus', why: 'shows a toast' },
  { test: (m) => m.startsWith('i18n/'), why: 'localizes its own message' },
  { test: (m) => m.startsWith('ui/'), why: 'reaches into the UI' },
];
/** Packages an operation must not import. */
const FORBIDDEN_PACKAGES = [{ test: (spec: string) => spec === 'react' || spec.startsWith('react/') || spec === 'react-dom', why: 'imports React' }];

const filesUnder = (dir: string): string[] => walkFiles(dir);

/** The src-relative module, without extension, a relative specifier of `file` loads. */
const moduleOf = (file: string, spec: string): string | null => {
  const target = resolveModule(file, spec);
  return target ? modulePath(srcRelative(target)) : null;
};
/** The modules `file` loads at runtime, dynamic imports included. */
const runtimeModules = (file: string): string[] =>
  importEdges(file).filter((e) => !e.typeOnly).flatMap((e) => moduleOf(file, e.spec) ?? []);

describe('operations stay silent', () => {
  it('never narrates its own result', () => {
    const roots = [join(SRC, 'editor/operations'), join(SRC, 'tools/generation/run'), join(SRC, 'tools/macros'), join(SRC, 'tools/objects')];
    const offenders: string[] = [];
    for (const root of roots) {
      for (const file of filesUnder(root)) {
        for (const why of narrations(file)) offenders.push(`${srcRelative(file)} ${why}`);
        const modules = runtimeModules(file);
        for (const { test, why } of FORBIDDEN_MODULES) {
          if (modules.some(test)) offenders.push(`${srcRelative(file)} ${why}`);
        }
        const specs = importEdges(file).map((e) => e.spec);
        for (const { test, why } of FORBIDDEN_PACKAGES) {
          if (specs.some(test)) offenders.push(`${srcRelative(file)} ${why}`);
        }
      }
    }
    expect(offenders.sort()).toEqual([]);
  });

  it('takes the editor as a port, never the live context itself (editor/operations)', () => {
    const offenders = filesUnder(join(SRC, 'editor/operations')).filter((file) => runtimeModules(file).includes('editor/session/context'));
    expect(offenders.map(srcRelative)).toEqual([]);
  });

  it('never runs a pipeline (editor/operations): the editor\'s wiring and the surfaces run them', () => {
    const offenders = filesUnder(join(SRC, 'editor/operations')).filter((file) => runtimeModules(file).some((m) => m.startsWith('pipelines/')));
    expect(offenders.map(srcRelative)).toEqual([]);
  });

  // The broader tool-store boundary is enforced by repo/import-direction.contract.test.ts.
  it('never imports the store at runtime (editor/operations, the generation run and tools/macros)', () => {
    const roots = [join(SRC, 'editor/operations'), join(SRC, 'tools/generation/run'), join(SRC, 'tools/macros')];
    const offenders: string[] = [];
    for (const root of roots) {
      for (const file of filesUnder(root)) {
        if (runtimeModules(file).includes('state/store')) offenders.push(srcRelative(file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('resolves what an edge loads, whatever the binding is called', () => {
    const file = join(SRC, 'editor/operations/example.ts');
    const text = [
      "import { batchStore as run } from '../../state/store';",
      "import { showToast as say } from '../../platform/channels/toast-bus';",
      "import type { I18nKey } from '../../i18n/keys';",
      "const t = () => import('../../i18n/context');",
    ].join('\n');
    const loaded = importEdges(file, text).filter((e) => !e.typeOnly).flatMap((e) => moduleOf(file, e.spec) ?? []);
    expect(loaded).toEqual(['state/store', 'platform/channels/toast-bus', 'i18n/context']);
  });

  it('reads narration from code, through globalThis and self too, and not from comments or strings', () => {
    const file = join(SRC, 'editor/operations/example.ts');
    expect(narrations(file, "// showToast(x) and window.alert\nconst s = 'document.title';")).toEqual([]);
    expect(narrations(file, 'bus.showToast(m); i18n.translateFor(l)(k);')).toEqual(['shows a toast', 'localizes its own message']);
    expect(narrations(file, 'globalThis.window.alert(1); self.document.title;')).toEqual(['reaches for the window', 'reaches for the document']);
    expect(narrations(file, 'const at = window;')).toEqual(['reaches for the window']);
  });
});
