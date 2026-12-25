// @vitest-environment jsdom
/** The Xiaohongshu small tool's storage where the container does not behave as hoped: a call that fails
 *  after it stored, a call that never answers, a page still writing as the tool opens again, a part that
 *  is gone, and each reading of what the platform's document leaves unsaid. A save is never destroyed
 *  by any of them, the tool always starts, and what is not stored is answered as not stored. Proven
 *  against the double (`_support/xhs-container.ts`), never in the app itself. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserDatabase, xhsDevice } from '../../_support/xhs-container';
import * as backend from '../../../io/storage/maps/map-backend';
import { openHostStorage } from '../../../platform/host/host-bridge-xhs';
import * as blueprints from '../../../platform/storage/blueprint-db';
import * as prefs from '../../../platform/storage/prefs';
import { __resetStorageGate } from '../../../platform/storage/storage-gate';

type Device = ReturnType<typeof xhsDevice>;
type Page = ReturnType<Device['page']>;
type Sdk = Record<string, (options: { key: string; data: string }) => Promise<unknown>>;
const NEW_CLIENT = 9460000;
const SAVE = 'petit-planet-autosave';

async function open(page: Page) {
  prefs.__resetHostStore();
  window.xhs = page.xhs;
  const store = await openHostStorage!();
  if (store) prefs.keepInHostStore(store);
  return { store, prefs, backend, blueprints };
}
const put = (opened: Awaited<ReturnType<typeof open>>, save: string) => opened.backend.oneMapBackend.put(opened.backend.ONE_MAP_ID, null, save);
const longText = (chars: number, seed: string): string => {
  let text = '';
  for (let i = 0; text.length < chars; i++) text += `${seed}${i}"\\é地图😀`;
  return text.slice(0, chars);
};
const BEFORE = longText(1_000_000, 'b');
const AFTER = longText(1_400_000, 'c');
/** Whether `text` is the entry that names a long value's parts. */
const isHead = (text: string | undefined): boolean => { try { return typeof (JSON.parse(text ?? 'null') as { parts?: unknown } | null)?.parts === 'number'; } catch { return false; } };
const partKeys = (device: Device): string[] => [...device.data.keys()].filter((key) => key.startsWith('petit-planet-part'));
/** The container's part of erasing local data, as `io/storage/local-reset.ts` runs it: the page-wide
 *  libraries the whole reset also wipes stand wiped until a reload, so one file runs it whole only once
 *  (`host-storage-xhs.test.ts`). */
const eraseOwn = (): Promise<boolean> => { prefs.removeOwnStorage(); return prefs.ownStorageSettled(); };
const ended = async (promise: Promise<unknown> | unknown): Promise<boolean> => {
  let done = false;
  void Promise.resolve(promise).then(() => { done = true; }, () => { done = true; });
  for (let i = 0; i < 200; i++) await Promise.resolve();
  return done;
};

