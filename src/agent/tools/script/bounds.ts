/**
 * The bounds on what a script sends to the kit and stores in it, and the walks of kit data that hold
 * to them: what counts as data, what a value counts as, and the copies and refusals made on the way.
 * Kit work follows the size of what it is given, outside the script's interrupt, so every walk counts.
 */
import { said } from './kit-words';

export type Bag = Record<string, unknown>;

/**
 * The most values one walk of script-shaped data visits on the kit's side. A script builds lists that
 * share their parts in time linear in their count, and a walk that follows every reference visits
 * them in time exponential in it, so every such walk counts what it visits and stops here.
 */
const MAX_VALUES = 500_000;
/** What S may hold for one job, in values, with this many characters of text counting as one more. */
export const MAX_KEPT = 2_000_000;
export const TEXT_PER_VALUE = 16;
/** What a list, an object, a Map or a Set counts as before what it holds: each costs the page several times what a number does. */
export const BOX = 4;
/** How deep lists and objects may nest in what a script stores or passes: the page's walks of such data recurse. */
export const MAX_DEPTH = 64;
/** The text and the values one script may pass to the kit in all, what it stores left out: printed lines and results hold them on the page's side while the script runs. */
export const MAX_SENT_TEXT = 2_000_000;
export const MAX_SENT = 5_000_000;
/** A property name longer than this counts as text. */
export const LONG_NAME = 32;
/** The text one tool call's arguments carry in all, and the longest single text among them: a question shows them and a session log stores them. */
const CALL_TEXT = 50_000;
const CALL_STRING = 2000;
/** What one kit function takes: the longest text, the largest number either way and the longest list. */
const ARG_TEXT = 500;
const ARG_NUMBER = 8192;
const ARG_LIST = 100_000;
export const DEEP = `lists and objects nested more than ${MAX_DEPTH} levels deep cannot be stored or passed to the kit`;
export const weight = (value: unknown): number => (typeof value === 'string' ? 1 + value.length / TEXT_PER_VALUE : 1);
export const nameWeight = (key: string): number => (key.length > LONG_NAME ? key.length / TEXT_PER_VALUE : 0);
/** One walk: the objects on the way down to the value in hand, the values visited so far, and for a tool call's arguments their text. */
export interface Walk { path: unknown[]; values: number; call?: { text: number } }
export function count(walk: Walk, value?: unknown): void {
  if (walk.path.length > MAX_DEPTH) throw said(new RangeError(DEEP));
  if ((walk.values += weight(value)) > MAX_VALUES) throw said(new RangeError(`a value of more than ${MAX_VALUES} parts is too large to pass between a script and the kit`));
  if (walk.call && typeof value === 'string') {
    if (value.length > CALL_STRING) throw said(new RangeError(`one text in a tool call has at most ${CALL_STRING} characters, and this has ${value.length}`));
    if ((walk.call.text += value.length) > CALL_TEXT) throw said(new RangeError(`a tool call carries at most ${CALL_TEXT} characters of text`));
  }
}
const named = (walk: Walk, key: string): void => { if (key.length > LONG_NAME) count(walk, key); };
/** The longest list a script may make of one the kit keeps, by an index or a length it writes. The kit walks such a list outside the script's running time. */
export const MAX_LIST = 100_000;
/** The most digits of a whole number a script may send; reading one costs time by the square of its length. */
export const MAX_DIGITS = 4096;

/** What a rectangle or a result counted as when a store took and froze it. */
const SIZES = new WeakMap<object, number>();

export const isData = (value: object): boolean => {
  if (Array.isArray(value)) return true;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
};
export const isIndex = (key: string): boolean => /^\d+$/.test(key);

