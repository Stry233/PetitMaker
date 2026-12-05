/**
 * The layer rules of `scripts/layers.mts` as a dependency-cruiser rule set, and the cruise that
 * holds `src/` to it. Every rule is built from `LAYERS`, `APART_LAYERS` and `LEAF_RANKS`; the
 * allowlisted type-only upward edges are the exceptions of the type-only rules. Paths are
 * repository-relative, as dependency-cruiser reports them with `baseDir` at the repository root.
 */
import { cruise, type DependencyType, type ICruiseResult, type IRegularForbiddenRuleType, type IViolation } from 'dependency-cruiser';
import { APART_LAYERS, LAYERS, LAYER_RANK, LEAF_RANKS, type Layer } from '../../../scripts/layers.mts';
import { REPO } from './source-graph';

/** Dependency types the compiler erases: `import type`, `export type` and `import('…')` types. */
const TYPE_ONLY: DependencyType[] = ['type-only', 'type-import'];

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const anyOf = (patterns: readonly string[]): string => patterns.map((p) => `(?:${p})`).join('|');

/** A module path regex for a src-relative module without its extension, or a folder ending in `/`. */
const modulePattern = (srcRel: string): string =>
  srcRel.endsWith('/') ? `^src/${escape(srcRel)}` : `^src/${escape(srcRel)}\\.(?:tsx?|m?js)$`;

/** The root files of `src/` and `src/lite/`. */
const ENTRY_PATTERN = '^src/[^/]+$|^src/lite/';

const leaves: ReadonlyArray<{ pattern: string; layer: Layer }> =
  Object.entries(LEAF_RANKS).map(([prefix, layer]) => ({ pattern: modulePattern(prefix), layer }));

/** The paths of every layer `keep` admits, as a dependency-cruiser `path`/`pathNot` pair: their
 *  folders and the leaves ranked with them, less the leaves ranked elsewhere. */
function layerPaths(keep: (layer: Layer) => boolean): { path: string; pathNot?: string } {
  const layers = LAYERS.flat().filter(keep);
  const path = anyOf([
    ...layers.map((layer) => (layer === 'entry' ? ENTRY_PATTERN : `^src/${layer}/`)),
    ...leaves.filter((leaf) => keep(leaf.layer)).map((leaf) => leaf.pattern),
  ]);
  const others = leaves.filter((leaf) => !keep(leaf.layer)).map((leaf) => leaf.pattern);
  return others.length ? { path, pathNot: anyOf(others) } : { path };
}

const inPaths = ({ path, pathNot }: { path: string; pathNot?: string }, file: string): boolean =>
  new RegExp(path).test(file) && !(pathNot && new RegExp(pathNot).test(file));

/** The layer a repository path ranks with under the rules below, or null for a path in none. */
export function layerOfPath(file: string): Layer | null {
  return LAYERS.flat().find((layer) => inPaths(layerPaths((l) => l === layer), file)) ?? null;
}

const rank = (layer: Layer): number => LAYER_RANK.get(layer)!;

/** `importer -> target` keys of the allowlist split into their parts; the target has no extension
 *  and may name a folder's index. */
function splitEdge(key: string): { from: string; to: string } {
  const [from, to] = key.split(' -> ') as [string, string];
  return { from, to };
}

/** The module an allowlisted target names, as a file or a folder's index, never a same-stem sibling. */
const targetPattern = (to: string): string => `^${escape(to)}(?:\\.(?:tsx?|m?js)|/index\\.(?:tsx?|m?js))$`;

/** The forbidden rules: no import joins an apart pair; no runtime import points up; no type-only
 *  import points up unless `typeOnlyUpward` lists it; tools reach the store, toasts and held keys
 *  only through `ToolContext`. */
