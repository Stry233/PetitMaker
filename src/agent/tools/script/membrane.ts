/**
 * The boundary between a script and the kit. The script runs in an engine of its own that holds the
 * ECMAScript built-ins and nothing of the page; this module carries kit values across as tagged JSON.
 *
 * - Data crosses by value: numbers, strings (a String object with the fields it carries), plain
 *   objects and arrays (extra properties kept), Map, Set and Date.
 * - What has identity crosses by reference: functions, class instances and errors, each the same
 *   object on its own side however often it crosses.
 * - A kit name the script receives is live: the plain objects and arrays reached through it stay the
 *   kit's own, so a write the script makes into one lands in the kit.
 * - A promise on one side is a promise on the other.
 *
 * The script can rewrite its own half, so nothing it sends is trusted: a reference must be one this
 * side issued, a property name must be a string, a read is served from the value itself or a class of
 * the kit's and never from one of the page's built-in prototypes, a function read off a value works
 * on that value and a script chooses the receiver of none, an error is never read into, a write lands
 * only in a plain object or a list, and every walk of what a script built is counted, text by its
 * length, and bounded in depth.
 *
 * What a script stores in kit data is stored as a tree of its own: a list or object it wrote elsewhere
 * is copied in, and a rectangle or a result is frozen as it is stored. So the data's size and depth
 * are known at each write, and a failed script's writes are undone from the lists and objects it touched.
 */
import type { QuickJSContext, QuickJSHandle, QuickJSRuntime } from 'quickjs-emscripten-core';