const records = new Map<string, unknown>();
const database = browserDatabase(records);
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  records.clear();
  Object.assign(database.state, { deleted: false, exists: true, opened: 0, created: 0 });
  vi.stubGlobal('indexedDB', database.factory);
});
afterEach(() => {
  delete window.xhs;
  prefs.__resetHostStore();
  __resetStorageGate();
  // A database that never answered stays the page's connection: the next test opens its own.
  void blueprints.deleteBrowserBlueprints();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a save the container holds is never destroyed', () => {
  it('[FILE-65] reads the new save where the container stored its head and answered that it failed', async () => {
    const device = xhsDevice();
    expect(await put(await open(device.page({ buildVersion: NEW_CLIENT })), BEFORE)).toBe('stored');
    const page = device.page({ buildVersion: NEW_CLIENT });
    const sdk = page.xhs.miniTool as Sdk;
    const set = sdk.setStorage!;
    let failed = 0;
    sdk.setStorage = async (options) => {
      const answer = await set(options);
      if (options.key === SAVE && isHead(options.data) && failed++ === 0) throw { errMsg: 'setStorage:fail timeout' };
      return answer;
    };
    await put(await open(page), AFTER);
    expect(failed).toBeGreaterThan(0);
    expect((await open(device.page({ buildVersion: NEW_CLIENT }))).backend.readSlot()).toBe(AFTER);
  });

  it('[FILE-65] keeps the save where an earlier page is still writing it as the tool opens again', async () => {
    const device = xhsDevice();
    expect(await put(await open(device.page({ buildVersion: NEW_CLIENT })), BEFORE)).toBe('stored');
    const oldPage = device.page({ buildVersion: NEW_CLIENT });
    const sdk = oldPage.xhs.miniTool as Sdk;
    const set = sdk.setStorage!;
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let reached = (): void => undefined;
    const atHead = new Promise<void>((resolve) => { reached = resolve; });
    sdk.setStorage = async (options) => {
      if (options.key === SAVE && isHead(options.data)) { reached(); await gate; }
      return set(options);
    };
    prefs.__resetHostStore();
    window.xhs = oldPage.xhs;
    const oldStore = (await openHostStorage!())!;
    oldStore.setItem(SAVE, AFTER);
    const oldDone = oldStore.confirmed!([SAVE]);
    await atHead;
    // The tool is opened again while the earlier page's head waits at the bridge.
    const next = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(next.backend.readSlot()).toBe(BEFORE);
    await next.store!.settled!();
    release();
    await oldDone;
    await oldStore.settled!();
    expect((await open(device.page({ buildVersion: NEW_CLIENT }))).backend.readSlot()).toBe(AFTER);
  });

  it('[FILE-65] takes back the parts of a save whose write failed before anything named them', async () => {
    const device = xhsDevice();
    expect(await put(await open(device.page({ buildVersion: NEW_CLIENT })), BEFORE)).toBe('stored');
    const page = device.page({ buildVersion: NEW_CLIENT });
    const sdk = page.xhs.miniTool as Sdk;
    const set = sdk.setStorage!;
    let parts = 0;
    // The second part of every save is refused, as where the store has no room for it.
    sdk.setStorage = (options) => (options.key.startsWith('petit-planet-part') && parts++ % 2 === 1 ? Promise.reject({ errMsg: 'setStorage:fail' }) : set(options));
    const opened = await open(page);
    const held = partKeys(device).length;
    for (let tries = 0; tries < 5; tries++) expect(await put(opened, AFTER)).toBe('refused');
    expect(await opened.store!.confirmed!([SAVE])).toBe('refused');
    expect(partKeys(device).length).toBe(held);
    expect((await open(device.page({ buildVersion: NEW_CLIENT }))).backend.readSlot()).toBe(BEFORE);
  });

  it('[FILE-65] reads the save before where a part of the newest is gone', async () => {
    const device = xhsDevice();
    expect(await put(await open(device.page({ buildVersion: NEW_CLIENT })), BEFORE)).toBe('stored');
    const earlier = [...device.data].filter(([key]) => key.startsWith('petit-planet-part'));
    const second = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(await put(second, AFTER)).toBe('stored');
    await second.store!.settled!();
    // The earlier save's parts as they stood until the new one was read back, and one part of the new one lost.
    for (const [key, text] of earlier) device.data.set(key, text);
    device.data.delete(partKeys(device).find((key) => !earlier.some(([name]) => name === key))!);
    expect((await open(device.page({ buildVersion: NEW_CLIENT }))).backend.readSlot()).toBe(BEFORE);
  });

  it('[FILE-65] sets a save it cannot read aside when the next one is stored, and erasing local data removes both', async () => {
    const device = xhsDevice();
    const first = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(await put(first, BEFORE)).toBe('stored');
    await first.store!.settled!();
    const lost = partKeys(device)[0]!;
    const kept = partKeys(device).filter((key) => key !== lost);
    const head = device.data.get(SAVE)!;
    device.data.delete(lost);
    device.data.set('petit-planet-custom-planets', '[1,2,3]');
    const second = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(second.backend.readSlot()).toBeNull();
    expect(await put(second, 'a new map')).toBe('stored');
    await second.store!.settled!();
    // The entry that could not be read stands under another key, with the parts it names.
    expect([...device.data.values()]).toContain(head);
    for (const key of kept) expect(device.data.has(key)).toBe(true);
    const third = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(third.backend.readSlot()).toBe('a new map');
    expect(await eraseOwn()).toBe(true);
    expect([...device.data.keys()]).toEqual([]);
  });
});