function layerRules(typeOnlyUpward: Readonly<Record<string, string>>): IRegularForbiddenRuleType[] {
  const rules: IRegularForbiddenRuleType[] = [];
  for (const [a, b] of APART_LAYERS) {
    for (const [x, y] of [[a, b], [b, a]] as const) {
      rules.push({
        name: `apart:${x}->${y}`,
        comment: `${x} and ${y} stand apart (APART_LAYERS): no import joins them, type-only included`,
        severity: 'error',
        from: layerPaths((l) => l === x),
        to: layerPaths((l) => l === y),
      });
    }
  }
  const listed = Object.keys(typeOnlyUpward).map(splitEdge);
  for (const group of LAYERS.slice(0, -1)) {
    const r = rank(group[0]);
    const name = group.join('+');
    const from = layerPaths((l) => rank(l) === r);
    const above = layerPaths((l) => rank(l) > r);
    rules.push({
      name: `upward:${name}`,
      comment: `${name} imports only from its own layer or below (scripts/layers.mts:LAYERS)`,
      severity: 'error',
      from,
      to: { ...above, dependencyTypesNot: TYPE_ONLY },
    });
    const importers = [...new Set(listed.map((e) => e.from))].filter((file) => inPaths(from, file));
    rules.push({
      name: `upward-type-only:${name}`,
      comment: `a type-only import from ${name} that points up is listed with its reason in repo/import-direction-allowlist.json`,
      severity: 'error',
      from: importers.length ? { path: from.path, pathNot: anyOf([...(from.pathNot ? [from.pathNot] : []), ...importers.map((f) => `^${escape(f)}$`)]) } : from,
      to: { ...above, dependencyTypes: TYPE_ONLY },
    });
    for (const importer of importers) {
      const allowed = listed.filter((e) => e.from === importer).map((e) => targetPattern(e.to));
      rules.push({
        name: `upward-type-only:${importer}`,
        comment: `a type-only import that points up is listed with its reason in repo/import-direction-allowlist.json`,
        severity: 'error',
        from: { path: `^${escape(importer)}$` },
        to: { path: above.path, pathNot: anyOf([...(above.pathNot ? [above.pathNot] : []), ...allowed]), dependencyTypes: TYPE_ONLY },
      });
    }
  }
  rules.push(
    {
      name: 'relative-resolves',
      comment: 'a relative import names a file, so the layer rules can place it',
      severity: 'error',
      from: { path: '^src/' },
      to: { path: '^\\.', couldNotResolve: true },
    },
    {
      name: 'tools-no-store',
      comment: 'a tool gets the store\'s facts through ToolContext (editor/session/tool-wiring.ts), never the store',
      severity: 'error',
      from: { path: '^src/tools/' },
      to: { path: modulePattern('state/store') },
    },
    {
      name: 'tools-no-toast-or-held-key',
      comment: 'a tool posts toasts and reads held keys through the host, never itself',
      severity: 'error',
      from: { path: '^src/tools/' },
      to: {
        path: anyOf(['platform/channels/toast-bus', 'state/keymap/held', 'platform/input/held-keys'].map(modulePattern)),
        dependencyTypesNot: TYPE_ONLY,
      },
    },
  );
  return rules;
}

/** Each allowlisted edge that is not a type-only import pointing up in `result`. */
export function staleTypeOnlyEdges(result: ICruiseResult, typeOnlyUpward: Readonly<Record<string, string>>): string[] {
  return Object.keys(typeOnlyUpward).filter((key) => {
    const { from, to } = splitEdge(key);
    const layer = layerOfPath(from);
    const target = new RegExp(targetPattern(to));
    const deps = result.modules.find((m) => m.source === from)?.dependencies ?? [];
    return !deps.some((d) => {
      const toLayer = layerOfPath(d.resolved);
      return target.test(d.resolved) && d.dependencyTypes.some((t) => TYPE_ONLY.includes(t))
        && layer !== null && toLayer !== null && rank(toLayer) > rank(layer);
    });
  });
}

/** Cruises `src/` (tests excluded) against `layerRules`. */
export async function cruiseLayers(typeOnlyUpward: Readonly<Record<string, string>>): Promise<ICruiseResult> {
  const reporting = await cruise(['src'], {
    baseDir: REPO,
    exclude: { path: '(?:^|/)__tests__/' },
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    validate: true,
    ruleSet: { forbidden: layerRules(typeOnlyUpward) },
  });
  return reporting.output as ICruiseResult;
}

/** Each error-severity violation in `result` as one line: the rule, the edge and the rule's reason. */
export function describeViolations(result: ICruiseResult): string[] {
  const comments = new Map((result.summary.ruleSetUsed?.forbidden ?? []).map((rule) => [rule.name, rule.comment]));
  return result.summary.violations
    .filter((v: IViolation) => v.rule.severity === 'error')
    .map((v) => `${v.rule.name}: ${v.from} -> ${v.to} (${comments.get(v.rule.name) ?? ''})`);
}
