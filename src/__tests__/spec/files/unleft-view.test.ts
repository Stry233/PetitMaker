// @vitest-environment jsdom
/** FILE-61: the view the editor opens in, read from the store a page load makes: 2D
 *  after a visit that ended on screen without a leave, and at every later start until the player
 *  switches to 3D; a tab duplicated from one on screen stores nothing. The pages run over a
 *  stand-in for what a browser's pages share: its locks and the channel between its tabs. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { PREFS } from '../../../platform/storage/prefs';

type Store = typeof import('../../../state/store')['useEditorStore'];
/** A page: its store, the stop of its visit watch, and whether its code still runs. */
interface Page { store: Store; stop: () => void; alive: boolean }

/** The tab's mark of a visit on screen, as the session keeps it while the page is in view. */
const MARK = 'petit-planet-visit';
/** The locks the browser's pages hold, each with its page, and the requests waiting for one. */
let held: Map<string, Page>;
let waits: { name: string; grant: () => void }[];
/** False for a browser that refuses every request for a lock. */
let grants: boolean;
/** The page whose start runs now: what it asks of the browser is its own. */
let loading: Page;
let channels: Channel[];

/** The channel between tabs: a message reaches every other listener whose page still runs. */
class Channel extends EventTarget {
  readonly page = loading;
  constructor(readonly name: string) { super(); channels.push(this); }
  postMessage(data: unknown): void {
    for (const other of channels) {
      if (other === this || other.name !== this.name) continue;
      setTimeout(() => { if (other.page.alive) other.dispatchEvent(new MessageEvent('message', { data })); }, 0);
    }
  }
  close(): void {}
}

/** The browser lets a lock go: the request that waited longest for it is granted. */
function letGo(name: string): void {
  held.delete(name);
  const next = waits.findIndex((wait) => wait.name === name);
  if (next >= 0) waits.splice(next, 1)[0]!.grant();
}

function requestLock(name: string, a: unknown, b?: unknown): Promise<unknown> {
  const options = (b ? a : {}) as { ifAvailable?: boolean; signal?: AbortSignal };
  const run = (b ?? a) as (lock: unknown) => unknown;
  if (!grants) return Promise.reject(new DOMException('refused', 'SecurityError'));
  const page = loading;
  return new Promise((resolve, reject) => {
    const grant = (): void => {
      held.set(name, page);
      void Promise.resolve().then(() => run({ name })).then(resolve, reject).finally(() => { if (held.get(name) === page) letGo(name); });
    };
    if (!held.has(name)) grant();
    else if (options.ifAvailable) void Promise.resolve().then(() => run(null)).then(resolve, reject);
    else {
      const wait = { name, grant };
      waits.push(wait);
      options.signal?.addEventListener('abort', () => { waits = waits.filter((other) => other !== wait); reject(new DOMException('aborted', 'AbortError')); });
    }
  });
}

const turns = async (): Promise<void> => { for (let turn = 0; turn < 6; turn += 1) await new Promise((next) => setTimeout(next, 0)); };

/** A page load: the store as its modules make it from what the browser and the tab hold now, then
 *  the session's watch of the visit and what it stores of the view. */
async function pageLoad(): Promise<Page> {
  vi.resetModules();
  const page = { alive: true } as Page;
  loading = page;
  page.store = (await import('../../../state/store')).useEditorStore;
  page.stop = (await import('../../../platform/device/tab/visit-mark')).watchVisit();
  const { keepStartViewAfterUnleft } = await import('../../../state/display/start-view');
  void keepStartViewAfterUnleft(() => page.store.getState().viewMode);
  await turns();
  return page;
}
const locksOf = (page: Page): string[] => [...held].filter(([, holder]) => holder === page).map(([name]) => name);
/** The browser or the device ends the page where it stands: no event reaches it and the tab's mark
 *  stays. `locksGo` false is a browser that has not yet let the page's locks go. */
function ends(page: Page, locksGo = true): void {
  page.alive = false;
  if (locksGo) for (const name of locksOf(page)) letGo(name);
}
/** The page is left as a reload, a closed tab or another address leaves it. */
async function isLeft(page: Page): Promise<void> {
  window.dispatchEvent(new Event('pagehide'));
  page.stop();
  ends(page);
  await turns();
}
const viewOf = (page: Page): string => page.store.getState().viewMode;
const stored = (): string | null => localStorage.getItem(PREFS.viewMode.key);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  held = new Map();
  waits = [];
  channels = [];
  grants = true;
  vi.stubGlobal('BroadcastChannel', Channel);
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: requestLock, query: async () => ({ held: [...held.keys()].map((name) => ({ name })), pending: [] }) },
  });
});
afterEach(() => {
  delete (navigator as { locks?: unknown }).locks;
  Reflect.deleteProperty(document, 'visibilityState');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
  localStorage.clear();
  sessionStorage.clear();
});