/** The prototypes of the page's own classes: every global class's, and those only a value's chain reaches. */
let pageClasses: Set<unknown> | undefined;
function pagePrototypes(): Set<unknown> {
  if (pageClasses) return pageClasses;
  const found = new Set<unknown>();
  for (const name of Object.getOwnPropertyNames(globalThis)) {
    // A data property only: reading an accessor of the page's global object runs the page's code.
    const made = Object.getOwnPropertyDescriptor(globalThis, name)?.value as unknown;
    if (typeof made === 'function') found.add((made as { prototype?: unknown }).prototype);
  }
  const reached = [
    async () => 0, function* () { yield 0; }, async function* () { yield 0; },
    new Uint8Array(0), [][Symbol.iterator](), new Map().keys(), new Set().keys(),
  ];
  for (const sample of reached) {
    for (let proto = Object.getPrototypeOf(sample) as object | null; proto !== null; proto = Object.getPrototypeOf(proto) as object | null) found.add(proto);
  }
  return (pageClasses = found);
}

/** Whether a prototype is one of the kit's classes: it owns a constructor and is none of the page's. The page's own methods take any `this`, so a script calling one would write where `writable` forbids and read a function's source. */
export function kitClass(proto: object): boolean {
  return typeof Object.getOwnPropertyDescriptor(proto, 'constructor')?.value === 'function' && !pagePrototypes().has(proto);
}

/**
 * Kit data a script wrote into, as the kit's own code receives it: a copy that is a tree, each list
 * and plain object copied where it is met and counted, so no kit function meets parts shared between
 * lists, a list inside itself, or more values than the bound. What is not data is the same value.
 */
export function treeOf(value: unknown, walk: Walk): unknown {
  count(walk, value);
  if (typeof value !== 'object' || value === null || !isData(value)) return value;
  if (walk.path.includes(value)) throw said(new TypeError('a value that contains itself cannot be passed to the kit'));
  walk.path.push(value);
  try {
    const from = value as Bag;
    const copy = (Array.isArray(value) ? Array.from(value, (x) => treeOf(x, walk)) : {}) as Bag;
    for (const k of Object.keys(value)) {
      if (Array.isArray(value) && (isIndex(k) || k === 'length')) continue;
      named(walk, k);
      Object.defineProperty(copy, k, { value: treeOf(from[k], walk), enumerable: true, writable: true, configurable: true });
    }
    return copy;
  } finally { walk.path.pop(); }
}

/** What a value of kit data counts as: each value one, text by its length, a fixed copy as it was counted. No recursion: the data may be as deep as a store allows. */
export function weigh(value: unknown): number {
  let total = 0;
  const todo = [value];
  while (todo.length > 0) {
    const v = todo.pop();
    total += weight(v);
    if (typeof v !== 'object' || v === null) continue;
    if (v instanceof Map) for (const [k, x] of v) todo.push(k, x);
    else if (v instanceof Set) for (const x of v) todo.push(x);
    else if (v instanceof Error) total += v.message.length / TEXT_PER_VALUE;
    else if (v instanceof String) total += v.length / TEXT_PER_VALUE;
    else if (!isData(v)) { total += (SIZES.get(v) ?? 1) - 1; continue; }
    if (!(v instanceof Error || v instanceof String)) total += BOX - 1;
    if (v instanceof Map || v instanceof Set || v instanceof Error) continue;
    for (const k of Object.keys(v)) {
      if (v instanceof String && isIndex(k)) continue;
      total += nameWeight(k);
      todo.push((v as Bag)[k]);
    }
  }
  return total;
}

/** Freezes a rectangle or a result, and the rectangles and results it holds, and tells what it counts as: what it carries when a store takes it is all it ever carries there. */
export function fixed(value: object, depth: number): number {
  const known = SIZES.get(value);
  if (known !== undefined) return known;
  if (depth > MAX_DEPTH) throw said(new RangeError(DEEP));
  // Counted as one while its own fields are walked: a rectangle's frame may be the rectangle itself.
  SIZES.set(value, 1);
  Object.freeze(value);
  let total = 1;
  for (const k of Reflect.ownKeys(value)) {
    const own = Object.getOwnPropertyDescriptor(value, k)!;
    if (!('value' in own)) continue;
    const x = own.value as unknown;
    total += typeof x === 'object' && x !== null && !isData(x) && kitClass(Object.getPrototypeOf(x) as object) ? fixed(x, depth + 1) : weigh(x);
  }
  SIZES.set(value, total);
  return total;
}

