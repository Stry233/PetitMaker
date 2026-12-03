/**
 * Every type size the interface draws comes from `ui/design/text-weight.ts`: the roles stand on the
 * closed `TYPE_SIZES` set, and a font size written anywhere under `ui/` or `lite/` reaches that module, directly
 * or through a constant or type of its own file, rather than being a number or a sum of its own. A size of 0
 * draws no text and is not a size. The scan reads each file's syntax tree, so a name is followed only
 * to the binding in scope and any arithmetic on a size is a size of its own.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import ts from 'typescript';
import { TEXT_ROLES, TYPE_SIZES } from '../../../ui/design/text-weight';
import { parseSource, posix, walkFiles } from '../../_support/source-graph';

const SRC = resolve(__dirname, '../../..');
const ROOTS = ['ui', 'lite'].map((dir) => resolve(SRC, dir));

/** The table's exports a size may be taken through. */
const TABLE: ReadonlySet<string> = new Set(['TEXT_ROLES', 'TYPE_SIZES', 'roleFont', 'roleSize', 'scaledRoleSize', 'mapMarkSize', 'INPUT_NO_ZOOM']);
/** How many same-file bindings a size may pass through on its way from the table. */
const HOPS = 3;
/** A size of 0 as a stylesheet or a style string writes it. */
const NO_SIZE = /^0(?:px)?$/;
/** `font-size:` in stylesheet text, with what follows it up to the declaration's end. */
const CSS_SIZE = /font-size\s*:\s*([^;}"'`]*)/g;
/** A `font` shorthand carrying a length. */
const FONT_LENGTH = /\d(?:px|em|rem)\b/;

const nameOf = (name: ts.Node): string | null =>
  ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name) ? name.text : null;

/** The initializer of the `const`/`let` named `name` in scope at `at`, the type a same-file alias
 *  names, or null for a parameter, a destructured binding or a name declared elsewhere. */
function bindingOf(at: ts.Node, name: string): ts.Node | null {
  for (let scope: ts.Node | undefined = at.parent; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === name)) return null;
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isModuleBlock(scope)) continue;
    for (const statement of scope.statements) {
      if (ts.isVariableStatement(statement)) {
        const hit = statement.declarationList.declarations.find((d) => ts.isIdentifier(d.name) && d.name.text === name);
        if (hit) return hit.initializer ?? null;
      } else if (ts.isTypeAliasDeclaration(statement) && statement.name.text === name) {
        return statement.type;
      }
    }
  }
  return null;
}

/** The identifier a member chain or call starts from: `TEXT_ROLES` of `TEXT_ROLES[role].px`. */
function rootOf(node: ts.Expression): ts.Expression {
  let at = node;
  while (ts.isPropertyAccessExpression(at) || ts.isElementAccessExpression(at) || ts.isCallExpression(at) || ts.isNonNullExpression(at)) at = at.expression;
  return at;
}

/** Whether the size `node` gives comes from the table: a table export, a member or call of one, a
 *  same-file binding to one, a choice between such sizes, a framer motion value interpolating
 *  between them, or 0. A sum, product or any other arithmetic is a size of its own. */
function reaches(node: ts.Node, hops = HOPS): boolean {
  const wrapped = ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node);
  if (wrapped) return reaches(node.expression, hops);
  if (ts.isNumericLiteral(node)) return node.text === '0';
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return NO_SIZE.test(node.text.trim());
  if (ts.isTemplateExpression(node)) {
    return node.head.text === '' && node.templateSpans.every((span) => /^(?:px)?$/.test(span.literal.text) && reaches(span.expression, hops));
  }
  if (ts.isConditionalExpression(node)) return reaches(node.whenTrue, hops) && reaches(node.whenFalse, hops);
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'useTransform') {
    const output = node.arguments[2];
    return !!output && ts.isArrayLiteralExpression(output) && output.elements.length > 0 && output.elements.every((e) => reaches(e, hops));
  }
  if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isCallExpression(node)) {
    const root = rootOf(node);
    if (!ts.isIdentifier(root)) return false;
    if (root.text === 'undefined' && root === node) return true;
    if (TABLE.has(root.text)) return true;
    const bound = hops > 0 ? bindingOf(root, root.text) : null;
    return !!bound && (root === node || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && reaches(bound, hops - 1);
  }
  if (ts.isTypeQueryNode(node)) return TABLE.has(ts.isIdentifier(node.exprName) ? node.exprName.text : '');
  if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
    const bound = hops > 0 ? bindingOf(node, node.typeName.text) : null;
    return !!bound && reaches(bound, hops - 1);
  }
  if (ts.isIndexedAccessTypeNode(node)) return reaches(node.objectType, hops);
  if (ts.isParenthesizedTypeNode(node)) return reaches(node.type, hops);
  return false;
}

