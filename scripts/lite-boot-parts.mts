import { createHash } from 'node:crypto';
import ts from 'typescript';

/** The global the part files fill and the app's script reads its long strings from. */
export const PARTS_GLOBAL = '__petitParts';

/** How a host's package splits its one script, so the entry page can show how much has arrived. */
export interface BootSplit {
  /** The shortest string literal that moves out of the script, in characters of source. */
  leastChars: number;
  /** About how large a part file grows before the next begins, in characters. */
  partChars: number;
}

export interface SplitScript {
  /** The script with each moved literal read from `PARTS_GLOBAL`. */
  code: string;
  /** The files that hold the moved literals; any order of running them fills the same table. */
  parts: { fileName: string; code: string }[];
}

/** Whether the literal `node` stands where any expression may: a property's name, a tagged template's
 *  text and a statement of its own (a directive) keep their literal. */
function movable(node: ts.Node, parent: ts.Node | undefined): boolean {
  if (!parent) return false;
  if ('name' in parent && parent.name === node) return false;
  return !ts.isTaggedTemplateExpression(parent) && !ts.isExpressionStatement(parent) && !ts.isImportDeclaration(parent) && !ts.isExportDeclaration(parent);
}

/**
 * Moves every string literal of `leastChars` or more out of the classic script `code` into part files
 * of about `partChars`, each literal's source kept as written; the script reads them from
 * `PARTS_GLOBAL`, so it runs once every part has. A script is mostly such strings (pictures, models,
 * copy), which leaves it a fraction of its size.
 */
export function splitScript(code: string, { leastChars, partChars }: BootSplit): SplitScript {
  const file = ts.createSourceFile('app.js', code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const found: { start: number; end: number }[] = [];
  const visit = (node: ts.Node, parent: ts.Node | undefined): void => {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && movable(node, parent)) {
      const start = node.getStart(file);
      if (node.end - start >= leastChars) found.push({ start, end: node.end });
      return;
    }
    ts.forEachChild(node, (child) => visit(child, node));
  };
  visit(file, undefined);
  found.sort((a, b) => a.start - b.start);

  const parts: SplitScript['parts'] = [];
  let rest = '';
  let at = 0;
  let open: string[] = [];
  let openChars = 0;
  const close = (): void => {
    if (!open.length) return;
    const body = `(function(p){${open.join('')}})(self.${PARTS_GLOBAL}||(self.${PARTS_GLOBAL}=[]));\n`;
    parts.push({ fileName: `part-${createHash('sha256').update(body).digest('hex').slice(0, 10)}.js`, code: body });
    open = [];
    openChars = 0;
  };
  found.forEach(({ start, end }, index) => {
    const literal = code.slice(start, end);
    // A keyword may stand against the literal's quote (`return"…"`), and would run on into the name.
    rest += code.slice(at, start) + (/[\w$]/.test(code[start - 1] ?? '') ? ' ' : '') + `${PARTS_GLOBAL}[${index}]`;
    at = end;
    open.push(`p[${index}]=${literal};`);
    openChars += literal.length;
    if (openChars >= partChars) close();
  });
  close();
  return { code: rest + code.slice(at), parts };
}
