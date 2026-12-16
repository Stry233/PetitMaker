/** The script half of the boundary, a program the script's own engine evaluates. A script can rewrite it, so the kit half trusts nothing it sends. */

/** The script half; evaluates to the function the kit half calls. */
export const GUEST = `(function () {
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