/** Each `font-size:` in a stylesheet string or template whose value is neither 0 nor a table size. */
function cssStringSizes(node: ts.StringLiteral | ts.NoSubstitutionTemplateLiteral | ts.TemplateExpression): string[] {
  const chunks = ts.isTemplateExpression(node) ? [node.head.text, ...node.templateSpans.map((span) => span.literal.text)] : [node.text];
  const found: string[] = [];
  chunks.forEach((chunk, i) => {
    for (const m of chunk.matchAll(CSS_SIZE)) {
      const value = m[1]!.trim();
      const atEnd = m.index + m[0].length === chunk.length;
      // `font-size:${size}px`: the value is the expression the chunk ends at.
      const span = ts.isTemplateExpression(node) && atEnd && value === '' ? node.templateSpans[i] : undefined;
      if (span ? !reaches(span.expression) || !/^px\b/.test(span.literal.text) : !NO_SIZE.test(value)) found.push(`font-size: ${value || '${…}'}`);
    }
  });
  return found;
}

/** Every font size a source sets that does not reach the table, as `line: what`. */
function offendersIn(path: string, text: string): string[] {
  if (path.endsWith('.css')) {
    return [...text.matchAll(CSS_SIZE)].filter((m) => !NO_SIZE.test(m[1]!.trim()))
      .map((m) => `${text.slice(0, m.index).split('\n').length}: font-size: ${m[1]!.trim()}`);
  }
  const source = parseSource(path, text);
  const found: string[] = [];
  const report = (node: ts.Node, what: string): void => {
    found.push(`${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${what}`);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && nameOf(node.name) === 'fontSize') {
      if (!reaches(node.initializer)) report(node, node.getText(source));
    } else if (ts.isShorthandPropertyAssignment(node) && node.name.text === 'fontSize') {
      if (!reaches(node.name)) report(node, 'fontSize');
    } else if (ts.isPropertySignature(node) && nameOf(node.name) === 'fontSize') {
      if (!node.type || !reaches(node.type)) report(node, node.getText(source));
    } else if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && node.name.text === 'fontSize') {
      const value = node.initializer && ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
      if (!value || !reaches(value)) report(node, node.getText(source));
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isPropertyAccessExpression(node.left) && node.left.name.text === 'fontSize') {
      if (!reaches(node.right)) report(node, node.getText(source));
    } else if (ts.isPropertyAssignment(node) && nameOf(node.name) === 'font'
      && (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer)) && FONT_LENGTH.test(node.initializer.text)) {
      report(node, node.getText(source));
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
      for (const what of cssStringSizes(node)) report(node, what);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function offenders(): string[] {
  return ROOTS.flatMap((root) => walkFiles(root, { accept: /\.(?:tsx?|css)$/ }))
    .flatMap((file) => offendersIn(file, readFileSync(file, 'utf8')).map((hit) => `${posix(relative(SRC, file))}:${hit}`));
}

describe('the type sizes', () => {
  it('stands every role on one of the closed set of sizes', () => {
    const sizes = new Set<number>(Object.values(TYPE_SIZES));
    for (const [role, { px }] of Object.entries(TEXT_ROLES)) expect(sizes.has(px), `${role} at ${px}`).toBe(true);
  });

  it('keeps the set to distinct sizes from the 12 px floor up', () => {
    const sizes = Object.values(TYPE_SIZES);
    expect(new Set(sizes).size).toBe(sizes.length);
    expect(Math.min(...sizes)).toBe(12);
  });

  it('sets no font size under ui/ or lite/ outside the table', () => {
    expect(offenders()).toEqual([]);
  });

  it('finds the setters it checks, so the scan cannot pass by reading nothing', () => {
    const text = ROOTS.flatMap((root) => walkFiles(root)).map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(text.match(/\bfontSize\s*:/g)?.length ?? 0).toBeGreaterThan(20);
    expect(text).toMatch(/font-size\s*:/);
  });

  it('reads arithmetic on a table size as a size of its own, and follows a name only to its binding in scope', () => {
    const planted = [
      "const a = { fontSize: roleSize('body') * k };",
      'const b = { fontSize: TYPE_SIZES.head + 2 };',
      'const c = { fontSize: 15 };',
      "const d = <p style={{ fontSize: '15px' }} />;",
      'function e(size: number) { return { fontSize: size }; }',
      'function f() { const local = TYPE_SIZES.head; return 0; }\nconst g = { fontSize: local };',
      'const h = `p{font-size:14px}`;',
      "const i = { font: '700 14px sans-serif' };",
      "el.style.fontSize = '15px';",
      "const fine = { fontSize: roleSize('body'), x: { fontSize: TEXT_ROLES.chip.px }, y: { fontSize: 0 } };",
      "const BASE = TEXT_ROLES.head;\nconst alsoFine = { fontSize: BASE.px, z: { fontSize: big ? roleSize('lead') : roleSize('head') } };",
      'const css = `p{font-size:${TEXT_ROLES.small.px}px}`;',
      "const grown = { fontSize: scaledRoleSize('body', k) };",
    ].join('\n');
    expect(offendersIn('src/ui/x.tsx', planted).map((hit) => Number(hit.split(':')[0]))).toEqual([1, 2, 3, 4, 5, 7, 8, 9, 10]);
  });
});
