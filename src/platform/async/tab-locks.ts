/**
 * What the tabs of this app know of one another: a named Web Lock a tab holds for as long as it
 * edits a map, which the browser frees when the tab closes or dies, and one BroadcastChannel on which
 * tabs tell each other of changes. Both are asked for by feature, never by browser.
 */

/** A lock this tab holds. */
export interface TabLockHold {
  /** Lets the lock go. */
  release(): void;
  /** Resolves once the browser has let the lock go, which it does after `release` returns, as the
   *  request that holds it settles: until then `take` (`ifAvailable`) finds it held, in this tab too,
   *  while a request that waits is queued behind the release and granted in the order requested. */
  readonly freed: Promise<void>;
  /** Resolves once another tab took the lock from this one (`TabLocks.steal`); never otherwise. */
  readonly lost: Promise<void>;
  /** Asks the browser whether this tab holds the lock now, which a tab waking from a freeze cannot
   *  know from its own memory. */
  held(): Promise<boolean>;
}

export interface TabLocks {
  /** Takes the lock `name` where no tab holds it; null where one does. */
  take(name: string): Promise<TabLockHold | null>;
  /** Takes the lock `name` from whichever tab holds it, whose hold then reports `lost`. */
  steal(name: string): Promise<TabLockHold>;
  /** The names of the locks any tab holds, this one included. */
  names(): Promise<readonly string[]>;
  /** Whether a tab other than this one holds the lock `name`. */
  heldByOther(name: string): Promise<boolean>;
  /** Runs `work` while this tab holds the lock `name`, after every tab that asked before it, and
   *  answers what it answers: work that must run in one tab at a time. */
  alone<T>(name: string, work: () => Promise<T>): Promise<T>;
}

/** One channel between the tabs: a message reaches every other tab listening, never its sender. */
export interface TabChannel<M> {
  post(message: M): void;
  listen(hear: (message: M) => void): () => void;
}

/** Whether this browser has the Web Locks API, which a map kept as its own record needs. */
export function tabLocksAvailable(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.locks?.request === 'function';
}

/** Proves the Web Locks by use: a lock taken and let go, and the held locks read. Rejects or
 *  answers false where either is refused; a call that never answers leaves this unanswered, which
 *  its caller bounds. */
export async function proveTabLocks(): Promise<boolean> {
  if (!tabLocksAvailable()) return false;
  const taken = await navigator.locks.request('petit-maps-proof', async () => true);
  await navigator.locks.query();
  return taken === true;
}

/** Resolves once no tab holds the lock `name`: at once where none does, else as its holder lets
 *  it go or ends, which is the one word the browser gives of a page that ended. Rejects when
 *  `dropped` aborts first. */
export async function tabLockFreed(name: string, dropped?: AbortSignal): Promise<void> {
  await navigator.locks.request(name, dropped ? { signal: dropped } : {}, async () => {});
}

/** This page's id among the lock holders, the same for every lock it holds; read as its first lock is granted. */
let self: string | undefined;

function request(name: string, options: LockOptions): Promise<TabLockHold | null> {
  return new Promise<TabLockHold | null>((resolve) => {
    let release = (): void => {};
    const kept = new Promise<void>((free) => { release = free; });
    let tellFreed = (): void => {};
    const freed = new Promise<void>((tell) => { tellFreed = tell; });
    let tellLost = (): void => {};
    const lost = new Promise<void>((tell) => { tellLost = tell; });
    let granted = false;
    const held = async (): Promise<boolean> => {
      const state = await navigator.locks.query();
      return (state.held ?? []).some((lock) => lock.name === name && (self === undefined || lock.clientId === self));
    };
    navigator.locks.request(name, options, async (lock) => {
      if (!lock) { resolve(null); return; }
      granted = true;
      // The lock is exclusive, so its one holder now is this tab.
      self ??= (await navigator.locks.query().catch(() => null))?.held?.find((entry) => entry.name === name)?.clientId;
      resolve({ release, freed, lost, held });
      await kept;
    }).then(tellFreed, () => {
      tellFreed();
      // A granted request rejects when another tab steals the lock. One that fails before it was
      // granted is a browser refusing the API: the tab goes on as the only one it knows of.
      if (granted) tellLost(); else resolve({ release, freed, lost, held: () => Promise.resolve(true) });
    });
  });
}

/** The browser's Web Locks. */
export const browserTabLocks: TabLocks = {
  take: (name) => request(name, { ifAvailable: true }),
  steal: (name) => request(name, { steal: true }).then((hold) => hold!),
  names: async () => ((await navigator.locks.query()).held ?? []).flatMap((lock) => (lock.name === undefined ? [] : [lock.name])),
  heldByOther: async (name) => ((await navigator.locks.query()).held ?? []).some((lock) => lock.name === name && lock.clientId !== self),
  alone: <T,>(name: string, work: () => Promise<T>): Promise<T> => navigator.locks.request(name, work) as Promise<T>,
};

/** The channel `name` between this app's tabs; where the browser has no BroadcastChannel nothing is
 *  posted and nothing heard. */
export function browserTabChannel<M>(name: string): TabChannel<M> {
  if (typeof BroadcastChannel === 'undefined') return { post: () => {}, listen: () => () => {} };
  const channel = new BroadcastChannel(name);
  return {
    post: (message) => channel.postMessage(message),
    listen: (hear) => {
      const onMessage = (event: MessageEvent<M>): void => hear(event.data);
      channel.addEventListener('message', onMessage);
      return () => channel.removeEventListener('message', onMessage);
    },
  };
}