describe('a call that never answers', () => {
  it('[FILE-63] starts the tool, keeping nothing, where the container never answers the opening', async () => {
    vi.useFakeTimers();
    const device = xhsDevice();
    window.xhs = device.page({ buildVersion: NEW_CLIENT, closesAfter: 0 }).xhs;
    const opening = openHostStorage!();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await ended(opening)).toBe(true);
    prefs.keepInHostStore((await opening)!);
    expect(prefs.storePref('locale', 'en')).toBe('refused');
    expect(Object.keys(localStorage)).toEqual([]);
  });

  it('[FILE-63] starts the tool where the earlier package\'s database never answers', async () => {
    vi.useFakeTimers();
    const device = xhsDevice();
    localStorage.setItem(SAVE, 'earlier map');
    vi.stubGlobal('indexedDB', { open: () => ({ onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null }), deleteDatabase: database.factory.deleteDatabase });
    window.xhs = device.page({ buildVersion: NEW_CLIENT }).xhs;
    const opening = openHostStorage!();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await ended(opening)).toBe(true);
    prefs.keepInHostStore((await opening)!);
    // The earlier map is shown; once the container gave it back, the browser keeps no copy to carry again.
    expect(backend.readSlot()).toBe('earlier map');
    expect(prefs.hostKeyStore()!.getItem('petit-planet-carried')).toBe('started');
    expect(localStorage.getItem(SAVE)).toBeNull();
    // Erasing does not wait for that database for good.
    const deleting = blueprints.deleteBlueprintDb();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await ended(deleting)).toBe(true);
    expect(await deleting).toBe('unfinished');
  });

  it('[FILE-64] records no unanswered database where no earlier package is known', async () => {
    vi.useFakeTimers();
    const real = window.localStorage;
    vi.stubGlobal('localStorage', new Proxy(real, {
      get(target, name) {
        if (name === 'length' || name === 'key' || name === 'getItem') throw new DOMException('denied', 'SecurityError');
        return Reflect.get(target, name);
      },
    }));
    vi.stubGlobal('indexedDB', { open: () => ({ onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null }), deleteDatabase: database.factory.deleteDatabase });
    const device = xhsDevice();
    window.xhs = device.page({ buildVersion: NEW_CLIENT }).xhs;
    prefs.__resetHostStore();
    const opening = openHostStorage!();
    await vi.advanceTimersByTimeAsync(60_000);
    prefs.keepInHostStore((await opening)!);
    expect(await prefs.hostKeyStore()!.settled!()).toBe(true);
    expect([...device.data.keys()]).toEqual([]);
  });

  it('[FILE-64] waits for an earlier database that never answered once only, and tells it once', async () => {
    const { openingReadNote } = await import('../../../io/storage/facts');
    vi.useFakeTimers();
    const device = xhsDevice();
    localStorage.setItem('petit-planet-locale', 'en');
    vi.stubGlobal('indexedDB', { open: () => ({ onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null }), deleteDatabase: database.factory.deleteDatabase });
    window.xhs = device.page({ buildVersion: NEW_CLIENT }).xhs;
    prefs.__resetHostStore();
    const first = openHostStorage!();
    await vi.advanceTimersByTimeAsync(60_000);
    prefs.keepInHostStore((await first)!);
    expect(openingReadNote()).toBe('earlier');
    expect(await prefs.hostKeyStore()!.settled!()).toBe(true);
    // The next opening goes on at once and tells nothing more.
    prefs.__resetHostStore();
    window.xhs = device.page({ buildVersion: NEW_CLIENT }).xhs;
    const second = openHostStorage!();
    await vi.advanceTimersByTimeAsync(10);
    expect(await ended(second)).toBe(true);
    prefs.keepInHostStore((await second)!);
    expect(openingReadNote()).toBeNull();
  });

  it('[FILE-66] answers the save as not stored, stores other keys meanwhile, and stores the newest save once the call answers', async () => {
    const device = xhsDevice();
    const page = device.page({ buildVersion: NEW_CLIENT });
    const sdk = page.xhs.miniTool as Sdk;
    const set = sdk.setStorage!;
    let hung = 0;
    let answer = (): void => undefined;
    const late = new Promise<void>((resolve) => { answer = resolve; });
    // The first save's call is not answered until the test lets it, and stores when it is.
    sdk.setStorage = (options) => (options.key === SAVE && hung++ === 0 ? late.then(() => set(options)) : set(options));
    const opened = await open(page);
    vi.useFakeTimers();
    const first = put(opened, 'one') as Promise<string>;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await ended(first)).toBe(true);
    expect(await first).toBe('refused');
    // Another key is stored meanwhile; the save's own key waits for the call that never answered.
    expect(opened.prefs.writePref('locale', 'en')).toBe(true);
    const settled = opened.store!.confirmed!(['petit-planet-locale']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await settled).toBe('stored');
    expect(device.data.has('petit-planet-locale')).toBe(true);
    // A newer save of the map waits for that call, since it may still land over it.
    const second = put(opened, 'two') as Promise<string>;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await second).toBe('refused');
    expect(device.data.has(SAVE)).toBe(false);
    // The call answers at last: the newest save is sent and stored.
    vi.useRealTimers();
    answer();
    await vi.waitFor(() => { expect(JSON.parse(device.data.get(SAVE) ?? 'null')).toMatchObject({ v: 'two' }); });
    expect((await open(device.page({ buildVersion: NEW_CLIENT }))).backend.readSlot()).toBe('two');
    // Erasing ends, and removes what the container holds.
    expect(await eraseOwn()).toBe(true);
    expect([...device.data.keys()]).toEqual([]);
  });

  it('[FILE-66] stores a save once its late call answers, with nothing else stored in between', async () => {
    const device = xhsDevice();
    const page = device.page({ buildVersion: NEW_CLIENT });
    const sdk = page.xhs.miniTool as Sdk;
    const set = sdk.setStorage!;
    let hung = 0;
    let answer = (): void => undefined;
    const late = new Promise<void>((resolve) => { answer = resolve; });
    sdk.setStorage = (options) => (options.key === SAVE && hung++ === 0 ? late.then(() => set(options)) : set(options));
    const opened = await open(page);
    vi.useFakeTimers();
    const first = put(opened, 'one') as Promise<string>;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await first).toBe('refused');
    vi.useRealTimers();
    answer();
    await vi.waitFor(() => { expect(JSON.parse(device.data.get(SAVE) ?? 'null')).toMatchObject({ v: 'one' }); });
    expect(await opened.store!.confirmed!([SAVE])).toBe('stored');
  });

  it('[FILE-62] hands a save over as the page hides while a setting\'s write is unanswered', async () => {
    const device = xhsDevice();
    const page = device.page({ buildVersion: NEW_CLIENT });
    const sdk = page.xhs.miniTool as Sdk;
    const set = sdk.setStorage!;
    let frozen = false;
    // A page that is hidden: what it hands the container is stored, and no answer reaches it.
    sdk.setStorage = (options) => {
      if (!frozen) return set(options);
      device.data.set(options.key, options.data);
      return new Promise(() => undefined);
    };
    const opened = await open(page);
    frozen = true;
    opened.prefs.writePref('uiZoom', 1.2);
    void put(opened, 'the map as the page hid');
    for (let i = 0; i < 200; i++) await Promise.resolve();
    expect((await open(device.page({ buildVersion: NEW_CLIENT }))).backend.readSlot()).toBe('the map as the page hid');
  });
});