describe('the view a start opens in after a visit that ended on screen without a leave', () => {
  spec('FILE-61', 'is 2D whatever view was last used, and stays 2D at later starts until the player switches to 3D', async () => {
    localStorage.setItem(PREFS.viewMode.key, '3d');
    const first = await pageLoad();
    expect(viewOf(first), 'an ordinary start opens in the view last used').toBe('3d');

    ends(first);
    const after = await pageLoad();
    expect(viewOf(after)).toBe('2d');

    // That visit is left in the ordinary way: the next start does not walk back into 3D.
    await isLeft(after);
    const later = await pageLoad();
    expect(viewOf(later)).toBe('2d');

    // The player's own switch is the view of the starts after it.
    later.store.getState().setViewMode('3d');
    await isLeft(later);
    expect(viewOf(await pageLoad())).toBe('3d');
  });

  spec('FILE-61', 'opens a tab duplicated from one on screen in 2D once and leaves the view of every other start as it was', async () => {
    localStorage.setItem(PREFS.viewMode.key, '3d');
    // The first tab is on screen in 3D, its page alive; the browser copies its mark into the new tab.
    const first = await pageLoad();
    const duplicate = await pageLoad();
    expect(viewOf(duplicate)).toBe('2d');
    expect(stored(), 'nothing ended, so nothing is stored').toBe('3d');

    // The first tab is closed later with the duplicate still open: its visit was left, not ended.
    window.dispatchEvent(new Event('pagehide'));
    first.stop();
    ends(first);
    await turns();
    expect(stored(), 'a visit that was left stores nothing in the tab duplicated from it').toBe('3d');
    duplicate.stop();
  });

  spec('FILE-61', 'stores the 2D view once the browser lets the ended page go, where it had not as the next start asked', async () => {
    localStorage.setItem(PREFS.viewMode.key, '3d');
    const first = await pageLoad();
    ends(first, false);
    const reload = await pageLoad();
    expect(viewOf(reload)).toBe('2d');
    expect(stored(), 'the ended page still counts as living').toBe('3d');

    for (const name of locksOf(first)) letGo(name);
    await turns();
    expect(stored()).toBe('2d');
    await isLeft(reload);
    expect(viewOf(await pageLoad())).toBe('2d');
  });

  spec('FILE-61', 'leaves the player\'s own switch to 3D standing when the browser lets the ended page go after it', async () => {
    localStorage.setItem(PREFS.viewMode.key, '3d');
    const first = await pageLoad();
    ends(first, false);
    const reload = await pageLoad();
    reload.store.getState().setViewMode('3d');
    for (const name of locksOf(first)) letGo(name);
    await turns();
    expect(stored()).toBe('3d');
  });

  spec('FILE-61', 'stores nothing in a duplicated tab where the browser grants no lock', async () => {
    grants = false;
    localStorage.setItem(PREFS.viewMode.key, '3d');
    await pageLoad();
    expect(sessionStorage.getItem(MARK), 'the mark names no lock that is not held').toBe('0');
    const duplicate = await pageLoad();
    expect(viewOf(duplicate)).toBe('2d');
    expect(stored()).toBe('3d');
  });

  spec('FILE-61', 'stores nothing where the visit cannot be told from one that goes on', async () => {
    localStorage.setItem(PREFS.viewMode.key, '3d');
    // A mark that names no lock, as a browser without the locks leaves it.
    sessionStorage.setItem(MARK, '0');
    expect(viewOf(await pageLoad())).toBe('2d');
    expect(stored()).toBe('3d');
  });

  spec('FILE-61', 'opens in 2D even where the browser refuses to store the view', async () => {
    localStorage.setItem(PREFS.viewMode.key, '3d');
    ends(await pageLoad());
    const set = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (this === localStorage && key === PREFS.viewMode.key) throw new DOMException('full', 'QuotaExceededError');
      set.call(this, key, value);
    });
    expect(viewOf(await pageLoad())).toBe('2d');
  });
});
