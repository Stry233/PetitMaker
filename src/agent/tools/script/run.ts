/**
 * run_script: the one build tool of script mode. The code is the body of an async function whose
 * only names are the kit's (`api.ts`); it never receives the job's dependencies. The script runs in
 * an engine of its own (`engine.ts`), which holds nothing of the page but those names.
 */
import type { AgentToolDeps, ScriptSession } from '../deps';
import { obj, req, str } from '../schema';
import { defineTool, type ToolOutcome } from '../spec';
import { quotedText } from '../feedback';
import type { HistoryEntry } from '../../../core/commands/command-apply';
import { STAGED_CAUSE } from '../../../core/commands/events';
import { freeToWrite, ownStep, takeBackOne } from '../stroke';
import type { StepWork } from '../../core/types';
import { ASYNC_NAMES, createScriptApi, type ScriptHost } from './api';
import type { NestedCall } from './context';
import { compileScript, scriptLine, type CompiledScript } from './engine';
import { copyData, inKitWords } from './membrane';

/** The most printed text one run returns. */
const PRINT_CAP = 6000;
/** The most a run returns of the lines no print read. */
const UNREAD_CAP = 12_000;
/** The most text one run returns in all: the result goes to the model whole and stays in the session's log. */
const RESULT_CAP = 24_000;
/** The most of an error's message, and of one line of the script, that a result quotes. */
const MESSAGE_CAP = 2000;
const LINE_CAP = 300;
/** How long a script may run, the time its pictures take to render and its questions wait for an answer left out. */
const SCRIPT_MS = 20_000;
/** Past this the run is abandoned whatever it waits on but the user's answer. */
const HANG_MS = 120_000;
/** How long an ended script's last kit work may take to finish, the user's answer left out, before the result is read without it. */
const DRAIN_MS = 30_000;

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