describe('the client version', () => {
  it('[FILE-63] takes a build number of fewer than seven digits for no version, as the document\'s reader does', async () => {
    const device = xhsDevice();
    for (const buildVersion of [9462, 946, 1, '9462', 0, -9460000, 9460000.5]) {
      localStorage.setItem('petit-planet-locale', 'en');
      const opened = await open(device.page({ buildVersion }));
      expect(opened.store, String(buildVersion)).not.toBeNull();
      expect(opened.prefs.storePref('uiZoom', 1.2)).toBe('refused');
      expect(Object.keys(localStorage)).toEqual(['petit-planet-locale']);
    }
  });
});

describe('what is answered matches what happened', () => {
  it('[FILE-66] answers refused, not full, where the container fails a write it had room for', async () => {
    const device = xhsDevice({ totalBytes: 2_000_000 });
    const opened = await open(device.page({ buildVersion: NEW_CLIENT }));
    const big = 'a'.repeat(400_000);
    expect(await put(opened, big)).toBe('stored');
    for (const id of ['ownImageExports', 'exportOptions', 'stylize'] as const) opened.prefs.writePref(id, 'b'.repeat(400_000));
    await opened.store!.settled!();
    device.failWrites(1);
    expect(await put(opened, big.replace('a', 'z'))).toBe('refused');
  });

  it('[FILE-66] tells of a setting or a planet the container did not take', async () => {
    const device = xhsDevice();
    const opened = await open(device.page({ buildVersion: NEW_CLIENT }));
    const told: string[] = [];
    const stop = opened.prefs.onStoreRefusal((how, key) => told.push(`${how}:${key}`));
    device.failWrites(1000);
    expect(opened.prefs.storePref('customPlanets', '{"planets":[1]}')).toBe('stored');
    await opened.store!.settled!();
    // Told once for the value, however often it is sent again.
    expect(opened.prefs.writePref('locale', 'en')).toBe(true);
    await opened.store!.settled!();
    expect(told).toEqual(['refused:petit-planet-custom-planets', 'refused:petit-planet-locale']);
    expect(device.data.has('petit-planet-custom-planets')).toBe(false);
    stop();
  });
});