/** The script half; evaluates to the function the kit half calls. */
const GUEST = `(function () {
  const H = globalThis.__h; delete globalThis.__h;
  const proxies = new Map(), hostIds = new WeakMap(), hostErrors = new Map();
  const own = new Map(), ownIds = new WeakMap(), awaiting = new Map();
  let next = 1;
  const SYMBOLS = new Map([
    [Symbol.iterator, '@@iterator'], [Symbol.asyncIterator, '@@asyncIterator'], [Symbol.toPrimitive, '@@toPrimitive'],
    [Symbol.hasInstance, '@@hasInstance'], [Symbol.toStringTag, '@@toStringTag'],
  ]);
  const keyOf = (k) => (typeof k === 'symbol' ? SYMBOLS.get(k) : k);
  const DENIED = new Set(['constructor', '__proto__', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__']);
  // What a read answers when the kit's value has the name only from a built-in prototype.
  const BUILT_IN = {};
  const ERRORS = { Error, TypeError, RangeError, SyntaxError, ReferenceError, EvalError, URIError };
  const host = (op, payload) => {
    const out = JSON.parse(H(op, JSON.stringify(payload)));
    if ('t' in out) throw dec(out.t);
    return dec(out.v);
  };
  const put = (o, k, v) => {
    if (k === '__proto__') Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
    else o[k] = v;
  };

  function proxyFor(t) {
    let p = proxies.get(t.id);
    if (p) return p;
    const id = t.id, arr = t.a === 1, fn = t.f === 1;
    p = new Proxy(fn ? function () {} : arr ? [] : {}, {
      get(target, k, self) {
        const key = keyOf(k);
        if (key === undefined || DENIED.has(key)) return undefined;
        if (fn && k === Symbol.hasInstance) return (v) => { const made = Object(v) === v ? hostIds.get(v) : undefined; return made !== undefined && host('is', [id, made]); };
        const v = host('get', [id, key]);
        // This engine's own method of that name does the work, through this proxy's reads and writes.
        return v === BUILT_IN ? Reflect.get(target, k, self) : v;
      },
      set(_, k, v) { const key = keyOf(k); if (key === undefined) return false; host('set', [id, key, enc(v, [])]); return true; },
      has(_, k) { const key = keyOf(k); return key === undefined ? false : host('has', [id, key]); },
      deleteProperty(_, k) { const key = keyOf(k); if (key !== undefined) host('del', [id, key]); return true; },
      ownKeys() {
        const keys = host('keys', [id]);
        // The proxy's own target fixes these two, so they close the list whatever the kit's value holds.
        return arr ? [...keys.filter((k) => k !== 'length'), 'length'] : fn ? [...keys.filter((k) => k !== 'prototype'), 'prototype'] : keys;
      },
      getOwnPropertyDescriptor(target, k) {
        if (arr && k === 'length') return { value: host('get', [id, 'length']), writable: true, enumerable: false, configurable: false };
        if (fn && k === 'prototype') return Reflect.getOwnPropertyDescriptor(target, k);
        const key = keyOf(k);
        if (key === undefined || !host('own', [id, key])) return undefined;
        return { value: host('get', [id, key]), writable: true, enumerable: true, configurable: true };
      },
      apply(_, self, args) { return host('call', [id, args.map((a) => enc(a, []))]); },
      construct(_, args) { return host('new', [id, args.map((a) => enc(a, []))]); },
    });
    proxies.set(id, p); hostIds.set(p, id);
    return p;
  }

  function settle(id, ok, value) {
    let wire;
    try { wire = enc(value, []); } catch (e) { ok = false; wire = enc(e, []); }
    H('settle', JSON.stringify([id, ok, wire]));
  }

  function enc(v, seen) {
    switch (typeof v) {
      case 'undefined': case 'symbol': return { $: 'u' };
      case 'number': return Number.isFinite(v) && !Object.is(v, -0) ? v : { $: 'n', v: Object.is(v, -0) ? '-0' : String(v) };
      case 'string': case 'boolean': return v;
      case 'bigint': return { $: 'b', v: String(v) };
      case 'function': {
        const id = hostIds.get(v);
        if (id !== undefined) return { $: 'h', id };
        let g = ownIds.get(v);
        if (g === undefined) { g = next++; ownIds.set(v, g); own.set(g, v); }
        return { $: 'g', id: g, n: v.name };
      }
    }
    if (v === null) return null;
    const id = hostIds.get(v);
    if (id !== undefined) return { $: 'h', id };
    if (v instanceof Error) {
      return v.__host !== undefined ? { $: 'h', id: v.__host, st: String(v.stack) } : { $: 'E', name: v.name, message: v.message, st: String(v.stack) };
    }
    if (v instanceof Promise) {
      const pid = next++;
      v.then((x) => settle(pid, true, x), (e) => settle(pid, false, e));
      return { $: 'q', id: pid };
    }
    if (seen.includes(v)) throw new TypeError('a value that contains itself cannot be passed to the kit');
    seen.push(v);
    try {
      if (v instanceof String) {
        const x = {};
        for (const k of Object.keys(v)) if (!/^\\d+$/.test(k)) put(x, k, enc(v[k], seen));
        return { $: 's', v: String.prototype.toString.call(v), x };
      }
      if (Array.isArray(v)) {
        const a = Array.from(v, (x) => enc(x, seen));
        const extra = Object.keys(v).filter((k) => !/^\\d+$/.test(k));
        if (extra.length === 0) return a;
        const x = {};
        for (const k of extra) put(x, k, enc(v[k], seen));
        return { $: 'a', v: a, x };
      }
      if (v instanceof Map) return { $: 'M', v: [...v].map(([k, x]) => [enc(k, seen), enc(x, seen)]) };
      if (v instanceof Set) return { $: 'S', v: [...v].map((x) => enc(x, seen)) };
      if (v instanceof Date) return { $: 'd', v: v.getTime() };
      const o = {};
      let tagged = false;
      for (const k of Object.keys(v)) { if (k === '$') tagged = true; put(o, k, enc(v[k], seen)); }
      return tagged ? { $: 'o', v: o } : o;
    } finally { seen.pop(); }
  }

  function plain(t) { const o = {}; for (const k of Object.keys(t)) put(o, k, dec(t[k])); return o; }

  function dec(t) {
    if (t === null || typeof t !== 'object') return t;
    if (Array.isArray(t)) return t.map(dec);
    switch (t.$) {
      case undefined: return plain(t);
      case 'u': return undefined;
      case 'n': return Number(t.v);
      case 'b': return BigInt(t.v);
      case 'o': return plain(t.v);
      case 'a': { const a = t.v.map(dec); for (const k of Object.keys(t.x)) a[k] = dec(t.x[k]); return a; }
      case 'M': return new Map(t.v.map(([k, x]) => [dec(k), dec(x)]));
      case 'S': return new Set(t.v.map(dec));
      case 'd': return new Date(t.v);
      case 's': { const s = new String(t.v); for (const k of Object.keys(t.x)) put(s, k, dec(t.x[k])); return s; }
      case 'g': return own.get(t.id);
      case 'h': return proxyFor(t);
      case 'i': return BUILT_IN;
      case 'e': {
        let e = hostErrors.get(t.id);
        if (!e) {
          e = new (ERRORS[t.name] || Error)(t.message);
          if (e.name !== t.name) e.name = t.name;
          Object.defineProperty(e, '__host', { value: t.id });
          hostErrors.set(t.id, e);
        }
        return e;
      }
      case 'p': return new Promise((resolve, reject) => awaiting.set(t.id, { resolve, reject }));
    }
    return undefined;
  }

  return function (op, json, fn) {
    const p = JSON.parse(json);
    if (op === 'call') return JSON.stringify({ v: enc(own.get(p[0]).apply(undefined, p[1].map(dec)), []) });
    if (op === 'settle') {
      const waiting = awaiting.get(p[0]);
      awaiting.delete(p[0]);
      if (waiting) (p[1] ? waiting.resolve : waiting.reject)(dec(p[2]));
    } else if (op === 'run') {
      fn(...p.map(dec)).then(() => { H('done', '[true]'); }, (e) => {
        let wire;
        try { wire = enc(e, []); } catch (x) { wire = enc(x, []); }
        H('done', JSON.stringify([false, wire]));
      });
    }
    return '{}';
  };
})()`;

