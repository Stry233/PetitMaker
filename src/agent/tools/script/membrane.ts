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
import {
  BOX, DEEP, LONG_NAME, MAX_DEPTH, MAX_DIGITS, MAX_KEPT, MAX_LIST, MAX_SENT, MAX_SENT_TEXT, TEXT_PER_VALUE,
  count, fixed, isData, isIndex, kitClass, nameWeight, sized, treeOf, weigh, weight, type Bag, type Walk,
} from './bounds';
import { inKitWords, said } from './kit-words';
import { GUEST } from './membrane-guest';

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

/** Where a list or object of kit data sits: the count of what its store holds, and how deep below the store it is. */
interface Home { book: Book; level: number }
/** One store's count, and the one `Home` of each depth below it. */
interface Book { kept: number; homes: Home[] }
const HOMES = new WeakMap<object, Home>();
const homeAt = (book: Book, level: number): Home => (book.homes[level] ??= { book, level });

/** A function's text as the page's engine words it in an error of its own, whatever `toString` the function carries. */
const sourceText = Object.getPrototypeOf(() => 0).toString as (this: unknown) => string;
/** How much of a function's text marks a message as showing it: the engine cuts a long one in the middle. */
const SOURCE_HEAD = 24;
/** What a message holds wherever it shows a function's text. */
const SOURCE_LIKE = /=>|\bfunction\b|\bclass\b/;
/** A kit function by the name a script knows it under. */
const kitName = (fn: object): string => String((fn as { name?: unknown }).name ?? '') || 'this kit function';

type Settler = { promise: Promise<unknown>; resolve(value: unknown): void; reject(reason: unknown): void };

/** When the script may run. `enter` is asked each time control passes to the script from outside it and answers whether it may; `leave` follows when control is back. */
interface GuestClock { enter(): boolean; leave(): void }

/** Settled promises handed to the script one after another before the page gets a turn. A script that awaits in a loop would otherwise hold the thread from one settled promise to the next, and no timer of the page would run. */
const BURST = 1000;

/** Whether a script may write into a kit value: only into a plain object or a list. Anything else (a function, a class, a prototype, an instance of a kit class, an error) is met by code that is not the script's and may outlive it. */
function writable(target: object): boolean {
  if (Object.prototype.hasOwnProperty.call(target, 'constructor')) return false;
  if (Array.isArray(target)) return true;
  const proto = Object.getPrototypeOf(target) as unknown;
  return proto === Object.prototype || proto === null;
}

const UNDEFINED: Wire = { $: 'u' };
/** The reply to a read of a name the value has only from one of the page's built-in prototypes. */
const BUILT_IN: Wire = { $: 'i' };
const numberWire = (v: number): Wire => (Number.isFinite(v) && !Object.is(v, -0) ? v : { $: 'n', v: Object.is(v, -0) ? '-0' : String(v) });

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
