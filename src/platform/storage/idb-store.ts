/**
 * One IndexedDB database holding one object store, opened once and shared by every operation on it.
 * Values go in by structured clone. A database slow on a slow device or a busy page is still working:
 * an operation past the deadline has not answered yet. Only IndexedDB missing, an open that errors or
 * stays blocked past the deadline, or the work's own error or abort (a full disk among them) fails one.
 * No failed open or closed connection is kept: the next operation opens afresh, under its own deadline.
 * Once a local data reset closed storage (`storage-gate.ts`) no database is opened, so none it deleted is made again.
 */
import { storageOpen } from './storage-gate';

/** How deleting a database ended: `deleted` once the browser completed it, which a browser without
 *  IndexedDB reads as too, since it holds nothing; `failed` when the browser refused it; `unfinished`
 *  when it had not completed by the deadline, as a rule behind a connection another tab still holds.
 *  An unfinished deletion may still complete later, and a later one then answers `deleted`. */
export type IdbRemoval = 'deleted' | 'failed' | 'unfinished';

/** An operation's part on the open database: it passes its result to `done`, or calls `fail`. */
type IdbWork<T> = (db: IDBDatabase, done: (value: T) => void, fail: () => void) => void;

interface IdbStore {
  /** Runs `work` on the open database and resolves what it passes `done`, however long the open and
   *  the work take; rejects when the store is unavailable or `work` throws or fails. */
  run<T>(work: IdbWork<T>): Promise<T>;
  /** `run` for a caller with an answer of its own: `fallback` where `run` rejects, and also when the
   *  work, once the database is open, has not answered by the deadline, which leaves it running. */
  settle<T>(work: IdbWork<T>, fallback: T): Promise<T>;
  /** Closes this page's connection and deletes the database, and says how that ended. */
  remove(): Promise<IdbRemoval>;
}

/** An open connection, and `drop`, which stops sharing it so the next operation opens afresh. */
interface Connection {
  readonly db: IDBDatabase;
  readonly drop: () => void;
}

const idb = (): IDBFactory | null => (typeof indexedDB !== 'undefined' ? indexedDB : null);

/** The database `name` with its one object store `store`; `deadlineMs` bounds a blocked open and `settle`'s wait. */
export function idbStore(name: string, store: string, deadlineMs: number): IdbStore {
  let opening: Promise<Connection | null> | null = null;

  const open = (): Promise<Connection | null> => {
    if (opening) return opening;
    const mine = new Promise<Connection | null>((resolve) => {
      const f = idb();
      if (!f || !storageOpen()) { resolve(null); return; }
      let blocked: ReturnType<typeof setTimeout> | undefined;
      let gaveUp = false;
      try {
        const req = f.open(name, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(store);
        req.onsuccess = () => {
          clearTimeout(blocked);
          const db = req.result;
          // An open answering after the store gave up on it holds a connection nothing will use.
          if (gaveUp) { db.close(); return; }
          const drop = (): void => { if (opening === mine) opening = null; };
          // Another tab deleting or upgrading the database (its Local data reset) waits on every open
          // connection, so this one closes and the next operation opens afresh.
          db.onversionchange = () => { db.close(); drop(); };
          // The browser closes a connection itself when the user clears site data or its store fails.
          db.onclose = drop;
          resolve({ db, drop });
        };
        req.onerror = () => { clearTimeout(blocked); resolve(null); };
        // A blocked open still succeeds once the other tab lets go, unless that tab never does.
        req.onblocked = () => { blocked ??= setTimeout(() => { gaveUp = true; resolve(null); }, deadlineMs); };
      } catch { resolve(null); }
    });
    opening = mine;
    void mine.then((conn) => { if (!conn && opening === mine) opening = null; });
    return mine;
  };

  const exec = <T,>(conn: Connection | null, work: IdbWork<T>): Promise<T> => new Promise<T>((resolve, reject) => {
    const fail = (): void => reject(new Error(`IndexedDB database ${name} unavailable`));
    if (!conn) { fail(); return; }
    try { work(conn.db, resolve, fail); } catch (err) {
      // A connection closed without its close event refuses every transaction this way.
      if ((err as { name?: unknown } | null)?.name === 'InvalidStateError') conn.drop();
      fail();
    }
  });

  return {
    run: (work) => open().then((conn) => exec(conn, work)),
    settle: (work, fallback) => open().then((conn) => new Promise((resolve) => {
      const timer = conn ? setTimeout(() => resolve(fallback), deadlineMs) : undefined;
      const give = (value: typeof fallback): void => { clearTimeout(timer); resolve(value); };
      exec(conn, work).then(give, () => give(fallback));
    })),
    remove() {
      const f = idb();
      const was = opening;
      opening = null;
      if (!f) return Promise.resolve('deleted');
      return (was ?? Promise.resolve(null)).then((conn) => {
        conn?.db.close();
        return new Promise<IdbRemoval>((resolve) => {
          const timer = setTimeout(() => resolve('unfinished'), deadlineMs);
          const end = (how: IdbRemoval): void => { clearTimeout(timer); resolve(how); };
          try {
            // A blocked request is left waiting: it succeeds once the other connection closes.
            const req = f.deleteDatabase(name);
            req.onsuccess = () => end('deleted');
            req.onerror = () => end('failed');
          } catch { end('failed'); }
        });
      });
    },
  };
}