function awaited(code: string, asyncNames: readonly string[]): string {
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

async function compile(code: string, names: readonly string[], kitMs: () => number, store: object): Promise<CompiledScript | { error: string }> {
  try {
    const rewritten = await compileScript(awaited(code, [...ASYNC_NAMES]), names, kitMs, store);
    if (!('error' in rewritten)) return rewritten;
  } catch { /* the script as written is tried next */ }
  // The script as written: its calls still run in order, though it cannot read a result it did not await.
  return compileScript(code, names, kitMs, store);
}

/** `size` is how much the script printed; `text` may hold less of it. */
const cap = (text: string, size: number): string => (size <= PRINT_CAP
  ? text
  : `${text.slice(0, PRINT_CAP)}\n[cut: ${size - PRINT_CAP} of ${size} printed characters are not shown; print less, or a smaller rectangle]`);


/** A result's whole text, whatever a script put into its parts. */
const bounded = (content: string): string => (content.length <= RESULT_CAP
  ? content
  : `${content.slice(0, RESULT_CAP)}\n[cut: ${content.length - RESULT_CAP} more characters of this result are not shown]`);

/** Lines that differ only in their cells said once, with how many more there were. */
function alike(lines: readonly string[]): string[] {
  const groups = new Map<string, string[]>();
  for (const line of lines) {
    const key = String(line).replace(/\(\d+,\d+\)/g, '()');
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  return [...groups.values()].flatMap((group) => (group.length > 3 ? [group[0]!, `  (and ${group.length - 1} more like it, at other cells)`] : group));
}

/** The tool the kit's own readings (look, at, fits, find) stand for in a run's work: they read the map without a call. */
const KIT_READING = 'inspect_region';

/** The most catalog ids one tool's entry of a run's work keeps. */
const WORK_ITEMS = 6;

/** The run's calls by tool, in the order each tool was first called: what the record says the script did. */
function workOf(journal: readonly NestedCall[]): StepWork[] {
  const work = new Map<string, StepWork>();
  for (const call of journal) {
    if (!call.write && call.failed) continue;
    const entry = work.get(call.name) ?? { name: call.name, ...(call.write ? { write: true as const } : {}), calls: 0, cells: 0, objects: 0 };
    work.set(call.name, entry);
    if ((call.write && !call.landed) || call.halted) continue;
    entry.calls += 1;
    entry.cells += call.cells;
    entry.objects += call.objects;
    for (const named of call.items) {
      const id = named.slice(0, 80);
      if (entry.items?.includes(id) || (entry.items?.length ?? 0) >= WORK_ITEMS) continue;
      entry.items = [...(entry.items ?? []), id];
    }
  }
  return [...work.values()];
}

/** The session's record of its runs, which a failed run leaves as the run made it; the rest is put back. */
const RUN_RECORD = new Set(['runs', 'undone', 'running', 'heldOff']);

async function runScript(deps: AgentToolDeps, host: ScriptHost, code: string): Promise<ToolOutcome> {
  const session: ScriptSession = deps.script ?? { role: 'lead', store: {}, legendShown: false, runs: [], undone: [], running: false, heldOff: 0 };
  // What a script that throws is rolled back to: what the kit itself keeps in the session, copied here; the script's own
  // writes into S are undone from the record the engine keeps of them.
  const before = copyData(Object.fromEntries(Object.entries(session).filter(([key]) => key !== 'store' && !RUN_RECORD.has(key))));
  // Every stroke of this script is recorded under this work, so the history itself says which steps are the script's own: a step
  // of the user's is never one, whenever it lands.
  const mark = {};
  const own = ownStep({ work: mark });
  const base = deps.getExecutor().getUndoEntries();
  // Nothing of this script uses the job's executor once its result is read, so a call the step gave up waiting for cannot land later.
  let sealed = false;
  let fence: { of: object; door: object } | undefined;
  const fenced: AgentToolDeps = {
    ...deps,
    work: mark,
    // The views flash a staged change as it arrives.
    onFlash: undefined,
    getExecutor: () => {
      const real = deps.getExecutor();
      if (fence?.of !== real) {
        const bound = new Map<PropertyKey, unknown>();
        fence = {
          of: real,
          door: new Proxy(real, {
            get(target, key) {
              if (sealed) throw new Error('the script has ended; this call did not run');
              const value = Reflect.get(target, key, target) as unknown;
              if (typeof value !== 'function') return value;
              // A script's commands land within moments of each other: the views show them in the order they were made.
              const call = value as (...args: unknown[]) => unknown;
              if (!bound.has(key)) bound.set(key, (...args: unknown[]) => target.withCause(STAGED_CAUSE, () => call.apply(target, args)));
              return bound.get(key);
            },
          }),
        };
      }
      return fence.door as ReturnType<AgentToolDeps['getExecutor']>;
    },
  };
  const api = createScriptApi(fenced, host, session, 'script');
  const names = Object.keys(api.globals);
  const compiled = await compile(code, names, () => api.workedMs(), session.store);
  if ('error' in compiled) {
    return { isError: true, content: bounded(`The script did not parse, so nothing ran. ${quotedText(compiled.error, MESSAGE_CAP, true)}`), detail: { cells: 0, objects: 0, work: [] } };
  }
  let thrown: unknown;
  let failed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Rejects once `ms` have passed that the kit did not spend waiting for the user's answer. */
  const expiry = (ms: number, message: string): Promise<never> => new Promise((_, reject) => {
    const from = Date.now() - api.waitedMs();
    const arm = (wait: number): void => {
      timer = setTimeout(() => {
        const left = ms - (Date.now() - api.waitedMs() - from);
        if (left > 0) arm(Math.max(left, 1000));
        else reject(new Error(message));
      }, wait);
    };
    arm(ms);
  });
  const started = Date.now();
  api.deadline(() => compiled.spent() || Date.now() - started > SCRIPT_MS + api.pictureMs() + api.waitedMs());
  session.running = true;
  try {
    await Promise.race([
      (async () => { await compiled.run(names.map((n) => api.globals[n])); await api.drain(); })(),
      expiry(HANG_MS, 'the script did not finish and was stopped'),
    ]);
  } catch (err) {
    // A function that handed its error over ended the script there; what broke after it is a consequence.
    thrown = inKitWords(api.failure() ?? err);
    failed = true;
  } finally {
    clearTimeout(timer);
  }
  api.close();
  // Kit work in hand finishes before the result is read. Work that waits on a promise of the script's which
  // never settles is left behind: freeing the script fails that promise, and the work ends on its own.
  try { await Promise.race([api.drain(), expiry(DRAIN_MS, 'kit work outlasted its script')]); } catch { /* the first error is the one reported */ } finally { clearTimeout(timer); }
  compiled.dispose();
  sealed = true;
  session.running = false;
  const halt = api.halt();
  // A script that throws leaves nothing of its own: the entries its calls left are taken back for good, and the session reads as
  // before it ran. Nothing else is: where a step that is not the script's sits above one of them, or the script changed what the
  // map's history does not hold, all stands and the result says so. One a gate ended keeps what it had done.
  let takenBack = false;
  let restored = false;
  let stands: 'beyond' | 'by hand' | 'held' | 'part' | undefined;
  let meanwhile = false;
  const executor = deps.getExecutor();
  // What became of the writes that landed is read from the history, never from the journal: the user may have undone one
  // by hand, or a Show me that ended may have taken the history back past it, while the script ran.
  const lost = { undone: new Set<NestedCall>(), gone: new Set<NestedCall>() };
  const readLost = (): void => {
    const up = new Set(executor.getUndoEntries());
    const down = new Set(executor.getRedoEntries());
    // An entry this job's own undo took back reads as its journal has it, whether a redo can still reach it or a later write ended that.
    const taken = deps.takenBack;
    const ownUndo = (entry: HistoryEntry): boolean => taken?.has(entry) === true && (!down.has(entry) || taken.get(entry) === executor.takeOf(entry));
    lost.undone.clear(); lost.gone.clear();
    for (const call of api.journal) {
      const left = call.entries ?? [];
      if (!call.write || !call.landed || left.length === 0 || left.some((entry) => up.has(entry) || ownUndo(entry))) continue;
      (left.some((entry) => down.has(entry)) ? lost.undone : lost.gone).add(call);
    }
  };
  // What the script changed beyond the map's history, which no take-back of the map reaches.
  const ran = api.journal.filter((c) => !c.failed && !c.halted && !c.withheld);
  const beyond = [
    ...(ran.some((c) => c.landed && host.facts.annotates(c.name)) ? ['the planning annotations'] : []),
    ...(ran.some((c) => host.facts.delivers(c.name)) ? ['the app, through an app action'] : []),
  ];
  if (failed && !halt) {
    const standing = (): number => executor.getUndoEntries().filter((entry) => own(executor.sourceOf(entry))).length;
    // A press the user holds changes nothing, so it is no reason for the script's writes to stay: what is owed back waits
    // for the press to end, and is left only where Stop or the wait's bound cut it short.
    const free = beyond.length > 0 || standing() === 0 || await freeToWrite(deps, true);
    const mine = standing();
    readLost();
    if (beyond.length > 0) stands = 'beyond';
    else if (!free) stands = 'held';
    // Taking an entry back takes the steps beside the map above it too, so a step of the user's among them holds everything.
    else if (executor.ownOnTop(own) < mine) stands = 'by hand';
    else {
      let left = mine;
      while (left > 0 && takeBackOne(executor, own, true) === 'taken') left--;
      if (left > 0) stands = executor.heldOpen() ? 'held' : 'part';
      else { takenBack = mine > 0; restored = true; }
    }
    if (restored) {
      const fields = session as unknown as Record<string, unknown>;
      for (const key of Object.keys(session)) if (key !== 'store' && !RUN_RECORD.has(key)) delete fields[key];
      Object.assign(session, before);
      compiled.restore();
    }
    const below = executor.getUndoEntries();
    meanwhile = below.length !== base.length || below.some((entry, i) => entry !== base[i]);
  }
  // A run that left entries is one step of `undo` from the wire, back to the first of them.
  const first = executor.getUndoEntries().findIndex((entry) => own(executor.sourceOf(entry)));
  if (first >= 0) { session.runs.push(first); session.undone.length = 0; }
  if (!failed || halt) readLost();

  const writeCalls = api.journal.filter((c) => c.write);
  const landed = writeCalls.filter((c) => c.landed);
  const away = (c: NestedCall): boolean => lost.undone.has(c) || lost.gone.has(c);
  const kept = takenBack ? [] : landed.filter((c) => !away(c));
  const writes = `${landed.length} write${landed.length > 1 ? 's' : ''}`;
  const some = (n: number, one: string, many: string): string => `${n} ${n > 1 ? many : one}`;
  // What the history says of the writes that no longer stand though nothing of the assistant's took them back; empty where none.
  const lostNote = lost.undone.size + lost.gone.size === 0 ? '' : ` Of the ${writes}, ${[
    ...(lost.undone.size > 0 ? [`${some(lost.undone.size, 'was', 'were')} undone by hand meanwhile (a redo by hand would bring ${lost.undone.size > 1 ? 'them' : 'it'} back)`] : []),
    ...(lost.gone.size > 0 ? [`${some(lost.gone.size, 'is', 'are')} no longer in the map's history (it was taken back past ${lost.gone.size > 1 ? 'them' : 'it'} meanwhile, as when a Show me ends)`] : []),
  ].join(' and ')}.`;
  const cells = kept.reduce((n, c) => n + c.cells, 0), objects = kept.reduce((n, c) => n + c.objects, 0);
  const printed = api.printed();
  const silent = alike(api.unread());
  const parts: string[] = [];
  if (halt) {
    const line = scriptLine(thrown);
    const source = line !== undefined ? code.split('\n')[line - 1]?.trim() : undefined;
    parts.push(`The script ended${line !== undefined ? ` at line ${line}` : ''}: ${halt.note} (${halt.name}).${source ? `\n  ${line} | ${quotedText(source, LINE_CAP, true)}` : ''}`);
    parts.push(landed.length === 0 ? 'Nothing had been written to the map.'
      : lostNote ? `${writes} had landed before it; the rest of the script did not run.${lostNote}`
        : `${writes} had landed before it and stay on the map; the rest of the script did not run.`);
    if (halt.why === 'declined') parts.push('Continue without that call, or ask what the user would prefer.');
    if (printed) parts.push(`Printed before it:\n${cap(printed, api.printedSize())}`);
  } else if (failed) {
    const line = scriptLine(thrown);
    // Only an error or a plain value words itself; a kit value thrown as it is would be worded by the page's own code.
    const worded = typeof thrown === 'function' || (typeof thrown === 'object' && thrown !== null) ? 'the script threw a value that is not an error'
      : thrown === null || thrown === undefined ? 'the script threw no error value' : String(thrown);
    const message = quotedText(thrown instanceof Error ? `${thrown.name === 'Error' ? '' : `${thrown.name}: `}${compiled.plain(thrown.message)}` : worded, MESSAGE_CAP);
    const source = line !== undefined ? code.split('\n')[line - 1]?.trim() : undefined;
    parts.push(`Script error${line !== undefined ? ` at line ${line}` : ''}: ${message}${source ? `\n  ${line} | ${quotedText(source, LINE_CAP, true)}` : ''}`);
    const n = landed.length;
    const outside = beyond.join(' and ');
    // Nothing of the script stands: what stood was taken back, and the rest had left the history before it.
    const cleared = restored && (takenBack || n - lost.undone.size - lost.gone.size === 0);
    parts.push(n === 0
      ? restored ? 'Nothing had been written to the map. S is as it was before this script.'
        : stands === 'beyond' ? `Nothing had been written to the map. The script changed ${outside}: that stays as the script left it, and S keeps what the script stored.`
          : 'Nothing had been written to the map.'
      : cleared && lostNote
        ? `${writes} had landed before it.${takenBack ? ` ${some(n - lost.undone.size - lost.gone.size, 'was', 'were')} taken back.` : ''}${lostNote} `
          + 'Nothing of this script stands on the map, and S is as it was before this script. Correct it and send the whole script again.'
        : takenBack
          ? meanwhile
            ? `${writes} had landed before it and ${n > 1 ? 'were' : 'was'} taken back; what was changed by hand meanwhile stays, and S is as it was before this script. Correct it and send the whole script again.`
            : `${writes} had landed before it and ${n > 1 ? 'were' : 'was'} taken back: the map and S are as they were before this script. Correct it and send the whole script again.`
          : stands === 'beyond' ? `${writes} had landed before it and ${n > 1 ? 'stay' : 'stays'}: the script changed ${outside}, which taking the map back does not reach, so nothing was taken back, `
            + `and S keeps what the script stored.${lostNote} Look at what stands before you continue.`
            : stands === 'by hand' ? `${writes} had landed before it and ${n > 1 ? 'stay' : 'stays'} on the map: the map or the selection was changed meanwhile, by hand or by other work, above what the script wrote, `
              + `so nothing was taken back, and S keeps what the script stored.${lostNote}`
              : stands === 'held' ? `${writes} had landed before it and ${n > 1 ? 'are' : 'is'} still on the map: the user was still holding an edit on the map when the wait for it ended, so nothing was taken back, `
                + `and S keeps what the script stored.${lostNote} Take them back with undo before anything else is built on them.`
                : stands === 'part' ? `${writes} had landed before it and could not all be taken back: part of what the script wrote stays on the map, and S keeps what it stored.${lostNote} Look at the map before you continue.`
                  : `${writes} had landed before it and stay on the map; the rest of the script did not run.${restored ? ' S is as it was before this script.' : ''}`);
    if (printed) parts.push(`Printed before the error:\n${cap(printed, api.printedSize())}`);
  } else if (printed) parts.push(cap(printed, api.printedSize()));
  if (silent.length > 0) {
    const unread = silent.join('\n');
    const shown = unread.length <= UNREAD_CAP
      ? unread
      : `${unread.slice(0, UNREAD_CAP)}\n[cut: ${unread.length - UNREAD_CAP} of ${unread.length} characters of these lines are not shown; print the results you need]`;
    parts.push(`${printed || failed ? 'Not printed:\n' : ''}${shown}`);
  }
  if (parts.length === 0) parts.push('The script ran and printed nothing; print(...) what you need to read.');
  const everyRefused = !halt && writeCalls.length > 0 && landed.length === 0;
  // Every edit the script tried was held back for the plan the job owes: it stands as declined, not as failed.
  const withheld = everyRefused && writeCalls.every((c) => c.withheld);
  const held = api.withheld();
  if (held !== undefined) parts.push(held);
  else if (!failed && everyRefused) parts.push('No write of this script landed.');
  // A script that ended well says what stands now where that is less than its lines say landed.
  if (!failed && !halt && lostNote) parts.push(`${lostNote.trim()} The lines above say what each write did when it ran. Look at the map before you build on it.`);
  // What was taken back landed nothing: the record names what the run tried and counts none of it.
  const work = workOf(api.journal.map((c) => (c.write && (takenBack || away(c)) ? { ...c, landed: false } : c)));
  // A run that ended well without one call still read the map, through the kit's own readings.
  if (work.length === 0 && !failed && !halt) work.push({ name: KIT_READING, calls: 1, cells: 0, objects: 0 });
  const image = api.image();
  const scene = api.scene();
  return {
    isError: !halt && (failed || everyRefused),
    content: bounded(parts.join('\n')),
    // The model's own picture where it reads one, else the picture its look left for the record.
    ...(image ? { image: { dataUrl: image } } : scene ? { scene: { dataUrl: scene } } : {}),
    detail: {
      // Counted even at zero: a script that landed nothing is no edit to the loop's counters.
      cells, objects: Math.max(objects, kept.length > 0 && cells === 0 ? 1 : 0),
      work,
      ...(halt ? { halted: halt.why } : {}),
      ...(withheld ? { withheld: true as const } : {}),
      ...(api.verified() ? { verified: true as const } : {}),
      ...(api.sketched() ? { sketched: true as const } : {}),
    },
  };
}

/** The tool, over the registry's own dispatch. */
export function scriptTool(host: ScriptHost) {
  return defineTool({
    description: 'Run JavaScript against the live map: the one way to read and build. The code is the body of an async function with the kit of ACTING BY SCRIPT in scope '
      + '(region, R, look, at, fits, find, raise, pool, fall, pave, route, plant, put, set, remove, check, view, tools, print, S). '
      + 'What it prints is the result, with one line for every write. Refused cells are skipped and reported, never an error.',
    input: obj({ code: req(str({ description: 'The script. Plain calls, no imports; print(...) what you want to read.' })) }),
    access: 'write',
    nests: true,
    example: 'code: "print(look(region))"',
    run: async (deps, { code }) => {
      try { return await runScript(deps, host, code); } catch (err) {
        // A fault of the kit's own fails this one script, and the next still runs.
        if (deps.script) deps.script.running = false;
        const why = quotedText(err instanceof Error ? err.message : String(err), LINE_CAP, true);
        return { isError: true, content: `The script could not be run to its end: ${why}. Look at the map before you continue.`, detail: { cells: 0, objects: 0, work: [] } };
      }
    },
  });
}
