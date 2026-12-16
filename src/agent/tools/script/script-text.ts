/** A script's text read by position: what is code and what is string or comment, where its functions lie, and the rewriting that awaits every kit call that reaches a tool. */

/** The code with strings, template text and comments blanked, positions kept, so structure reads by index. */
function mask(code: string): string {
  const out = code.split('');
  const blank = (from: number, to: number): void => { for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' '; };
  /** Brace depths at which a template's `${` was opened: a `}` at that depth returns to its text. */
  const templates: number[] = [];
  let depth = 0;
  let i = 0;
  const text = (quote: string, from: number): number => {
    let k = from;
    while (k < code.length) {
      if (code[k] === '\\') { k += 2; continue; }
      if (code[k] === quote) return k + 1;
      if (quote === '`' && code[k] === '$' && code[k + 1] === '{') { blank(from, k); templates.push(depth); depth++; return -(k + 2); }
      if (quote !== '`' && code[k] === '\n') return k;
      k++;
    }
    return k;
  };
  const template = (from: number): void => {
    const end = text('`', from);
    if (end < 0) { i = -end; return; }
    blank(from, end);
    i = end;
  };
  while (i < code.length) {
    const ch = code[i]!;
    if (ch === '/' && code[i + 1] === '/') { const end = code.indexOf('\n', i); blank(i, end < 0 ? code.length : end); i = end < 0 ? code.length : end; continue; }
    if (ch === '/' && code[i + 1] === '*') { const end = code.indexOf('*/', i + 2); blank(i, end < 0 ? code.length : end + 2); i = end < 0 ? code.length : end + 2; continue; }
    if (ch === '\'' || ch === '"') { const end = text(ch, i + 1); blank(i, end); i = end; continue; }
    if (ch === '`') { out[i] = ' '; template(i + 1); continue; }
    if (ch === '{') depth++;
    if (ch === '}') {
      depth--;
      if (templates.length > 0 && templates[templates.length - 1] === depth) { templates.pop(); out[i] = ' '; template(i + 1); continue; }
    }
    i++;
  }
  return out.join('');
}

const OPEN = '([{', CLOSE = ')]}';

/** The index of the bracket closing the one at `open`, or -1. */
function closing(masked: string, open: number): number {
  let depth = 0;
  for (let k = open; k < masked.length; k++) {
    if (OPEN.includes(masked[k]!)) depth++;
    else if (CLOSE.includes(masked[k]!) && --depth === 0) return k;
  }
  return -1;
}

/** The index of the bracket opening the one closed at `close`, or -1. */
function opening(masked: string, close: number): number {
  let depth = 0;
  for (let k = close; k >= 0; k--) {
    if (CLOSE.includes(masked[k]!)) depth++;
    else if (OPEN.includes(masked[k]!) && --depth === 0) return k;
  }
  return -1;
}

/** `block` is the index of the brace that opens a body in braces; an arrow with an expression body has none. */
interface Fn { start: number; bodyStart: number; bodyEnd: number; name?: string; isAsync: boolean; needs: boolean; block?: number }

const IDENT = /[\w$]/;