/** What the platform's document leaves unsaid, each read the way that is harder on the app. */
const OTHER_READINGS = {
  'a key holds only letters, digits and hyphens': { plainKeys: true },
  'data must be an object or an array': { objectsOnly: true },
  'an empty store names no keys': { noKeysWhenEmpty: true },
  'removing a key that holds nothing fails': { missingRemoveFails: true },
  'two calls are served at once': { atOnce: 2 },
} as const;
/** Saves just past what one key takes, so each stands in two parts. */
const LONG_ONE = longText(460_000, 'b');
const LONG_TWO = longText(470_000, 'c');

describe.each(Object.entries(OTHER_READINGS))('where %s', (_name, options) => {
  it('[FILE-62] keeps a long save, a setting with a dot in its key and a blueprint, and erases them', async () => {
    const device = xhsDevice(options);
    localStorage.setItem('petit.navGestureHintSeen', '1');
    records.set('b0', { id: 'b0', name: 'Earlier' });
    const first = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(await put(first, LONG_ONE)).toBe('stored');
    expect(await put(first, LONG_TWO)).toBe('stored');
    await first.blueprints.writeBlueprintDb('b:1', { id: 'b:1', name: 'Bridge' });
    await first.blueprints.removeBlueprintDb(['never-stored']);
    expect(await first.store!.settled!()).toBe(true);
    const second = await open(device.page({ buildVersion: NEW_CLIENT, system: 'android' }));
    expect(second.backend.readSlot()).toBe(LONG_TWO);
    expect(second.prefs.readPref('navGestureHint')).toBe(true);
    expect((await second.blueprints.readBlueprintDb()).map(([id]) => id).sort()).toEqual(['b0', 'b:1']);
    expect(Object.keys(localStorage)).toEqual([]);
    expect(await eraseOwn()).toBe(true);
    expect([...device.data.keys()]).toEqual([]);
  });
});

describe.each([
  ['the container is as the double first took it to be', {}],
  ['every other reading holds at once', Object.assign({}, ...Object.values(OTHER_READINGS)) as Parameters<typeof xhsDevice>[0]],
] as const)('where %s', (_name, options) => {
  it('[FILE-65] loses no save to a write the container stored and answered as failed, or stored and never answered', async () => {
    const device = xhsDevice(options);
    const first = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(await put(first, LONG_ONE)).toBe('stored');
    await first.store!.settled!();
    const saved = async (): Promise<string | null> => (await open(device.page({ buildVersion: NEW_CLIENT }))).backend.readSlot();
    // Each of the write's calls in turn answers that it failed, having stored.
    for (let fails = 1; fails <= 5; fails++) {
      const opened = await open(device.page({ buildVersion: NEW_CLIENT }));
      device.failWrites(fails, true);
      await put(opened, LONG_TWO);
      device.failWrites(0);
      expect([LONG_ONE, LONG_TWO]).toContain(await saved());
    }
    // The tool is closed after each of the write's calls in turn, and what it had handed over is stored.
    let last = await saved();
    // The write is cut off after `closesAfter` of its calls, counted once the opening is done, until it ends by itself.
    for (let closesAfter = 0; ; closesAfter++) {
      const next = longText(455_000, `d${closesAfter}`);
      const closing = device.page({ buildVersion: NEW_CLIENT, storesUnanswered: true });
      const opened = await open(closing);
      await opened.store!.settled!();
      closing.closeAfter(closesAfter);
      const ended = await Promise.race([closing.closed.then(() => 'closed'), Promise.resolve(put(opened, next))]);
      const read = await saved();
      expect([last, next]).toContain(read);
      last = read;
      if (ended !== 'closed') { expect(read).toBe(next); break; }
    }
  });
});
