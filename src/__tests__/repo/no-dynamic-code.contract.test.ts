/**
 * The app is served under a content policy that refuses to compile text as code, so shipped source
 * never asks for it: no `eval`, no `Function` constructor, no constructor read off a value (a
 * function's is the `Function` constructor under another name), no timer given a string to run.
 * Code the model writes runs in the script engine (`agent/tools/script/engine.ts`) instead.
 */
import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { globalReads, parseSource, sourceFiles, srcRelative } from '../_support/source-graph';

const TIMERS: ReadonlySet<string> = new Set(['setTimeout', 'setInterval']);

/** The ways a module could turn text into code, as `what (line)`; `text` stands for the file's contents where given. */
function dynamicCode(file: string, text?: string): string[] {
  const source = parseSource(file, text);
  const out: string[] = globalReads(file, ['eval', 'Function'], text);
  const at = (node: ts.Node): number => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'constructor') out.push(`.constructor (${at(node)})`);
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === 'constructor') {
      out.push(`['constructor'] (${at(node)})`);
    }
    if (ts.isCallExpression(node)) {
      const callee = ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression;
      const first = node.arguments[0];
      if (ts.isIdentifier(callee) && TIMERS.has(callee.text) && first !== undefined && (ts.isStringLiteralLike(first) || ts.isTemplateExpression(first))) {
        out.push(`${callee.text} with a string (${at(node)})`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

describe('shipped source compiles no text as code', () => {
  it('no module evaluates a string, builds a function from one, reads a constructor or hands a timer a string', () => {
    const offenders = sourceFiles().flatMap((file) => dynamicCode(file).map((what) => `${srcRelative(file)}: ${what}`));
    expect(offenders).toEqual([]);
  });

  it('the scan finds each form it forbids', () => {
    const found = (text: string): string[] => dynamicCode('/probe.ts', text);
    expect(found("eval('1');")).toEqual(['eval']);
    expect(found("new Function('return 1');")).toEqual(['Function']);
    expect(found('Object.getPrototypeOf(async () => 1).constructor;')).toEqual(['.constructor (1)']);
    expect(found("print['constructor'];")).toEqual(["['constructor'] (1)"]);
    expect(found("window.setTimeout('tick()', 10);")).toEqual(['setTimeout with a string (1)']);
    expect(found('setTimeout(() => tick(), 10);')).toEqual([]);
  });
});