/** Refuses what no kit function needs before one works on it: kit work follows the size of its arguments, outside the script's interrupt. */
export function sized(args: readonly unknown[]): void {
  const todo: unknown[] = [...args];
  let seen = 0;
  while (todo.length > 0) {
    const v = todo.pop();
    if (typeof v === 'string' || v instanceof String) {
      if (v.length > ARG_TEXT) throw said(new RangeError(`text passed to a kit function has at most ${ARG_TEXT} characters, and this has ${v.length}`));
    } else if (typeof v === 'number') {
      if (Math.abs(v) > ARG_NUMBER) throw said(new RangeError(`a number passed to a kit function is at most ${ARG_NUMBER} either way, and this is ${v}`));
    } else if (typeof v === 'object' && v !== null && (isData(v) || v instanceof Map || v instanceof Set)) {
      if (++seen > MAX_VALUES) return;
      const items = Array.isArray(v) ? v : v instanceof Map || v instanceof Set ? [...v.values()] : Object.values(v);
      if (items.length > ARG_LIST) throw said(new RangeError(`a list passed to a kit function holds at most ${ARG_LIST} items, and this holds ${items.length}`));
      for (const x of items) todo.push(x);
    }
  }
}

/**
 * A copy of kit data the kit itself wrote: plain objects and lists are copied, each once however
 * often it is referred to, so the copy shares what the original shares; everything else is the same
 * value in both. What a failed script made the kit write is absent from a copy taken before it.
 */
export function copyData<T>(value: T, made = new Map<object, object>()): T {
  if (typeof value !== 'object' || value === null) return value;
  const known = made.get(value);
  if (known) return known as T;
  const list = Array.isArray(value);
  const proto = Object.getPrototypeOf(value) as unknown;
  if (!list && proto !== Object.prototype && proto !== null) return value;
  const copy = (list ? [] : Object.create(proto as object | null)) as Bag;
  made.set(value, copy);
  for (const k of Object.keys(value)) {
    Object.defineProperty(copy, k, { value: copyData((value as Bag)[k], made), enumerable: true, writable: true, configurable: true });
  }
  return copy as T;
}

/**
 * A value a script passed, as the plain data a tool call carries, a question about it shows and a
 * session log stores: a function or a symbol is left out, a whole number becomes a number, a date
 * its text, an error its name and message, and any other object its own enumerable fields.
 */
function plainData(value: unknown, walk: Walk): unknown {
  count(walk, value);
  const seen = walk.path;
  switch (typeof value) {
    case 'string': case 'boolean': return value;
    case 'number': return Number.isFinite(value) ? value : null;
    case 'bigint': return Number(value);
    case 'object': break;
    default: return undefined;
  }
  if (value === null) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (seen.includes(value)) return undefined;
  seen.push(value);
  try {
    if (Array.isArray(value) || value instanceof Set || value instanceof Map) return Array.from(value as Iterable<unknown>, (x) => plainData(x, walk) ?? null);
    const out: Bag = {};
    for (const k of Object.keys(value)) {
      named(walk, k);
      const x = k === '__proto__' ? undefined : plainData((value as Bag)[k], walk);
      if (x !== undefined) out[k] = x;
    }
    return out;
  } finally { seen.pop(); }
}

/** A tool call's arguments as plain data, their text bounded: what the job's gate is handed and a log keeps. */
export function callData(value: unknown): unknown {
  return plainData(value, { path: [], values: 0, call: { text: 0 } });
}
