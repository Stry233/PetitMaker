/**
 * A double of the Xiaohongshu small-tool container's storage, written from the platform's ability
 * document alone (sections 3.1, 3.6 and 3.7 as read on 2026-12-23): `data` is JSON text, a call answers
 * `{ errMsg: "<api>:ok" }` or rejects with `{ errMsg: "<api>:fail ..." }`, one key holds 1 MB and the
 * tool 10 MB, and a key that holds nothing reads as `""` on iOS. What the document leaves unsaid is a
 * choice of this double, taken against the app: bytes are UTF-8, a megabyte is 1,000,000 bytes, and a
 * key that holds nothing rejects on Android. Where the document's silence can be read two ways and the
 * app could lean on one, the other is a switch of the device (`DeviceOptions`), of a page
 * (`storesUnanswered`) or of a failed write (`failWrites`' `lands`): the document says of a call that
 * failed "存储接口调用失败也不等于写入一定未发生".
 */
interface DeviceOptions {
  keyBytes?: number;
  totalBytes?: number;
  /** What the document leaves unsaid, each the way that is harder on the app when set. */
  /** A key may hold only letters, digits and `-`, as the document's own examples do. */
  plainKeys?: boolean;
  /** `data` must be the JSON of an object or an array, as every example of the document is. */
  objectsOnly?: boolean;
  /** `getStorageInfo` names no `keys` while the store is empty. */
  noKeysWhenEmpty?: boolean;
  /** `removeStorage` of a key that holds nothing answers `fail`. */
  missingRemoveFails?: boolean;
  /** Calls served at once; one past them answers `fail`. */
  atOnce?: number;
}

interface PageOptions {
  /** The client's build number, on the page's launch options; none where omitted. */
  buildVersion?: number | string;
  /** The build number `getLaunchOptions` answers, for a page that carries none. */
  asked?: number;
  system?: 'ios' | 'android';
  /** Storage calls the page still makes before the tool is closed: a call past them never answers. */
  closesAfter?: number;
  /** Whether a write the page makes after it is closed is stored all the same, though never answered. */
  storesUnanswered?: boolean;
  /** Calls the double leaves out, as a client without them does. */
  without?: readonly string[];
}

const bytes = (text: string): number => new TextEncoder().encode(text).length;

/** One phone's copy of the tool's storage, which outlives each opening of the tool. */
export function xhsDevice(options: DeviceOptions = {}) {
  const { keyBytes = 1_000_000, totalBytes = 10_000_000, plainKeys = false, objectsOnly = false } = options;
  const { noKeysWhenEmpty = false, missingRemoveFails = false, atOnce = Infinity } = options;
  const data = new Map<string, string>();
  const used = (): number => [...data].reduce((sum, [key, text]) => sum + bytes(key) + bytes(text), 0);
  /** Calls answered so far, by name, over every opening. */
  const calls: string[] = [];
  /** Writes the container fails from now on, by answering `fail`, and whether each is stored all the same. */
  let failing = 0;
  let failedLand = false;
  let flying = 0;
  const store = (key: string, text: string): void => {
    if (typeof key !== 'string' || typeof text !== 'string') throw new Error('invalid parameter');
    if (plainKeys && !/^[A-Za-z0-9-]+$/.test(key)) throw new Error('invalid key');
    const parsed: unknown = JSON.parse(text);
    if (objectsOnly && (parsed === null || typeof parsed !== 'object')) throw new Error('data is not an object');
    if (bytes(key) + bytes(text) > keyBytes) throw new Error('exceeds the key limit');
    if (used() - (data.has(key) ? bytes(key) + bytes(data.get(key)!) : 0) + bytes(key) + bytes(text) > totalBytes) throw new Error('exceeds the storage limit');
    data.set(key, text);
  };
  return {
    data,
    calls,
    used,
    /** The next `count` writes answer `fail`; with `lands`, each is stored before it does. */
    failWrites(count: number, lands = false): void { failing = count; failedLand = lands; },
    /** A new opening of the tool on this phone: what the container puts on `window.xhs`. */
    page({ buildVersion, asked, system = 'ios', closesAfter = Infinity, storesUnanswered = false, without = [] }: PageOptions = {}) {
      let left = closesAfter;
      let tellClosed = (): void => undefined;
      /** Resolves once the page made a call past its last: the tool is closed from then on. */
      const closed = new Promise<void>((resolve) => { tellClosed = resolve; });
      /** Answers `work` after the call returned, as a call across the container's bridge does; never once the tool is closed. */
      const call = <T,>(api: string, work: () => T, unanswered?: () => void): Promise<T & { errMsg: string }> => new Promise((resolve, reject) => {
        if (left <= 0) {
          if (storesUnanswered) { try { unanswered?.(); } catch { /* a write the container would refuse */ } }
          tellClosed();
          return;
        }
        left--;
        if (flying >= atOnce) { reject({ errMsg: `${api}:fail too many calls` }); return; }
        flying++;
        void Promise.resolve().then(() => {
          flying--;
          calls.push(api);
          try { resolve({ ...work(), errMsg: `${api}:ok` }); } catch (error) { reject({ errMsg: `${api}:fail ${String((error as Error).message)}` }); }
        });
      });
      const miniTool: Record<string, unknown> = {
        getLaunchOptions: () => call('getLaunchOptions', () => (asked === undefined ? {} : { miniToolEnv: { buildVersion: asked } })),
        setStorage: ({ key, data: text }: { key: string; data: string }) => call('setStorage', () => {
          if (failing > 0) {
            failing--;
            if (failedLand) store(key, text);
            throw new Error('internal error');
          }
          store(key, text);
          return {};
        }, () => store(key, text)),
        getStorage: ({ key }: { key: string }) => call('getStorage', () => {
          if (!data.has(key) && system === 'android') throw new Error('data not found');
          return { data: data.get(key) ?? '' };
        }),
        getStorageInfo: () => call('getStorageInfo', () => ({ ...(noKeysWhenEmpty && data.size === 0 ? {} : { keys: [...data.keys()] }), usedBytes: used(), limitBytes: totalBytes })),
        removeStorage: ({ key }: { key: string }) => call('removeStorage', () => {
          if (missingRemoveFails && !data.has(key)) throw new Error('data not found');
          data.delete(key);
          return {};
        }, () => { data.delete(key); }),
        clearStorage: () => call('clearStorage', () => { data.clear(); return {}; }),
      };
      for (const name of without) delete miniTool[name];
      return {
        closed,
        /** The tool is closed after `count` more storage calls, counted from now. */
        closeAfter(count: number): void { left = count; },
        xhs: { miniTool, ...(buildVersion === undefined ? {} : { launchOptions: { miniToolEnv: { buildVersion } } }) } as NonNullable<Window['xhs']>,
      };
    },
  };
}