/** Property names that would hand the script one of the page's own intrinsics. */
const DENIED = new Set(['constructor', '__proto__', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__']);

/** The well-known symbols a script may read through, by their wire names. No prototype: a property named toString must not read as one. */
const SYMBOLS: Record<string, symbol> = Object.assign(Object.create(null) as Record<string, symbol>, {
  '@@iterator': Symbol.iterator, '@@asyncIterator': Symbol.asyncIterator, '@@toPrimitive': Symbol.toPrimitive,
  '@@hasInstance': Symbol.hasInstance, '@@toStringTag': Symbol.toStringTag,
});

/** The script-side stack an error crossed with, by the error that stands for it on this side. */
const STACKS = new WeakMap<object, string>();

/** The script's own stack of an error that came out of it, if it has one. */
export function guestStack(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null ? STACKS.get(err) : undefined;
}

type Wire = unknown;
type Bag = Record<string, unknown>;

/**
 * The most values one walk of script-shaped data visits on the kit's side. A script builds lists that
 * share their parts in time linear in their count, and a walk that follows every reference visits
 * them in time exponential in it, so every such walk counts what it visits and stops here.
 */
const MAX_VALUES = 500_000;
/** What S may hold for one job, in values, with this many characters of text counting as one more. */
const MAX_KEPT = 2_000_000;
const TEXT_PER_VALUE = 16;
/** What a list, an object, a Map or a Set counts as before what it holds: each costs the page several times what a number does. */
const BOX = 4;
/** How deep lists and objects may nest in what a script stores or passes: the page's walks of such data recurse. */
const MAX_DEPTH = 64;
/** The text and the values one script may pass to the kit in all, what it stores left out: printed lines and results hold them on the page's side while the script runs. */
const MAX_SENT_TEXT = 2_000_000;
const MAX_SENT = 5_000_000;
/** A property name longer than this counts as text. */
const LONG_NAME = 32;
/** The text one tool call's arguments carry in all, and the longest single text among them: a question shows them and a session log stores them. */
const CALL_TEXT = 50_000;
const CALL_STRING = 2000;
/** What one kit function takes: the longest text, the largest number either way and the longest list. */
const ARG_TEXT = 500;
const ARG_NUMBER = 8192;
const ARG_LIST = 100_000;
const DEEP = `lists and objects nested more than ${MAX_DEPTH} levels deep cannot be stored or passed to the kit`;
const weight = (value: unknown): number => (typeof value === 'string' ? 1 + value.length / TEXT_PER_VALUE : 1);
const nameWeight = (key: string): number => (key.length > LONG_NAME ? key.length / TEXT_PER_VALUE : 0);
/** One walk: the objects on the way down to the value in hand, the values visited so far, and for a tool call's arguments their text. */
interface Walk { path: unknown[]; values: number; call?: { text: number } }
function count(walk: Walk, value?: unknown): void {
  if (walk.path.length > MAX_DEPTH) throw said(new RangeError(DEEP));
  if ((walk.values += weight(value)) > MAX_VALUES) throw said(new RangeError(`a value of more than ${MAX_VALUES} parts is too large to pass between a script and the kit`));
  if (walk.call && typeof value === 'string') {
    if (value.length > CALL_STRING) throw said(new RangeError(`one text in a tool call has at most ${CALL_STRING} characters, and this has ${value.length}`));
    if ((walk.call.text += value.length) > CALL_TEXT) throw said(new RangeError(`a tool call carries at most ${CALL_TEXT} characters of text`));
  }
}
const named = (walk: Walk, key: string): void => { if (key.length > LONG_NAME) count(walk, key); };

/** Where a list or object of kit data sits: the count of what its store holds, and how deep below the store it is. */
interface Home { book: Book; level: number }
/** One store's count, and the one `Home` of each depth below it. */
interface Book { kept: number; homes: Home[] }
const HOMES = new WeakMap<object, Home>();
const homeAt = (book: Book, level: number): Home => (book.homes[level] ??= { book, level });
/** What a rectangle or a result counted as when a store took and froze it. */
const SIZES = new WeakMap<object, number>();

const isData = (value: object): boolean => {
  if (Array.isArray(value)) return true;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
};

/**
 * Kit data a script wrote into, as the kit's own code receives it: a copy that is a tree, each list
 * and plain object copied where it is met and counted, so no kit function meets parts shared between
 * lists, a list inside itself, or more values than the bound. What is not data is the same value.
 */
function treeOf(value: unknown, walk: Walk): unknown {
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
function weigh(value: unknown): number {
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
function fixed(value: object, depth: number): number {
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

/** A function's text as the page's engine words it in an error of its own, whatever `toString` the function carries. */
const sourceText = Object.getPrototypeOf(() => 0).toString as (this: unknown) => string;
const KIT_SAID = Symbol('worded by the kit');
/** Marks a typed error the kit raises in its own words, so it is told from one the page's engine raised. */
export function said<E extends Error>(err: E): E {
  Object.defineProperty(err, KIT_SAID, { value: true });
  return err;
}
const TYPED = [TypeError, RangeError, ReferenceError, SyntaxError];
/**
 * Puts an error the page's engine raised inside the kit into the kit's words, in place, so the error a script catches and
 * the one its run reports are the same: the engine's sentence is about the kit's own code, which a script never sees.
 * `name` is the kit call it rose in, where one is known.
 */
export function inKitWords(err: unknown, name?: string): unknown {
  if (!TYPED.some((kind) => err instanceof kind) || (err as { [KIT_SAID]?: true })[KIT_SAID]) return err;
  const typed = err as Error;
  typed.name = 'Error';
  typed.message = `${name ? `${name}()` : 'a kit call'}: this call could not work with what it was given; check its arguments against help()`;
  return said(typed);
}

/** How much of a function's text marks a message as showing it: the engine cuts a long one in the middle. */
const SOURCE_HEAD = 24;
/** What a message holds wherever it shows a function's text. */
const SOURCE_LIKE = /=>|\bfunction\b|\bclass\b/;
/** A kit function by the name a script knows it under. */
const kitName = (fn: object): string => String((fn as { name?: unknown }).name ?? '') || 'this kit function';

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

type Settler = { promise: Promise<unknown>; resolve(value: unknown): void; reject(reason: unknown): void };

/** When the script may run. `enter` is asked each time control passes to the script from outside it and answers whether it may; `leave` follows when control is back. */
interface GuestClock { enter(): boolean; leave(): void }

/** Settled promises handed to the script one after another before the page gets a turn. A script that awaits in a loop would otherwise hold the thread from one settled promise to the next, and no timer of the page would run. */
const BURST = 1000;
/** The longest list a script may make of one the kit keeps, by an index or a length it writes. The kit walks such a list outside the script's running time. */
const MAX_LIST = 100_000;
/** The most digits of a whole number a script may send; reading one costs time by the square of its length. */
const MAX_DIGITS = 4096;

/** Whether a script may write into a kit value: only into a plain object or a list. Anything else (a function, a class, a prototype, an instance of a kit class, an error) is met by code that is not the script's and may outlive it. */
function writable(target: object): boolean {
  if (Object.prototype.hasOwnProperty.call(target, 'constructor')) return false;
  if (Array.isArray(target)) return true;
  const proto = Object.getPrototypeOf(target) as unknown;
  return proto === Object.prototype || proto === null;
}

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
function kitClass(proto: object): boolean {
  return typeof Object.getOwnPropertyDescriptor(proto, 'constructor')?.value === 'function' && !pagePrototypes().has(proto);
}

const UNDEFINED: Wire = { $: 'u' };
/** The reply to a read of a name the value has only from one of the page's built-in prototypes. */
const BUILT_IN: Wire = { $: 'i' };
const numberWire = (v: number): Wire => (Number.isFinite(v) && !Object.is(v, -0) ? v : { $: 'n', v: Object.is(v, -0) ? '-0' : String(v) });
const isIndex = (key: string): boolean => /^\d+$/.test(key);

/** A value the engine threw, as an error of this side that remembers the script's stack. */
function thrownBy(vm: QuickJSContext, handle: QuickJSHandle): Error {
  const dumped = vm.dump(handle) as { name?: unknown; message?: unknown; stack?: unknown } | string | null;
  handle.dispose();
  // No error value: the script threw null or nothing, or the engine had no memory left to make its error.
  if (dumped === null || dumped === undefined) return new Error('the script stopped without an error value: it threw none, or it ran out of memory');
  if (typeof dumped !== 'object') return new Error(String(dumped));
  const err = new Error(String(dumped.message ?? ''));
  err.name = String(dumped.name ?? 'Error');
  STACKS.set(err, String(dumped.stack ?? ''));
  return err;
}

/** The kit half of the boundary, for one script. */
export class Membrane {
  /** Kit values the script holds by reference; a reference is its index here. */
  private readonly held: unknown[] = [];
  private readonly heldAt = new Map<unknown, number>();
  /** References whose plain objects and arrays cross by reference too. */
  private readonly live = new Set<number>();
  private readonly guestFunctions = new Map<number, (...args: unknown[]) => unknown>();
  private readonly guestFunctionIds = new WeakMap<object, number>();
  /** A method read off a kit value, bound to that value, by value and name: the script never chooses what a kit function works on. */
  private readonly methods = new WeakMap<object, Map<string | symbol, { of: unknown; bound: unknown }>>();
  /** What a kit function comes back to the kit as when a script passes it: it calls through and words itself by name, never by its source. */
  private readonly standIns = new WeakMap<object, object>();
  private readonly standsFor = new WeakMap<object, object>();
  /** Promises of this side that settle when the script's promise does. */
  private readonly awaited = new Map<number, Settler>();
  private readonly dispatch: QuickJSHandle;
  /** The count of what the message in hand has made the kit copy; absent while a script's value is being stored. */
  private taken: Walk | undefined;
  /** Where the value being stored goes. */
  private keeping: Home;
  /** Where a write into a list or object of the run's own counts. */
  private readonly scratch: Home = homeAt({ kept: 0, homes: [] }, 0);
  /** What the store held when the script began. */
  private readonly keptBefore: number;
  /** The first characters of the text of each function this script was handed, as the page's engine would show it in an error. */
  private readonly heads = new Set<string>();
  private readonly headed = new WeakSet<object>();
  /** The lists and objects that left a store in this run, each with the place it had there, oldest first. */
  private readonly detached: [object, Home][] = [];
  /** The lists and objects this script wrote into, each as it was before the first write. */
  private readonly touched = new Map<object, { keys: string[]; values: unknown[]; length?: number }>();
  /** The text and the values this script has passed to the kit. */
  private sent = 0;
  private passed = 0;
  private nextPromise = 1;
  private burst = 0;
  /** Settled promises held for the page's next turn, in the order they settled. */
  private backlog: (() => void)[] | undefined;
  private depth = 0;
  private open = true;
  private finish: ((ok: boolean, err?: unknown) => void) | undefined;

  /** `store` is the kit data that outlasts the script: what it holds is counted across the scripts of its job. */
  constructor(
    private readonly vm: QuickJSContext, private readonly runtime: QuickJSRuntime,
    private readonly clock: GuestClock, private readonly store?: object,
  ) {
    if (store && !HOMES.has(store)) HOMES.set(store, homeAt({ kept: 0, homes: [] }, 0));
    this.keeping = this.scratch;
    this.keptBefore = store ? HOMES.get(store)!.book.kept : 0;
    const h = vm.newFunction('__h', (op, json) => vm.newString(this.serve(vm.getString(op), vm.getString(json))));
    vm.setProp(vm.global, '__h', h);
    h.dispose();
    clock.enter();
    try { this.dispatch = vm.unwrapResult(vm.evalCode(GUEST, 'kit')); } finally { clock.leave(); }
  }

  /** Calls the script's function with the kit's values; settles when the function's promise does. */
  run(fn: QuickJSHandle, values: readonly unknown[]): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.finish = (ok, err) => {
        this.finish = undefined;
        if (ok) resolve(); else reject(err);
      };
      try {
        this.guest('run', values.map((v) => this.enc(v, true)), fn);
      } catch (err) {
        this.finish?.(false, err);
      }
    });
  }

  /** After this the script is never entered again: what the kit still settles is dropped, and what the kit awaits of the script fails, since nothing can settle it. */
  close(): void {
    if (!this.open) return;
    this.open = false;
    this.finish = undefined;
    this.backlog = undefined;
    for (const waiting of this.awaited.values()) waiting.reject(new Error('the script ended before this promise of its own settled'));
    this.awaited.clear();
    this.dispatch.dispose();
  }

  /** The kit value a reference the script sent names; only an index this side issued names one. */
  private at(id: unknown): object {
    const value = typeof id === 'number' && Number.isInteger(id) && id >= 0 && id < this.held.length ? this.held[id] : undefined;
    if (value === undefined || value === null) throw said(new TypeError('no such kit value'));
    return value as object;
  }

  private ref(v: object, live: boolean): number {
    let id = this.heldAt.get(v);
    if (id === undefined) { id = this.held.length; this.held.push(v); this.heldAt.set(v, id); }
    if (live) this.live.add(id);
    return id;
  }

  private enc(v: unknown, live = false, seen: Walk = { path: [], values: 0 }): Wire {
    count(seen, v);
    switch (typeof v) {
      case 'undefined': case 'symbol': return UNDEFINED;
      case 'number': return numberWire(v);
      case 'string': case 'boolean': return v;
      case 'bigint': return { $: 'b', v: String(v) };
      case 'function': {
        const g = this.guestFunctionIds.get(v);
        if (g !== undefined) return { $: 'g', id: g };
        this.shown(v);
        return { $: 'h', id: this.ref(this.standsFor.get(v) ?? v, false), f: 1 };
      }
    }
    if (v === null) return null;
    const o = v as object;
    if (o instanceof Error) { inKitWords(o); return { $: 'e', id: this.ref(o, false), name: o.name, message: this.plain(o.message) }; }
    if (o instanceof Promise) {
      const pid = this.nextPromise++;
      o.then((x: unknown) => this.settle(pid, true, x), (e: unknown) => this.settle(pid, false, e));
      return { $: 'p', id: pid };
    }
    if (o instanceof Map) return { $: 'M', v: [...o].map(([k, x]) => [this.enc(k, false, seen), this.enc(x, false, seen)]) };
    if (o instanceof Set) return { $: 'S', v: [...o].map((x) => this.enc(x, false, seen)) };
    if (o instanceof Date) return { $: 'd', v: o.getTime() };
    if (o instanceof String) {
      // Text with fields of its own crosses by value: its methods are the page's, which a script is not served.
      const bag = o as unknown as Bag;
      return { $: 's', v: String.prototype.toString.call(o), x: Object.fromEntries(Object.keys(o).filter((k) => !isIndex(k)).map((k) => [k, this.enc(bag[k], false, seen)])) };
    }
    const array = Array.isArray(o);
    const proto = Object.getPrototypeOf(o) as unknown;
    if (!array && proto !== Object.prototype && proto !== null) return { $: 'h', id: this.ref(o, false) };
    if (live) return { $: 'h', id: this.ref(o, true), ...(array ? { a: 1 } : {}) };
    if (seen.path.includes(o)) throw said(new TypeError('a kit value that contains itself cannot cross to the script'));
    seen.path.push(o);
    try {
      const bag = o as Bag;
      const fields = (keys: string[]): Bag => Object.fromEntries(keys.map((k) => [k, this.enc(bag[k], false, seen)]));
      if (array) {
        const items = Array.from(o as unknown[], (x) => this.enc(x, false, seen));
        const extra = Object.keys(o).filter((k) => !isIndex(k));
        return extra.length === 0 ? items : { $: 'a', v: items, x: fields(extra) };
      }
      const keys = Object.keys(o);
      return keys.includes('$') ? { $: 'o', v: fields(keys) } : fields(keys);
    } finally { seen.path.pop(); }
  }

  /** Counts one more value of what is being stored against its store. Kit data lives on the page's side, outside the engine's memory limit. */
  private tally(amount: number): void {
    if ((this.keeping.book.kept += amount) > MAX_KEPT) throw said(new RangeError('S holds as much as one job may keep; delete what it no longer needs, or keep less'));
  }

  /** Counts text that comes by value: against the store when it is being stored, else against the message and the script's own allowance. */
  private text(value: string): void {
    if (!this.taken) { this.tally(value.length / TEXT_PER_VALUE); return; }
    this.taken.values += value.length / TEXT_PER_VALUE;
    if ((this.sent += value.length) > MAX_SENT_TEXT) throw said(new RangeError('this script has passed more text to the kit than one script may; pass less, or do the rest in another run'));
  }

  /** A list or object made for a store, at its depth there. */
  private placed<T extends object>(made: T, depth: number): T {
    if (this.taken) return made;
    this.tally(BOX - 1);
    HOMES.set(made, homeAt(this.keeping.book, depth));
    return made;
  }

  /** Counts what a message makes the kit hold against the message and against the script's own allowance. */
  private pass(amount: number): void {
    if ((this.passed += amount) > MAX_SENT) throw said(new RangeError('this script has passed more to the kit than one script may; pass less, or do the rest in another run'));
  }

  /** `depth` is how deep the value sits in what it is part of: below its store when it is being stored. */
  private dec(t: Wire, depth = 0): unknown {
    if (depth > MAX_DEPTH) throw said(new RangeError(DEEP));
    if (this.taken) { count(this.taken); this.pass(1); } else this.tally(1);
    if (typeof t === 'string') this.text(t);
    if (t === null || typeof t !== 'object') return t;
    if (Array.isArray(t)) {
      if (!this.taken && t.length > MAX_LIST) throw said(new RangeError(`a list the kit keeps holds at most ${MAX_LIST} items`));
      return this.placed(t.map((x) => this.dec(x, depth + 1)), depth);
    }
    const w = t as Bag;
    // A name the script chose: no __proto__, which code copying the object by assignment would take as its prototype,
    // and no function under `then`, which the page's own promises would call and wait on.
    const give = (to: object, k: string, wire: Wire): void => {
      if (k === '__proto__') return;
      if (k.length > LONG_NAME) this.text(k);
      const x = this.dec(wire, depth + 1);
      if (k === 'then' && typeof x === 'function') return;
      Object.defineProperty(to, k, { value: x, enumerable: true, writable: true, configurable: true });
    };
    const fields = (bag: Bag): Bag => {
      const out: Bag = {};
      for (const k of Object.keys(bag)) give(out, k, bag[k]);
      return this.placed(out, depth);
    };
    switch (w.$) {
      case undefined: return fields(w);
      case 'u': return undefined;
      case 'n': return Number(w.v);
      case 'b': {
        if (typeof w.v !== 'string' || w.v.length > MAX_DIGITS) throw said(new RangeError(`a whole number passed to the kit has at most ${MAX_DIGITS} digits`));
        return BigInt(w.v);
      }
      case 'o': return fields(w.v as Bag);
      case 'a': {
        // Extra properties only, each defined as the array's own: an index or a length would reshape the
        // array past what was sent.
        const items = (w.v as unknown[]).map((x) => this.dec(x, depth + 1));
        for (const [k, x] of Object.entries(w.x as Bag)) if (!isIndex(k) && k !== 'length') give(items, k, x);
        return this.placed(items, depth);
      }
      case 'M': {
        if (!this.taken) this.tally(BOX - 1);
        return new Map((w.v as [unknown, unknown][]).map(([k, x]) => [this.dec(k, depth + 1), this.dec(x, depth + 1)]));
      }
      case 'S': {
        if (!this.taken) this.tally(BOX - 1);
        return new Set((w.v as unknown[]).map((x) => this.dec(x, depth + 1)));
      }
      case 'd': return new Date(w.v as number);
      case 's': {
        const text = new String(typeof w.v === 'string' ? w.v : '');
        this.text(text.valueOf());
        for (const [k, x] of Object.entries((w.x ?? {}) as Bag)) if (!isIndex(k) && k !== 'length') give(text, k, x);
        return text;
      }
      case 'h': {
        const o = this.at(w.id);
        if (typeof w.st === 'string' && o instanceof Error) STACKS.set(o, w.st);
        if (typeof o === 'function') return this.standIn(o);
        // Kit data the script holds live reaches kit code as a counted tree, and a store as a copy of its own.
        if (!this.taken) return this.stored(o, depth);
        const from = this.taken.values;
        const tree = treeOf(o, this.taken);
        this.pass(this.taken.values - from);
        return tree;
      }
      case 'E': {
        this.text(String(w.message));
        const err = new Error(String(w.message));
        err.name = String(w.name);
        STACKS.set(err, String(w.st));
        return err;
      }
      case 'g': return this.guestFunction(w.id as number, String(w.n ?? ''));
      case 'q': {
        // A number the kit already waits under names that same promise; a second one in its place would leave the first never settled.
        const waiting = this.awaited.get(w.id as number);
        if (waiting) return waiting.promise;
        let settler!: Omit<Settler, 'promise'>;
        const promise = new Promise((resolve, reject) => { settler = { resolve, reject }; });
        // Closing rejects it whether or not the kit waits on it.
        promise.catch(() => undefined);
        this.awaited.set(w.id as number, { promise, ...settler });
        return promise;
      }
    }
    return undefined;
  }

  /**
   * A kit value as a store keeps it: a list or plain object as a copy that is a tree, counted and placed; a
   * rectangle or a result itself, frozen, so no later script and no kit function alters what the store
   * holds and the kit still knows it for the one it made; anything else as it is.
   */
  private stored(value: unknown, depth: number): unknown {
    if (typeof value !== 'object' || value === null) { this.tally(weight(value)); return value; }
    if (depth > MAX_DEPTH) throw said(new RangeError(DEEP));
    const bag = value as Bag;
    if (isData(value)) {
      this.tally(1);
      const copy = this.placed((Array.isArray(value) ? [] : {}) as Bag, depth);
      for (const k of Object.keys(value)) {
        this.tally(nameWeight(k));
        const x = this.stored(bag[k], depth + 1);
        if (k === 'then' && typeof x === 'function') continue;
        Object.defineProperty(copy, k, { value: x, enumerable: true, writable: true, configurable: true });
      }
      return copy;
    }
    this.tally(kitClass(Object.getPrototypeOf(value) as object) ? fixed(value, depth) : weigh(value));
    return value;
  }

  /** Remembers a list or object as it is, before this script's first write into it. */
  private touch(target: object): void {
    if (this.touched.has(target)) return;
    const keys = Object.keys(target);
    const bag = target as Bag;
    this.touched.set(target, { keys, values: keys.map((k) => bag[k]), ...(Array.isArray(target) ? { length: target.length } : {}) });
  }

  /**
   * Takes a list or object that left the one it was kept in, with every one inside it, out of that store: a write into it
   * afterwards counts for the run alone, neither freeing room in the store nor using it up.
   */
  private detach(value: unknown): void {
    const todo = [value];
    while (todo.length > 0) {
      const v = todo.pop();
      if (typeof v !== 'object' || v === null) continue;
      const home = HOMES.get(v);
      if (!home) continue;
      HOMES.delete(v);
      this.detached.push([v, home]);
      if (v instanceof Map) for (const [k, x] of v) todo.push(k, x);
      else if (v instanceof Set) for (const x of v) todo.push(x);
      else if (isData(v)) for (const k of Object.keys(v)) todo.push((v as Bag)[k]);
    }
  }

  /** Puts back in their stores what was taken out of them since `from` of them had been. */
  private attach(from: number): void {
    for (const [v, home] of this.detached.splice(from)) HOMES.set(v, home);
  }

  /** Puts every list and object this script wrote into back as it was, and the store's count with them. */
  restore(): void {
    this.attach(0);
    for (const [target, was] of this.touched) {
      if (Array.isArray(target)) target.length = 0;
      for (const k of Object.keys(target)) delete (target as Bag)[k];
      was.keys.forEach((k, i) => Object.defineProperty(target, k, { value: was.values[i], enumerable: true, writable: true, configurable: true }));
      if (was.length !== undefined) (target as unknown[]).length = was.length;
    }
    this.touched.clear();
    if (this.store) HOMES.get(this.store)!.book.kept = this.keptBefore;
  }

  /** Notes a function the script can reach, so no message shows its text. */
  private shown(fn: object): void {
    if (this.headed.has(fn)) return;
    this.headed.add(fn);
    this.heads.add(sourceText.call(fn).slice(0, SOURCE_HEAD));
  }

  /**
   * A thrown message as it leaves the kit: the page's engine words some of its own errors with the text of the function they
   * are about, and a message that shows the text of a function this script was handed says only that the use is not supported.
   */
  plain(message: string): string {
    if (!SOURCE_LIKE.test(message)) return message;
    for (const head of this.heads) if (message.includes(head)) return 'a kit function was used in a way it does not support';
    return message;
  }

  private standIn(fn: object): object {
    let stand = this.standIns.get(fn);
    if (!stand) {
      const name = String((fn as { name?: unknown }).name ?? '');
      const words = `[kit function ${name}]`;
      stand = Object.defineProperties((...args: unknown[]): unknown => Reflect.apply(fn as (...a: unknown[]) => unknown, undefined, args), {
        name: { value: name }, toString: { value: () => words }, toJSON: { value: () => words },
      });
      this.standIns.set(fn, stand);
      this.standsFor.set(stand, fn);
      this.shown(stand);
    }
    return stand;
  }

  /** `fn` bound to the value it was read from; a method of a kit class takes its arguments through the size door (`sized`). */
  private method(target: object, key: string | symbol, fn: (...args: unknown[]) => unknown, ofClass: boolean): unknown {
    let named = this.methods.get(target);
    if (!named) this.methods.set(target, named = new Map());
    let entry = named.get(key);
    if (entry?.of !== fn) {
      const bound = ofClass ? (...args: unknown[]): unknown => { sized(args); return Reflect.apply(fn, target, args); } : fn.bind(target);
      named.set(key, entry = { of: fn, bound: Object.defineProperty(bound, 'name', { value: fn.name }) });
    }
    return entry.bound;
  }

  private guestFunction(id: number, name: string): (...args: unknown[]) => unknown {
    let fn = this.guestFunctions.get(id);
    if (!fn) {
      fn = (...args: unknown[]) => {
        if (!this.open) throw said(new TypeError(`${name || 'a function'} belongs to a script that has ended; scripts share data, not functions`));
        const back = this.guest('call', [id, args.map((a) => this.enc(a))]);
        this.taken = { path: [], values: 0 };
        return this.dec(back);
      };
      // Worded by its name wherever kit code puts it into text; its source is this module's.
      const words = `[function ${name}]`;
      Object.defineProperties(fn, { name: { value: name }, toString: { value: () => words }, toJSON: { value: () => words } });
      this.guestFunctions.set(id, fn);
      this.guestFunctionIds.set(fn, id);
    }
    return fn;
  }

  /** Settles the script's side of a kit promise. Runs from a promise callback, so nothing may escape it. */
  private settle(id: number, ok: boolean, value: unknown): void {
    const deliver = (): void => {
      try {
        let wire: Wire;
        try { wire = this.enc(value); } catch (err) { ok = false; wire = this.enc(err); }
        this.guest('settle', [id, ok, wire]);
      } catch (err) {
        this.finish?.(false, err);
      }
    };
    if (this.backlog) { this.backlog.push(deliver); return; }
    if (++this.burst < BURST) { deliver(); return; }
    this.burst = 0;
    const held = this.backlog = [deliver];
    setTimeout(() => {
      if (this.backlog !== held) return;
      this.backlog = undefined;
      for (const next of held) next();
    }, 0);
  }

  /** One operation the script asks of the kit. The reply is JSON: `v` a value, `t` a throw. */
  private serve(op: string, json: string): string {
    try {
      const p = JSON.parse(json) as unknown[];
      this.taken = op === 'set' ? undefined : { path: [], values: 0 };
      if (op === 'settle') {
        const waiting = this.awaited.get(p[0] as number);
        this.awaited.delete(p[0] as number);
        if (waiting) (p[1] ? waiting.resolve : waiting.reject)(this.dec(p[2]));
        return '{}';
      }
      if (op === 'done') {
        this.finish?.(p[0] === true, p[0] === true ? undefined : this.dec(p[1]));
        return '{}';
      }
      const target = this.at(p[0]) as Record<string | symbol, unknown>;
      // An error crosses as its name and message; its stack names the page's files.
      if (target instanceof Error) throw said(new TypeError('an error is not a kit value a script can read into'));
      const name = p[1];
      const denied = typeof name === 'string' && DENIED.has(name);
      // A name that is not a string would only become one, and so pass as any name, once it is used.
      const key = (): string | symbol => {
        if (typeof name !== 'string') throw said(new TypeError('a property name must be a string'));
        if (denied) throw said(new TypeError(`${name} is not reachable from a script`));
        return SYMBOLS[name] ?? name;
      };
      const reply = (v: Wire): string => JSON.stringify({ v });
      switch (op) {
        case 'get': {
          if (denied) return reply(UNDEFINED);
          const k = key();
          let holder: object | null = target;
          while (holder !== null && !Object.prototype.hasOwnProperty.call(holder, k)) holder = Object.getPrototypeOf(holder) as object | null;
          if (holder === null) return reply(UNDEFINED);
          if (holder !== target && !kitClass(holder)) return reply(BUILT_IN);
          const value = target[k];
          // A function is served bound to the value it was read from, a script's own kept function excepted.
          if (typeof value === 'function' && !this.guestFunctionIds.has(value) && !this.standsFor.has(value)) return reply(this.enc(this.method(target, k, value as (...args: unknown[]) => unknown, holder !== target)));
          return reply(this.enc(value, this.live.has(p[0] as number)));
        }
        case 'is': return reply(typeof target === 'function' && this.at(p[1]) instanceof target);
        case 'has': return reply(!denied && key() in target);
        case 'own': return reply(!denied && Object.prototype.hasOwnProperty.call(target, key()));
        case 'keys': return reply(Object.keys(target));
        case 'set': case 'del': {
          if (!writable(target)) throw said(new TypeError('this kit value cannot be changed (a rectangle, a result, a function or a class); make a new one'));
          const k = key();
          // A list or object written back where it already is stays the one it is, so a script that holds it still writes into the store.
          const sent = p[2] as Bag | null;
          if (op === 'set' && typeof sent === 'object' && sent !== null && sent.$ === 'h' && typeof sent.id === 'number'
            && Object.prototype.hasOwnProperty.call(target, k) && typeof target[k] === 'object' && this.held[sent.id] === target[k]) return '{}';
          const home = HOMES.get(target) ?? this.scratch;
          const book = home.book, was = book.kept, parted = this.detached.length;
          this.touch(target);
          try {
            // What the write replaces no longer counts, and is no longer part of what it was in.
            if (Object.prototype.hasOwnProperty.call(target, k) && k !== 'length') { book.kept -= weigh(target[k]); this.detach(target[k]); }
            if (op === 'del') { delete target[k]; return '{}'; }
            this.keeping = home;
            const value = this.dec(p[2], home.level + 1);
            if (k === 'then' && typeof value === 'function') throw said(new TypeError('kit data keeps no function under the name then'));
            if (Array.isArray(target) && typeof k === 'string' && (k === 'length' || isIndex(k)) && !((k === 'length' ? Number(value) : Number(k) + 1) <= MAX_LIST)) {
              throw said(new RangeError(`a list the kit keeps holds at most ${MAX_LIST} items`));
            }
            if (Array.isArray(target) && k === 'length') for (let i = Math.max(0, Number(value)); i < target.length; i++) { book.kept -= weigh(target[i]); this.detach(target[i]); }
            target[k] = value;
            book.kept = Math.max(0, book.kept);
            return '{}';
          } catch (err) {
            book.kept = was;
            this.attach(parted);
            throw err;
          }
        }
        // No receiver crosses: a kit function works on what the kit bound it to, or on nothing.
        case 'call': {
          if (typeof target !== 'function') throw said(new TypeError('this kit value is not a function'));
          return reply(this.enc(Reflect.apply(target as unknown as (...a: unknown[]) => unknown, undefined, (p[1] as unknown[]).map((a) => this.dec(a)))));
        }
        case 'new': {
          // Only a class of the kit is made with new; asked of anything else, the page's engine would word its refusal with the function's text.
          if (typeof target !== 'function') throw said(new TypeError('this kit value is not a class'));
          if (!/^class\b/.test(sourceText.call(target))) throw said(new TypeError(`${kitName(target)} is a function, not a class: call it without new`));
          const args = (p[1] as unknown[]).map((a) => this.dec(a));
          sized(args);
          return reply(this.enc(Reflect.construct(target as unknown as new (...a: unknown[]) => object, args)));
        }
      }
      throw said(new TypeError(`unknown operation ${op}`));
    } catch (err) {
      return JSON.stringify({ t: this.enc(err) });
    }
  }

  /** One operation the kit asks of the script. The script's queued jobs run when the outermost one returns. */
  private guest(op: string, payload: unknown, fn?: QuickJSHandle): Wire {
    if (!this.open) return UNDEFINED;
    const outer = this.depth === 0;
    if (outer && !this.clock.enter()) throw new Error('the script has no running time left');
    const vm = this.vm;
    let text: string;
    try {
      const a = vm.newString(op), b = vm.newString(JSON.stringify(payload));
      this.depth++;
      try {
        const res = vm.callFunction(this.dispatch, vm.undefined, a, b, ...(fn ? [fn] : []));
        if (res.error) throw thrownBy(vm, res.error);
        text = vm.getString(res.value);
        res.value.dispose();
      } finally {
        a.dispose(); b.dispose();
        this.depth--;
      }
      if (outer) this.runJobs();
    } finally {
      if (outer) this.clock.leave();
    }
    return (JSON.parse(text) as { v?: Wire }).v ?? UNDEFINED;
  }

  private runJobs(): void {
    const jobs = this.runtime.executePendingJobs();
    // A job fails only when the engine itself stops it; a script's own errors reject its promises.
    if (jobs.error) this.finish?.(false, thrownBy(this.vm, jobs.error));
  }
}
