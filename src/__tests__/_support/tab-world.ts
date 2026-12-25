/**
 * Several tabs of the app in one process, for the tests of a tab's map: the locks they share, the
 * channel between them, the journal they share and each tab's own session memory, as the browser gives them. A lock is free
 * once its tab lets go or closes; a frozen tab hears nothing, on the channel or of a lock taken from
 * it, until it thaws, while the browser's own answers about the locks stay true throughout.
 */
import type { TabChannel, TabLockHold, TabLocks } from '../../platform/async/tab-locks';
import type { TabMap, TabMessage, TabPorts } from '../../io/storage/maps/tab-map';

/** Has `tab` take map `id` from the tab that has it open and make it its own, as a tab that opens a
 *  map another tab has open does. */
export async function takeMap(tab: TabMap, id: string): Promise<'bound' | 'held' | 'moved'> {
  await tab.takeToOpen(id);
  return tab.bind(id);
}

interface Tab {
  frozen: boolean;
  closed: boolean;
  /** The browser is closing the tab and serves it no lock any more. */
  leaving: boolean;
  /** The browser's next answer about a lock the tab holds is wrong. */
  doubted: boolean;
  /** What reached the tab while it was frozen, in order. */
  waiting: (() => void)[];
  hearers: Set<(message: TabMessage) => void>;
}

export interface WorldTab {
  ports: TabPorts;
  /** The browser begins to close the tab: it lets the tab's locks go and tells the tab so, and
   *  serves it no lock from then on, while the page still runs what it runs as it leaves. */
  leave(): void;
  /** The browser's next answer to this tab about a lock it holds is that it does not, once. */
  doubt(): void;
  /** The tab runs nothing and hears nothing until `thaw`. */
  freeze(): void;
  thaw(): void;
  /** The tab is gone: the browser frees its locks. */
  close(): void;
}

export interface TabWorld {
  /** A new tab; `session` is the session memory it starts with, as a duplicated tab copies its original's. */
  open(session?: string | null): WorldTab;
  /** The names of the locks held now. */
  held(): string[];
  /** The journal the tabs share, as its keys and texts now. */
  journal(): [key: string, text: string][];
  /** Another page of the origin fills the store the journal is kept in (`true`) or empties it again:
   *  while it is full the journal takes no entry and says beforehand that none would fit. */
  fill(on: boolean): void;
  /** From here on, what reaches a tab runs as a later task (`true`), as `tasks` makes it from the start, or as a microtask. */
  deliverAsTasks(on: boolean): void;
}

/** `tasks`: what reaches a tab (a message, a lock taken from it) runs as a later task, as a browser
 *  delivers it, so a tab's own reads that take a task each can run between, and a lock let go is
 *  free a task later, as a browser frees it; else as a microtask, and at once. */
export function tabWorld({ tasks: asTasks = false }: { tasks?: boolean } = {}): TabWorld {
  let tasks = asTasks;
  const tabs = new Set<Tab>();
  const locks = new Map<string, { tab: Tab; lose: () => void }>();
  /** The last work asked to run alone under each name. */
  const alone = new Map<string, Promise<unknown>>();
  /** Runs `run` in `tab` as a later task, or once it thaws; never in a closed tab. */
  const reach = (tab: Tab, run: () => void): void => {
    if (tab.closed) return;
    if (tab.frozen) tab.waiting.push(run);
    else if (tasks) setTimeout(() => { if (!tab.closed) run(); }, 0);
    else void Promise.resolve().then(() => { if (!tab.closed) run(); });
  };

  const journal = new Map<string, string>();
  let full = false;

  return {
    held: () => [...locks.keys()],
    journal: () => [...journal],
    fill: (on) => { full = on; },
    deliverAsTasks: (on) => { tasks = on; },
    open(session = null) {
      const tab: Tab = { frozen: false, closed: false, leaving: false, doubted: false, waiting: [], hearers: new Set() };
      tabs.add(tab);
      let remembered = session;
      const grant = (name: string): TabLockHold => {
        let lose = (): void => {};
        const lost = new Promise<void>((tell) => { lose = tell; });
        const mine = { tab, lose };
        locks.set(name, mine);
        let tellFreed = (): void => {};
        const freed = new Promise<void>((tell) => { tellFreed = tell; });
        const free = (): void => {
          if (locks.get(name) === mine) locks.delete(name);
          tellFreed();
        };
        return {
          release: () => { if (tasks) setTimeout(free, 0); else free(); },
          freed,
          lost,
          held: async () => {
            if (!tab.doubted) return locks.get(name) === mine;
            tab.doubted = false;
            return false;
          },
        };
      };
      const tabLocks: TabLocks = {
        take: async (name) => (tab.leaving || locks.has(name) ? null : grant(name)),
        steal: async (name) => {
          const earlier = locks.get(name);
          const hold = grant(name);
          if (earlier) reach(earlier.tab, earlier.lose);
          return hold;
        },
        names: async () => (tab.leaving ? [] : [...locks.keys()]),
        heldByOther: async (name) => !tab.leaving && locks.has(name) && locks.get(name)!.tab !== tab,
        alone: (name, work) => {
          const mine = (alone.get(name) ?? Promise.resolve()).then(work);
          alone.set(name, mine.catch(() => {}));
          return mine;
        },
      };
      const channel: TabChannel<TabMessage> = {
        post: (message) => {
          for (const other of tabs) if (other !== tab) reach(other, () => { for (const hear of other.hearers) hear(message); });
        },
        listen: (hear) => {
          tab.hearers.add(hear);
          return () => tab.hearers.delete(hear);
        },
      };
      return {
        ports: {
          locks: tabLocks,
          channel,
          session: { get: () => remembered, set: (id) => { remembered = id; } },
          journal: {
            set: (key, text) => { if (full) return false; journal.set(key, text); return true; },
            remove: (key) => { journal.delete(key); },
            fits: () => !full,
            all: () => [...journal].map(([key, text]) => ({ key, text })),
          },
        },
        leave: () => {
          tab.leaving = true;
          for (const [name, hold] of locks) {
            if (hold.tab !== tab) continue;
            locks.delete(name);
            reach(tab, hold.lose);
          }
        },
        doubt: () => { tab.doubted = true; },
        freeze: () => { tab.frozen = true; },
        thaw: () => {
          tab.frozen = false;
          for (const run of tab.waiting.splice(0)) reach(tab, run);
        },
        close: () => {
          tab.closed = true;
          tabs.delete(tab);
          for (const [name, hold] of locks) if (hold.tab === tab) locks.delete(name);
        },
      };
    },
  };
}