type Done = null | (() => void);

/** A stand-in for one IndexedDB database with one object store, holding `records`, enough for the
 *  blueprint library's reads, writes and deletion. `exists` says whether the browser holds the
 *  database, which an open makes unless its upgrade is aborted; `opened` counts the opens asked,
 *  `created` the databases an open made, and `deleted` tells whether the database was deleted. */
export function browserDatabase(records: Map<string, unknown>) {
  const state = { deleted: false, exists: true, opened: 0, created: 0 };
  const later = <T extends { onsuccess: null | (() => void) }>(request: T): T => { queueMicrotask(() => request.onsuccess?.()); return request; };
  const factory = {
    open: () => {
      const db = {
        close: () => undefined, onversionchange: null, onclose: null,
        createObjectStore: () => undefined,
        transaction: () => {
          const tx = { oncomplete: null as null | (() => void), onerror: null, onabort: null, objectStore: () => store };
          const done = (): void => queueMicrotask(() => tx.oncomplete?.());
          const store = {
            getAllKeys: () => later({ result: [...records.keys()], onsuccess: null as Done, onerror: null }),
            getAll: () => later({ result: [...records.values()].map((value) => structuredClone(value)), onsuccess: null as Done, onerror: null }),
            put: (value: unknown, id: string) => { records.set(id, structuredClone(value)); done(); },
            delete: (id: string) => { records.delete(id); done(); },
          };
          return tx;
        },
      };
      state.opened++;
      const request = {
        result: db, transaction: null as null | { abort: () => void },
        onsuccess: null as null | (() => void), onerror: null as null | (() => void), onblocked: null,
        onupgradeneeded: null as null | ((event: { oldVersion: number }) => void),
      };
      queueMicrotask(() => {
        if (!state.exists) {
          // A database the browser does not hold is made by the open unless its upgrade is aborted.
          let aborted = false;
          request.transaction = { abort: () => { aborted = true; } };
          request.onupgradeneeded?.({ oldVersion: 0 });
          if (aborted) { request.onerror?.(); return; }
          state.exists = true;
          state.created++;
        }
        request.onsuccess?.();
      });
      return request;
    },
    deleteDatabase: () => {
      const request = { onsuccess: null as null | (() => void), onerror: null, onblocked: null };
      queueMicrotask(() => { records.clear(); state.deleted = true; state.exists = false; request.onsuccess?.(); });
      return request;
    },
  };
  return { factory, state };
}
