/**
 * What a kit call did, as a script reads it and as one line a person reads, and the wording a result and a print share.
 */
import { Rect, boundsOf, type Cell } from './kit';
import { said } from './kit-words';
import { isCell, pt } from './sides';

export interface Skipped { x: number; y: number; why: string }

/** Which outcomes a script has read the line of, so a result it never read is appended to the run's. */
const READ = new WeakSet<Outcome>();
/** Whether a script read the line of `outcome`. */
export const wasRead = (outcome: Outcome): boolean => READ.has(outcome);

/** What a call did, as fields a script reads and one line a person reads. */
export class Outcome {
  ok = true;
  /** Cells or things that landed. */
  done = 0;
  skipped: Skipped[] = [];
  /** The one line, kept off `text` so reading it can be told. */
  line = '';
  [extra: string]: unknown;

  constructor(fields: { ok?: boolean; done?: number; skipped?: Skipped[]; text: string; [extra: string]: unknown }) {
    const { text, ...rest } = fields;
    Object.assign(this, rest);
    Object.defineProperty(this, 'line', { value: text, enumerable: false, writable: true });
  }

  get text(): string { READ.add(this); return this.line; }
  toString(): string { return this.text; }
  /** The rectangle this result made, for the Rect methods a script calls on it. */
  private made(): Rect {
    const made = [this.water, this.top, this.rect, this.lower].find((r) => r instanceof Rect);
    if (!made) throw new Error(`this result made no rectangle ("${this.line.slice(0, 80)}")`);
    return made as Rect;
  }
  inset(...by: Parameters<Rect['inset']>): Rect { return this.made().inset(...by); }
  grow(...by: Parameters<Rect['grow']>): Rect { return this.made().grow(...by); }
  /** The same outcome with more fields, or other words, as a script asks for it. Words a script gives are its own: the result
   *  then counts as read, so they never stand among the lines the kit wrote. */
  with(fields: { text?: unknown; [extra: string]: unknown }): this {
    if (Object.prototype.hasOwnProperty.call(fields, 'line')) throw said(new TypeError('a result takes other words as text'));
    const made = amended(this, fields);
    if (fields.text !== undefined) READ.add(made);
    return made;
  }
}

/** `of` with more fields, or other words, for the kit's own use: the line stays the kit's, unread until the script reads it. */
export function amended<T extends Outcome>(of: T, fields: { text?: unknown; [extra: string]: unknown }): T {
  const { text, ...rest } = fields;
  // A result kept in S is fixed there: its changed form is a new result.
  const made = Object.isFrozen(of) ? new Outcome({ ...of, text: of.line }) as T : of;
  Object.assign(made, rest);
  if (text !== undefined) made.line = String(text);
  return made;
}

/** A refusal's cause in a few words: the rule lines without their advice, else the first sentence. */
export function shortReason(content: string): string {
  const rules = content.split('\n').filter((line) => line.startsWith('[V-'))
    .map((line) => line.split(' Hint:')[0]!.trim().replace(/^(\[V-[A-Z0-9-]+\]) (?:Placement|Terrain): /, '$1 ').replace(/\.$/, ''));
  if (rules.length > 0) return [...new Set(rules)].slice(0, 2).join('; ');
  const first = content.replace(/^(REVERTED:|PARTIALLY REVERTED:|OUT OF REGION:|All commands rejected:|Arguments:|No route was laid:|No river was carved:)\s*/, '').split('\n')[0] ?? '';
  const cut = first.split(/(?<=\.)\s/).slice(0, 2).join(' ');
  return cut.length > 260 ? `${cut.slice(0, 257)}...` : cut;
}

/** Skipped cells grouped by cause, a few cells named for each. */
export function skippedText(skipped: readonly Skipped[]): string {
  if (skipped.length === 0) return '';
  const groups = new Map<string, Cell[]>();
  for (const s of skipped) groups.set(s.why, [...(groups.get(s.why) ?? []), s]);
  const parts = [...groups].slice(0, 4).map(([why, cells]) => {
    const b = boundsOf(cells)!;
    const where = cells.length > 4 ? `${cells.length} within ${b.toString()}` : cells.map(pt).join(' ');
    return `${why}: ${where}`;
  });
  if (groups.size > 4) parts.push(`${groups.size - 4} more causes`);
  return `; skipped ${skipped.length} (${parts.join('; ')})`;
}

/** The most values one printed argument is worded from: lists that share their parts would otherwise word the same list once for every way to it. */
const SHOWN_VALUES = 2000;

/** Values as a script's print writes them: rectangles and outcomes by their own line, cells as (x,y). */
export function show(value: unknown, depth = 0, left = { values: SHOWN_VALUES }): string {
  if (left.values-- <= 0) return '...';
  if (value === null || value === undefined) return String(value);
  if (value instanceof String) return show(value.valueOf(), depth, left);
  if (typeof value === 'string') return depth === 0 ? value : JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  if (typeof value === 'function') return `[function ${value.name}]`;
  if (value instanceof Rect || value instanceof Outcome) return value.toString();
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (Array.isArray(value)) {
    const note = (value as { note?: string }).note;
    const cells = value.length > 0 && value.every((v) => isCell(v) && Object.keys(v as object).length <= 3);
    const shown = value.slice(0, cells ? 40 : 30).map((v) => (cells ? pt(v as Cell) : show(v, depth + 1, left)));
    const more = value.length > shown.length ? ` ... ${value.length} in all` : '';
    const sep = !cells && shown.some((s) => s.length > 40) ? '\n' : ' ';
    return `${cells ? shown.join(' ') : `[${shown.join(sep === ' ' ? ', ' : '\n')}]`}${more}${note ? ` [${note}]` : ''}${value.length === 0 ? ' (none)' : ''}`;
  }
  if (value instanceof Map || value instanceof Set) return show([...value], depth, left);
  const own = (value as { toString?: () => string }).toString;
  if (typeof own === 'function' && own !== Object.prototype.toString) return String(value);
  if (depth > 3) return '{...}';
  const fields = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== null && v !== undefined && typeof v !== 'function');
  return `{${fields.map(([k, v]) => `${k}: ${show(v, depth + 1, left)}`).join(', ')}}`;
}
