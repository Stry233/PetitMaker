/**
 * No interaction source may compare a pointer button, or a mask of the buttons held, to a number.
 *
 * Which buttons navigate the camera, and which held button a drag needs, would otherwise be written
 * out by hand file by file, and a reintroduced literal is invisible in review. Everything goes
 * through `view/interaction/press/pointer-buttons`, which holds the values and is the one file
 * exempt. The scan reads each file's syntax tree: a `button` or `buttons` read compared with a
 * number, masked with one, or switched over numeric cases is an offender.
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { join } from 'node:path';
import { REPO, parseSource, repoFiles, sourceText } from '../../_support/source-graph';

const ROOT = 'src/view/interaction';
const OWNER = 'src/view/interaction/press/pointer-buttons.ts';

const COMPARISONS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken,
]);
const MASKS: ReadonlySet<ts.SyntaxKind> = new Set([ts.SyntaxKind.AmpersandToken, ts.SyntaxKind.BarToken, ts.SyntaxKind.CaretToken]);

const bare = (node: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) ? bare(node.expression) : node);
const isNumber = (node: ts.Expression): boolean => {
  const at = bare(node);
  return ts.isNumericLiteral(at) || (ts.isPrefixUnaryExpression(at) && ts.isNumericLiteral(at.operand));
};
/** `e.button`, `e.buttons`, or a local named `button` or `buttons`. */
const isButtonRead = (node: ts.Expression, names: readonly string[]): boolean => {
  const at = bare(node);
  const name = ts.isPropertyAccessExpression(at) ? at.name.text : ts.isIdentifier(at) ? at.text : null;
  return name !== null && names.includes(name);
};

/** Each place `text` compares, masks or switches over a pointer button with a number, as `line: code`. */
function literalButtons(path: string, text: string): string[] {
  const source = parseSource(path, text);
  const found: string[] = [];
  const report = (node: ts.Node): void => {
    found.push(`${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${node.getText(source)}`);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      const pair = (names: readonly string[]): boolean =>
        (isButtonRead(node.left, names) && isNumber(node.right)) || (isNumber(node.left) && isButtonRead(node.right, names));
      if ((COMPARISONS.has(kind) && pair(['button', 'buttons'])) || (MASKS.has(kind) && pair(['buttons']))) report(node);
    } else if (ts.isSwitchStatement(node) && isButtonRead(node.expression, ['button', 'buttons'])
      && node.caseBlock.clauses.some((clause) => ts.isCaseClause(clause) && isNumber(clause.expression))) {
      report(node.expression);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('pointer button literals', () => {
  it('are absent from the interaction sources', () => {
    const files = repoFiles(ROOT).filter((path) => path !== OWNER);
    expect(files.length).toBeGreaterThan(20);
    expect(files.flatMap((path) => literalButtons(path, sourceText(join(REPO, path))).map((hit) => `${path}:${hit}`))).toEqual([]);
  });

  it('reads a button compared, a mask tested or a switch over numbered cases, and leaves the named helpers alone', () => {
    const planted = [
      'if (e.button === 0) a();',
      'if (2 !== event.button) b();',
      'if ((e.buttons & 1) !== 0) c();',
      'if (e.buttons === 0) d();',
      'if (e.buttons > 0) f();',
      'switch (e.button) { case 1: g(); }',
      'const held = buttons | 4;',
      'if (e.button === PRIMARY_BUTTON && holdsPrimary(e.buttons) && !holdsNoButton(e.buttons) && isNavButton(e.button)) h();',
      'const count = e.detail === 2;',
    ].join('\n');
    expect(literalButtons('src/view/interaction/x.ts', planted).map((hit) => Number(hit.split(':')[0]))).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});
