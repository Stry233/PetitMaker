/** Every database the page keeps open steps aside when another tab deletes or upgrades it, as a
 *  Local data reset there does, so that reset is never blocked here; the next use opens it afresh, as
 *  it does after an open that failed or a connection the browser closed. */
import { afterEach, expect, it, vi } from 'vitest';
import { deleteBlueprintDb, readBlueprintDb, writeBlueprintDb } from '../../../platform/storage/blueprint-db';
import { deleteFigureCache, readFigureCache, writeFigureCache } from '../../../platform/storage/figure-cache';
import { deleteVault, sealSecret } from '../../../platform/storage/vault';

interface FakeDb {
  close: () => void;
  closed: boolean;
  onversionchange: (() => void) | null;
  onclose: (() => void) | null;
  /** Closed by the browser itself: every transaction asked of it throws, as a closing connection's does. */
  gone: boolean;
  transaction: () => unknown;
}

/** How the first open answers; every later open succeeds. */
type FirstOpen = 'succeeds' | 'errors' | 'stays blocked' | 'throws';

/** A request answering `result` on the next microtask. */
function answer(result: unknown) {
  const r = { result, onsuccess: null as null | (() => void), onerror: null };
  queueMicrotask(() => r.onsuccess?.());
  return r;
}

/** An IndexedDB whose first open answers as `firstOpen` says and every later one succeeds, each with a
 *  fresh connection holding nothing, whose writes complete on the next microtask, and whose first
 *  `stalls` reads never answer. */
function fakeIndexedDb({ stalls = 0, firstOpen = 'succeeds' }: { stalls?: number; firstOpen?: FirstOpen } = {}) {
  const opened: FakeDb[] = [];
  const puts = vi.fn();
  const transaction = () => {
    const tx = { oncomplete: null as null | (() => void), onerror: null, onabort: null, objectStore: () => store };
    const store = {
      get: () => (stalls-- > 0 ? { onsuccess: null, onerror: null } : answer(undefined)), getAll: () => answer([]), getAllKeys: () => answer([]),
      put: () => { puts(); queueMicrotask(() => tx.oncomplete?.()); }, delete: () => {},
    };
    return tx;
  };
  let opens = 0;
  const factory = {
    open: vi.fn(() => {
      const how = opens++ === 0 ? firstOpen : 'succeeds';
      if (how === 'throws') throw new DOMException('The operation is insecure.', 'SecurityError');
      const db: FakeDb = {
        closed: false, gone: false, close: () => { db.closed = true; }, onversionchange: null, onclose: null,
        transaction: () => {
          if (db.gone) throw new DOMException('The database connection is closing.', 'InvalidStateError');
          return transaction();
        },
      };
      const req = {
        result: db, onsuccess: null as null | (() => void), onupgradeneeded: null,
        onerror: null as null | (() => void), onblocked: null as null | (() => void),
      };
      queueMicrotask(() => {
        if (how === 'errors') req.onerror?.();
        else if (how === 'stays blocked') req.onblocked?.();
        else { opened.push(db); req.onsuccess?.(); }
      });
      return req;
    }),
    deleteDatabase: vi.fn(() => {
      const req = { onsuccess: null as null | (() => void), onerror: null, onblocked: null };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    }),
  };
  return { factory, opened, puts };
}

/** Each database the page keeps: `reset` drops the page's connection as Local data does, and `save`
 *  writes one value, settling whether or not the database took it. */
const LIBRARY = { database: 'the blueprint library', reset: deleteBlueprintDb, save: () => writeBlueprintDb('b', {}).catch(() => {}) };
const CACHE = { database: 'the figure cache', reset: deleteFigureCache, save: () => writeFigureCache('f', 1, 'f') };
const VAULT = { database: 'the key vault', reset: deleteVault, save: () => sealSecret('key') };
const DATABASES = [LIBRARY, CACHE, VAULT];
/** The vault keeps its key once read, so only the databases asked on every use meet a closed connection. */
const ASKED_EACH_USE = [LIBRARY, CACHE];

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it.each([
  { database: 'the blueprint library', use: () => readBlueprintDb() },
  { database: 'the figure cache', use: () => readFigureCache('figure') },
  { database: 'the key vault', use: async () => { await deleteVault(); return sealSecret('key'); } },
])('$database closes its connection when another tab changes the database, and reopens on the next use', async ({ use }) => {
  const { factory, opened } = fakeIndexedDb();
  vi.stubGlobal('indexedDB', factory);
  await use();
  expect(opened.length).toBeGreaterThan(0);
  for (const db of opened) db.onversionchange?.();
  expect(opened.filter((db) => !db.closed)).toEqual([]);
  const opens = factory.open.mock.calls.length;
  await use();
  expect(factory.open.mock.calls.length).toBe(opens + 1);
});

it.each(['errors', 'throws'] as const)('the blueprint library\'s read rejects when the open $0, so a library that could not be read is never taken for an empty one', async (failure) => {
  const { factory } = fakeIndexedDb({ firstOpen: failure });
  vi.stubGlobal('indexedDB', factory);
  await deleteBlueprintDb();
  await expect(readBlueprintDb()).rejects.toThrow();
  expect(await readBlueprintDb()).toEqual([]);
});

it('the key vault asks again after a read that ran past its deadline, and makes its key only once it has answered', async () => {
  const { factory, puts } = fakeIndexedDb({ stalls: 1 });
  vi.stubGlobal('indexedDB', factory);
  await deleteVault();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const stalled = sealSecret('key');
  await vi.advanceTimersByTimeAsync(5000);
  expect(await stalled).toBeNull();
  expect(puts).not.toHaveBeenCalled();
  vi.useRealTimers();
  expect(await sealSecret('key')).not.toBeNull();
  expect(puts).toHaveBeenCalledTimes(1);
});

it.each(DATABASES.flatMap((d) => (['errors', 'stays blocked', 'throws'] as const).map((failure) => ({ ...d, failure }))))(
  '$database saves again after an open that $failure, without a reload',
  async ({ reset, save, failure }) => {
    const { factory, puts } = fakeIndexedDb({ firstOpen: failure });
    vi.stubGlobal('indexedDB', factory);
    await reset();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const refused = save();
    await vi.advanceTimersByTimeAsync(5000);
    await refused;
    expect(puts).not.toHaveBeenCalled();
    vi.useRealTimers();
    await save();
    expect(puts).toHaveBeenCalledTimes(1);
  },
);

it.each(ASKED_EACH_USE)('$database opens afresh after the browser closes its connection, as clearing the site data does', async ({ reset, save }) => {
  const { factory, opened, puts } = fakeIndexedDb();
  vi.stubGlobal('indexedDB', factory);
  await reset();
  await save();
  for (const db of opened) { db.gone = true; db.onclose?.(); }
  await save();
  expect(puts).toHaveBeenCalledTimes(2);
});

it.each(ASKED_EACH_USE)('$database opens afresh once it finds its connection closed without a close event', async ({ reset, save }) => {
  const { factory, opened, puts } = fakeIndexedDb();
  vi.stubGlobal('indexedDB', factory);
  await reset();
  await save();
  for (const db of opened) db.gone = true;
  await save();
  await save();
  expect(puts).toHaveBeenCalledTimes(2);
});