/** Every function of the script: where `async` would go, its body's span and the name it is called by. */
function functionsOf(masked: string): Fn[] {
  const fns: Fn[] = [];
  const declaredAs = (before: string): string | undefined => /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*$/.exec(before)?.[1];
  for (const m of masked.matchAll(/\b(async\s+)?function\b\s*\*?\s*([A-Za-z_$][\w$]*)?\s*\(/g)) {
    const paren = m.index + m[0].length - 1;
    const end = closing(masked, paren);
    if (end < 0) continue;
    const brace = masked.slice(end + 1).search(/\S/) + end + 1;
    if (masked[brace] !== '{') continue;
    const bodyEnd = closing(masked, brace);
    if (bodyEnd < 0) continue;
    const name = m[2] ?? declaredAs(masked.slice(0, m.index));
    fns.push({ start: m.index, bodyStart: brace, bodyEnd, name, isAsync: m[1] !== undefined, needs: false, block: brace });
  }
  for (const m of masked.matchAll(/=>/g)) {
    let k = m.index - 1;
    while (k >= 0 && /\s/.test(masked[k]!)) k--;
    let start: number;
    if (masked[k] === ')') start = opening(masked, k);
    else { while (k >= 0 && IDENT.test(masked[k]!)) k--; start = k + 1; }
    if (start < 0) continue;
    const lead = /async\s*$/.exec(masked.slice(0, start));
    const head = lead ? lead.index : start;
    let body = m.index + 2;
    while (body < masked.length && /\s/.test(masked[body]!)) body++;
    let bodyEnd: number;
    if (masked[body] === '{') bodyEnd = closing(masked, body);
    else {
      // An expression body ends at the first separator outside its own brackets.
      let depth = 0;
      bodyEnd = masked.length;
      for (let j = body; j < masked.length; j++) {
        const ch = masked[j]!;
        if (OPEN.includes(ch)) depth++;
        else if (CLOSE.includes(ch)) { if (depth === 0) { bodyEnd = j; break; } depth--; }
        else if (depth === 0 && (ch === ',' || ch === ';')) { bodyEnd = j; break; }
        else if (depth === 0 && ch === '\n' && !/^\s*[.?:+\-*/&|=<>]/.test(masked.slice(j + 1)) && !/[([{,=+\-*/&|?:<>!]\s*$/.test(masked.slice(0, j))) { bodyEnd = j; break; }
      }
    }
    if (bodyEnd < 0) continue;
    fns.push({
      start: head, bodyStart: body - 1, bodyEnd, name: declaredAs(masked.slice(0, head)), isAsync: lead !== null, needs: false,
      ...(masked[body] === '{' ? { block: body } : {}),
    });
  }
  return fns;
}

/**
 * The script with every kit call that reaches a tool awaited, and each function holding one made
 * async and awaited in turn, so a script written as plain calls runs them in order and reads their
 * results. Line breaks are kept, so an error's line is the script's.
 */
/** The kit global a function's own error is handed to. */
const FAIL = '__fail';

export function awaited(code: string, asyncNames: readonly string[]): string {
  const masked = mask(code);
  const fns = functionsOf(masked);
  const names = new Set(asyncNames);
  const inserts = new Map<number, string>();
  const add = (pos: number, text: string, after = false): void => { inserts.set(pos, after ? `${inserts.get(pos) ?? ''}${text}` : `${text}${inserts.get(pos) ?? ''}`); };
  const seen = new Set<number>();
  for (let round = 0; round < 6; round++) {
    const before = names.size;
    const pattern = new RegExp(`(?<![.\\w$])(?:tools\\s*\\.\\s*[A-Za-z_]\\w*|${[...names].map((n) => n.replace(/\$/g, '\\$')).join('|')})\\s*\\(`, 'g');
    for (const m of masked.matchAll(pattern)) {
      if (seen.has(m.index)) continue;
      seen.add(m.index);
      const lead = masked.slice(0, m.index);
      if (/\bfunction\s*\*?\s*$/.test(lead) || /\bawait\s*$/.test(lead) || /\bnew\s+$/.test(lead)) continue;
      const end = closing(masked, m.index + m[0].length - 1);
      if (end < 0) continue;
      // A method written as name(args) { ... } is a definition, not a call.
      if (/^\s*\{/.test(masked.slice(end + 1)) && /[,{]\s*$/.test(lead)) continue;
      const inner = fns.filter((f) => f.bodyStart < m.index && m.index < f.bodyEnd).sort((a, b) => b.bodyStart - a.bodyStart)[0];
      if (inner) inner.needs = true;
      const chained = /^\s*(\.|\[|\()/.test(masked.slice(end + 1));
      if (!chained) { add(m.index, 'await '); continue; }
      // A statement that opens with a bracket joins the line above it unless a semicolon parts them.
      const prev = /(\S)\s*\n\s*$/.exec(lead)?.[1];
      const guard = prev !== undefined && /[\w$\]'"`]/.test(prev) ? ';' : '';
      add(m.index, `${guard}(await `);
      add(end + 1, ')', true);
    }
    for (const f of fns) if ((f.needs || f.isAsync) && f.name) names.add(f.name);
    if (names.size === before) break;
  }
  for (const f of fns) if (f.needs && !f.isAsync) add(f.start, 'async ');
  // An async function the script does not await would lose its error to no reader, so each hands its own to the run.
  for (const f of fns) {
    if (!f.needs && !f.isAsync) continue;
    if (f.block !== undefined) { add(f.block + 1, 'try {'); add(f.bodyEnd, `} catch (__e) { ${FAIL}(__e); }`, true); }
    else { add(f.bodyStart + 1, '{ try { return ('); add(f.bodyEnd, `); } catch (__e) { ${FAIL}(__e); } }`, true); }
  }
  let out = '';
  let from = 0;
  for (const pos of [...inserts.keys()].sort((a, b) => a - b)) {
    out += code.slice(from, pos) + inserts.get(pos)!;
    from = pos;
  }
  return out + code.slice(from);
}
