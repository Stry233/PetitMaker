// @vitest-environment jsdom
/** The Xiaohongshu small tool keeps the map, the settings and the blueprints in the container's own
 *  storage on a client that has it, reads them back at the next opening, carries over once what an
 *  earlier package kept in the browser's storage, and never falls back to the browser's storage where
 *  the container's cannot be used. Every claim here is proven against a double written from the
 *  platform's document (`_support/xhs-container.ts`), never in the app itself. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserDatabase, xhsDevice } from '../../_support/xhs-container';
import { encodeRecord } from '../../../io/storage/record-codec';
import * as backend from '../../../io/storage/maps/map-backend';
import { openHostStorage } from '../../../platform/host/host-bridge-xhs';
import * as blueprints from '../../../platform/storage/blueprint-db';
import { blueprintsNotCarried } from '../../../platform/storage/carry-over';
import * as prefs from '../../../platform/storage/prefs';
import { __resetStorageGate } from '../../../platform/storage/storage-gate';
import type { Autosave } from '../../../io/storage/autosave';
import { wipeLocalData } from '../../../io/storage/local-reset';

type Device = ReturnType<typeof xhsDevice>;
type Page = ReturnType<Device['page']>;

const FIXTURES = join(__dirname, '..', '..', 'fixtures');
/** A client with the container's storage (9.46.0), and the last one without. */
const NEW_CLIENT = 9460000;
const OLD_CLIENT = 9459999;

/** One opening of the tool: the container's SDK on the window and the storage opened as the entry
 *  opens it, with no store of an opening before. `store` is null where the browser's storage keeps the data. */
async function open(page: Page) {
  prefs.__resetHostStore();
  window.xhs = page.xhs;
  const store = await openHostStorage!();
  if (store) prefs.keepInHostStore(store);
  return { store, prefs, backend, blueprints };
}

/** A save as the autosave stores it, of a released map. */
const storedSave = (name = 'release-1.6.1797-custom-complex.json.gz'): string =>
  encodeRecord(gunzipSync(readFileSync(join(FIXTURES, 'saves', name))).toString('utf8'));

/** Text of `chars` characters that no two places share, with characters of one, two, three and four UTF-8 bytes. */
const longText = (chars: number, seed: string): string => {
  let text = '';
  for (let i = 0; text.length < chars; i++) text += `${seed}${i}"\\é地图😀`;
  return text.slice(0, chars);
};

const ownBrowserKeys = (): string[] => Object.keys(localStorage).filter((key) => /^petit[-.]/.test(key));

/** The browser's blueprint database, one for the file: a connection the page keeps reads the same records. */
const records = new Map<string, unknown>();
const database = browserDatabase(records);
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  records.clear();
  Object.assign(database.state, { deleted: false, exists: true, opened: 0, created: 0 });
  vi.stubGlobal('indexedDB', database.factory);
});
afterEach(() => { delete window.xhs; prefs.__resetHostStore(); __resetStorageGate(); vi.unstubAllGlobals(); vi.useRealTimers(); });

/** The parts the container holds, and how many the value under `key` names. */
const partKeys = (device: Device): string[] => [...device.data.keys()].filter((key) => key.startsWith('petit-planet-part-'));
const partsNamed = (device: Device, key: string): number => (JSON.parse(device.data.get(key)!) as { parts?: number }).parts ?? 0;

describe('the container storage of the Xiaohongshu small tool', () => {
  it('[FILE-62] keeps the map, a setting and a blueprint in the container and reads them at the next opening', async () => {
    const device = xhsDevice();
    const save = storedSave();
    const first = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(await first.backend.oneMapBackend.put(first.backend.ONE_MAP_ID, null, save)).toBe('stored');
    expect(first.prefs.writePref('locale', 'en')).toBe(true);
    await first.blueprints.writeBlueprintDb('b1', { id: 'b1', name: 'Bridge' });
    // What a tab remembers for itself is the page's memory there.
    first.prefs.writeTabMapId('m1');
    expect(first.prefs.readTabMapId()).toBe('m1');
    first.prefs.writeTabVisit(1, 'lock');
    expect(first.prefs.readTabVisit()).toEqual({ ends: 1, lock: 'lock' });
    expect(sessionStorage.length).toBe(0);
    expect(ownBrowserKeys()).toEqual([]);
    expect(records.size).toBe(0);

    const second = await open(device.page({ buildVersion: NEW_CLIENT, system: 'android' }));
    expect(second.backend.readSlot()).toBe(save);
    expect(second.prefs.readPref('locale')).toBe('en');
    expect(await second.blueprints.readBlueprintDb()).toEqual([['b1', { id: 'b1', name: 'Bridge' }]]);
  });

  it('[FILE-33] erasing local data removes what the container holds for the tool, and is done once the container answered', async () => {
    const device = xhsDevice();
    const first = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(await first.backend.oneMapBackend.put(first.backend.ONE_MAP_ID, null, longText(600_000, 'f'))).toBe('stored');
    expect(first.prefs.writePref('locale', 'en')).toBe(true);
    await first.blueprints.writeBlueprintDb('b1', { id: 'b1', name: 'Bridge' });
    expect(device.data.size).toBeGreaterThan(3);
    expect(await wipeLocalData({ clear: () => undefined, setSuspended: () => undefined } as unknown as Autosave)).toBe(true);
    expect([...device.data.keys()]).toEqual([]);
    // Nothing is stored again before the reload.
    expect(first.prefs.storePref('locale', 'zh')).toBe('refused');
  });

  it('[FILE-62] reads the client version from the container where the page carries none', async () => {
    const device = xhsDevice();
    const first = await open(device.page({ asked: NEW_CLIENT }));
    expect(first.prefs.writePref('locale', 'en')).toBe(true);
    expect(await first.store!.settled!()).toBe(true);
    expect(device.data.has('petit-planet-locale')).toBe(true);
  });

  it('[FILE-65] cuts a save too long for one key into parts and reads it back whole', async () => {
    const device = xhsDevice();
    const save = longText(1_300_000, 'a');
    const first = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(await first.backend.oneMapBackend.put(first.backend.ONE_MAP_ID, null, save)).toBe('stored');
    expect(device.data.size).toBeGreaterThan(2);
    const second = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(second.backend.readSlot()).toBe(save);
    // A shorter save after it leaves no part of the longer one behind.
    expect(await second.backend.oneMapBackend.put(second.backend.ONE_MAP_ID, null, 'short')).toBe('stored');
    expect(await second.store!.settled!()).toBe(true);
    expect(partKeys(device)).toEqual([]);
  });

  it('[FILE-65] leaves the save before whole, or the new one, wherever the tool is closed in the middle of a write', async () => {
    const before = longText(1_000_000, 'b');
    const after = longText(1_400_000, 'c');
    for (let closesAfter = 0; ; closesAfter++) {
      const device = xhsDevice();
      const first = await open(device.page({ buildVersion: NEW_CLIENT }));
      expect(await first.backend.oneMapBackend.put(first.backend.ONE_MAP_ID, null, before)).toBe('stored');
      expect(await first.store!.settled!()).toBe(true);
      // The write is cut off after `closesAfter` of its calls, counted once the opening is done.
      const closing = device.page({ buildVersion: NEW_CLIENT });
      const second = await open(closing);
      await second.store!.settled!();
      closing.closeAfter(closesAfter);
      const written = second.backend.oneMapBackend.put(second.backend.ONE_MAP_ID, null, after) as Promise<string>;
      const ended = await Promise.race([written, closing.closed.then(() => 'closed')]);
      const third = await open(device.page({ buildVersion: NEW_CLIENT }));
      expect([before, after]).toContain(third.backend.readSlot());
      // Parts no value names stay while a page could still be about to name them, and go a day later.
      expect(await third.store!.settled!()).toBe(true);
      expect(partKeys(device).length).toBeGreaterThanOrEqual(partsNamed(device, 'petit-planet-autosave'));
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 25 * 3600_000 });
      const later = await open(device.page({ buildVersion: NEW_CLIENT }));
      expect(await later.store!.settled!()).toBe(true);
      vi.useRealTimers();
      expect(later.backend.readSlot()).toBe(third.backend.readSlot());
      expect(partKeys(device).length).toBe(partsNamed(device, 'petit-planet-autosave'));
      if (ended === 'stored') { expect(third.backend.readSlot()).toBe(after); break; }
    }
  });

  it('[FILE-66] answers full where the tool\'s storage has no room, and keeps the save before', async () => {
    const device = xhsDevice({ totalBytes: 2_000_000 });
    const first = await open(device.page({ buildVersion: NEW_CLIENT }));
    const before = longText(600_000, 'd');
    expect(await first.backend.oneMapBackend.put(first.backend.ONE_MAP_ID, null, before)).toBe('stored');
    expect(await first.backend.oneMapBackend.put(first.backend.ONE_MAP_ID, null, longText(900_000, 'e'))).toBe('full');
    const second = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(second.backend.readSlot()).toBe(before);
    expect(ownBrowserKeys()).toEqual([]);
  });

  it('[FILE-66] answers refused where the container fails a write, and stores the next one', async () => {
    const device = xhsDevice();
    const first = await open(device.page({ buildVersion: NEW_CLIENT }));
    device.failWrites(1);
    expect(await first.backend.oneMapBackend.put(first.backend.ONE_MAP_ID, null, 'one')).toBe('refused');
    expect(await first.backend.oneMapBackend.put(first.backend.ONE_MAP_ID, null, 'two')).toBe('stored');
    expect(ownBrowserKeys()).toEqual([]);
    const second = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(second.backend.readSlot()).toBe('two');
  });

  it.each([
    ['a client that reports no version', (device: Device) => device.page()],
    ['a newer client without a storage call', (device: Device) => device.page({ buildVersion: NEW_CLIENT, without: ['removeStorage'] })],
    ['a container whose storage cannot be read', (device: Device) => device.page({ buildVersion: NEW_CLIENT, without: [] , closesAfter: Infinity })],
  ])('[FILE-63] keeps nothing, and nothing in the browser, on %s', async (name, pageOf) => {
    const device = xhsDevice();
    const page = pageOf(device);
    if (name.includes('cannot be read')) (page.xhs.miniTool as Record<string, unknown>).getStorageInfo = () => Promise.reject({ errMsg: 'getStorageInfo:fail' });
    localStorage.setItem('petit-planet-locale', 'en');
    const opened = await open(page);
    expect(opened.store).not.toBeNull();
    expect(opened.prefs.prefStorageAvailable()).toBe(false);
    expect(opened.prefs.readStoredPref('locale')).toEqual({ available: false });
    expect(opened.prefs.storePref('uiZoom', 1.2)).toBe('refused');
    expect(opened.backend.oneMapBackend.put(opened.backend.ONE_MAP_ID, null, 'save')).toBe('unavailable');
    await expect(opened.blueprints.readBlueprintDb()).rejects.toThrow();
    await expect(opened.blueprints.writeBlueprintDb('b1', {})).rejects.toThrow();
    expect(Object.keys(localStorage)).toEqual(['petit-planet-locale']);
    expect(device.data.size).toBe(0);
    expect(records.size).toBe(0);
  });

  it('[FILE-63] keeps nothing where the container\'s SDK never arrives', async () => {
    vi.useFakeTimers();
    delete window.xhs;
    const opening = openHostStorage!();
    await vi.advanceTimersByTimeAsync(5000);
    prefs.keepInHostStore((await opening)!);
    expect(prefs.storePref('locale', 'en')).toBe('refused');
    expect(ownBrowserKeys()).toEqual([]);
  });

  it('[FILE-62] keeps the data in the browser on a client known to be older than the container\'s storage', async () => {
    const device = xhsDevice();
    const opened = await open(device.page({ buildVersion: OLD_CLIENT }));
    expect(opened.store).toBeNull();
    expect(opened.backend.oneMapBackend.put(opened.backend.ONE_MAP_ID, null, 'save')).toBe('stored');
    expect(localStorage.getItem('petit-planet-autosave')).toBe('save');
    expect(device.calls).toEqual([]);
  });
});

describe('the lines that say where the data is kept', () => {
  it('[FILE-66] name no browser where the container keeps the data, and the browser on an older client', async () => {
    const { keptCopy } = await import('../../../i18n/terms/host-copy');
    const device = xhsDevice();
    await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(keptCopy('autosave.fault_full')).toBe('autosave.fault_host_full');
    expect(keptCopy('modal.settings_reset_unfinished')).toBe('modal.settings_reset_unfinished_host');
    await open(device.page());
    expect(keptCopy('autosave.fault_unavailable')).toBe('autosave.fault_host_unavailable');
    await open(device.page({ buildVersion: OLD_CLIENT }));
    expect(keptCopy('autosave.fault_full')).toBe('autosave.fault_full');
  });
});

describe('what the opening could not read, which Welcome back tells', () => {
  const gen = (n: number): string => Date.now().toString(36).padStart(8, '0') + `aaaa${n}a`;

  it('[FILE-62] tells that the newest saved map could not be read where the one before is read in its place', async () => {
    const { openingReadNote } = await import('../../../io/storage/facts');
    const device = xhsDevice();
    const earlier = longText(2000, 'e');
    device.data.set('petit-planet-autosave', JSON.stringify({ parts: 1, gen: gen(1), chars: 3000, was: { parts: 1, gen: gen(0), chars: earlier.length } }));
    device.data.set(`petit-planet-part-${gen(0)}-0-petit-planet-autosave`, JSON.stringify({ p: earlier }));
    const opened = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(opened.backend.readSlot()).toBe(earlier);
    expect(openingReadNote()).toBe('newest');
  });

  it('[FILE-62] tells that the saved map could not be read where nothing can be continued', async () => {
    const { openingReadNote } = await import('../../../io/storage/facts');
    const device = xhsDevice();
    device.data.set('petit-planet-autosave', JSON.stringify({ parts: 2, gen: gen(2), chars: 3000 }));
    const opened = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(opened.backend.readSlot()).toBeNull();
    expect(openingReadNote()).toBe('saved');
  });

  it('[FILE-64] tells that part of the earlier version\'s data could not be read this time', async () => {
    const { openingReadNote } = await import('../../../io/storage/facts');
    localStorage.setItem('petit-planet-autosave', 'earlier map');
    records.set('b1', { id: 'b1' });
    vi.stubGlobal('indexedDB', { open: () => { throw new DOMException('The operation is insecure.', 'SecurityError'); }, deleteDatabase: database.factory.deleteDatabase });
    const device = xhsDevice();
    await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(openingReadNote()).toBe('earlier');
    vi.stubGlobal('indexedDB', database.factory);
    await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(openingReadNote()).toBeNull();
  });

  it('[FILE-62] reads a listed key again where its first read fails', async () => {
    const device = xhsDevice();
    device.data.set('petit-planet-autosave', JSON.stringify({ v: 'the saved map' }));
    const page = device.page({ buildVersion: NEW_CLIENT });
    const get = page.xhs.miniTool!.getStorage as (options: { key: string }) => Promise<unknown>;
    let failing = 1;
    (page.xhs.miniTool as Record<string, unknown>).getStorage = (options: { key: string }) =>
      (options.key === 'petit-planet-autosave' && failing-- > 0 ? Promise.resolve({ data: '', errMsg: 'getStorage:fail busy' }) : get(options));
    expect((await open(page)).backend.readSlot()).toBe('the saved map');
  });

  it('[FILE-62] tells a listed key that reads back empty as not read, and keeps its text aside before the next save', async () => {
    const { openingReadNote } = await import('../../../io/storage/facts');
    const device = xhsDevice();
    const kept = JSON.stringify({ v: 'the saved map' });
    device.data.set('petit-planet-autosave', kept);
    const page = device.page({ buildVersion: NEW_CLIENT });
    const get = page.xhs.miniTool!.getStorage as (options: { key: string }) => Promise<unknown>;
    let opening = true;
    (page.xhs.miniTool as Record<string, unknown>).getStorage = (options: { key: string }) =>
      (opening && options.key === 'petit-planet-autosave' ? Promise.resolve({ data: '', errMsg: 'getStorage:ok' }) : get(options));
    const opened = await open(page);
    opening = false;
    expect(opened.backend.readSlot()).toBeNull();
    expect(openingReadNote()).toBe('saved');
    expect(await opened.backend.oneMapBackend.put(opened.backend.ONE_MAP_ID, null, 'a new map')).toBe('stored');
    expect([...device.data].filter(([key]) => key.startsWith('petit-planet-aside-')).map(([, text]) => text)).toEqual([kept]);
  });

  it('[FILE-62] keeps the visit\'s saves beside a saved map the container does not give back, which stays as it is', async () => {
    const { openingReadNote } = await import('../../../io/storage/facts');
    const device = xhsDevice();
    const kept = JSON.stringify({ v: 'the saved map' });
    device.data.set('petit-planet-autosave', kept);
    const page = (answer: unknown) => {
      const opening = device.page({ buildVersion: NEW_CLIENT });
      const get = opening.xhs.miniTool!.getStorage as (options: { key: string }) => Promise<unknown>;
      (opening.xhs.miniTool as Record<string, unknown>).getStorage = (options: { key: string }) =>
        (options.key === 'petit-planet-autosave' ? Promise.resolve(answer) : get(options));
      return opening;
    };
    for (const answer of [{ data: '', errMsg: 'getStorage:ok' }, { data: '', errMsg: 'getStorage:fail busy' }]) {
      device.data.clear();
      device.data.set('petit-planet-autosave', kept);
      const first = await open(page(answer));
      expect(openingReadNote()).toBe('saved');
      expect(await first.backend.oneMapBackend.put(first.backend.ONE_MAP_ID, null, 'the map of this visit')).toBe('stored');
      expect(device.data.get('petit-planet-autosave')).toBe(kept);
      const second = await open(page(answer));
      expect(second.backend.readSlot()).toBe('the map of this visit');
      expect(openingReadNote()).toBeNull();
      expect(await second.backend.oneMapBackend.put(second.backend.ONE_MAP_ID, null, 'the map edited again')).toBe('stored');
      expect((await open(page(answer))).backend.readSlot()).toBe('the map edited again');
      expect(device.data.get('petit-planet-autosave')).toBe(kept);
    }
  });

  it('[FILE-62] tells a blueprint the opening could not read', async () => {
    const { openingReadNote } = await import('../../../io/storage/facts');
    const device = xhsDevice();
    device.data.set('petit-planet-blueprintZ3aZb7', JSON.stringify({ v: JSON.stringify({ id: 'b7' }) }));
    const page = device.page({ buildVersion: NEW_CLIENT });
    const get = page.xhs.miniTool!.getStorage as (options: { key: string }) => Promise<unknown>;
    (page.xhs.miniTool as Record<string, unknown>).getStorage = (options: { key: string }) =>
      (options.key.includes('blueprint') ? Promise.resolve({ errMsg: 'getStorage:fail' }) : get(options));
    await open(page);
    expect(openingReadNote()).toBe('earlier');
  });

  it('[FILE-62] stands Welcome back with the note alone where the saved map cannot be read, until Start fresh dismisses it', async () => {
    const restore = await import('../../../editor/opening/restore');
    const { openTabMap } = await import('../../../editor/opening/tab-start');
    const { __setLiveMaps } = await import('../../../editor/live/tab-map');
    const device = xhsDevice();
    device.data.set('petit-planet-autosave', JSON.stringify({ parts: 2, gen: gen(3), chars: 3000 }));
    await open(device.page({ buildVersion: NEW_CLIENT }));
    __setLiveMaps();
    await openTabMap();
    expect(restore.restoreOffer()).toBeNull();
    expect(restore.restoreNoteAlone()).toBe(true);
    expect(restore.restoreReadNote()).toBe('saved');
    const { runCommand } = await import('../../../editor/commands/run');
    expect(await runCommand('session.decline_restore')).toMatchObject({ ok: true });
    expect(restore.restoreNoteAlone()).toBe(false);
    expect(restore.restoreReadNote()).toBeNull();
  });

  it('[FILE-63] tells nothing at opening where the storage cannot be used, which the autosave notice tells', async () => {
    const { openingReadNote } = await import('../../../io/storage/facts');
    await open(xhsDevice().page());
    expect(openingReadNote()).toBeNull();
  });
});

describe('erasing local data where the container\'s storage cannot be used', () => {
  const autosave = { clear: () => undefined, setSuspended: () => undefined } as unknown as Autosave;

  it('[FILE-33] erases what the browser holds and says the container\'s storage was out of reach, never to erase again', async () => {
    const { resetUnfinishedCopy } = await import('../../../i18n/terms/host-copy');
    const device = xhsDevice();
    device.data.set('petit-planet-locale', JSON.stringify({ v: 'en' }));
    localStorage.setItem('petit-planet-view-mode', '3d');
    // The page carries no client version and the container reports none: its storage cannot be used.
    await open(device.page());
    expect(await wipeLocalData(autosave)).toBe(false);
    expect(ownBrowserKeys()).toEqual([]);
    expect(resetUnfinishedCopy()).toBe('modal.settings_reset_unreachable_host');
    // What the container holds was out of reach, and stays.
    expect([...device.data.keys()]).toEqual(['petit-planet-locale']);
  });

  it('[FILE-33] asks to erase again where the container\'s storage is used and did not finish', async () => {
    const { resetUnfinishedCopy } = await import('../../../i18n/terms/host-copy');
    const device = xhsDevice();
    await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(resetUnfinishedCopy()).toBe('modal.settings_reset_unfinished_host');
  });
});

describe('what an earlier package kept in the browser', () => {
  /** The stores as the package of release 2.5.860 left them: its settings and library lists in local
   *  storage, the autosave slot with a released map, and the library's records in its database. */
  function earlierPackage(): { prefs: Record<string, string>; save: string; stored: [string, unknown][] } {
    const { values, libraries } = JSON.parse(gunzipSync(readFileSync(join(FIXTURES, 'blueprint-library', '2.5.860.json.gz'))).toString('utf8')) as
      { values: unknown[]; libraries: { records: [string, number][]; prefs: Record<string, string> }[] };
    const library = libraries[0]!;
    const save = storedSave();
    for (const [key, text] of Object.entries(library.prefs)) localStorage.setItem(key, text);
    localStorage.setItem('petit-planet-locale', 'en');
    localStorage.setItem('petit-planet-autosave', save);
    localStorage.setItem('other-tool-key', 'theirs');
    const stored = library.records.map(([id, at]): [string, unknown] => [id, values[at]]);
    for (const [id, value] of stored) records.set(id, structuredClone(value));
    database.state.exists = true;
    return { prefs: { ...library.prefs, 'petit-planet-locale': 'en' }, save, stored };
  }
  const byId = (list: readonly (readonly [string, unknown])[]): (readonly [string, unknown])[] => [...list].sort(([a], [b]) => a.localeCompare(b));

  it('[FILE-64] is carried into the container once, then removed from the browser and never read again', async () => {
    const device = xhsDevice();
    const earlier = earlierPackage();
    expect(earlier.stored.length).toBeGreaterThan(0);
    const first = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(first.backend.readSlot()).toBe(earlier.save);
    for (const [key, text] of Object.entries(earlier.prefs)) expect(first.store!.getItem(key)).toBe(text);
    expect(byId(await first.blueprints.readBlueprintDb())).toEqual(byId(earlier.stored));
    expect(await first.store!.settled!()).toBe(true);
    // The browser's copy of the app's keys is gone, and another tool's key of the origin stays.
    expect(Object.keys(localStorage)).toEqual(['other-tool-key']);
    expect(database.state.deleted).toBe(true);

    // A key that turns up in the browser's storage later is not the tool's data any more.
    localStorage.setItem('petit-planet-view-mode', '3d');
    const second = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(second.store!.getItem('petit-planet-view-mode')).toBeNull();
    expect(second.backend.readSlot()).toBe(earlier.save);
    expect(byId(await second.blueprints.readBlueprintDb())).toEqual(byId(earlier.stored));
  });

  it('[FILE-64] loses nothing where the tool is closed in the middle of the carry-over', async () => {
    // How many calls a whole carry-over makes, counted on a phone of its own.
    earlierPackage();
    const counted = xhsDevice();
    await (await open(counted.page({ buildVersion: NEW_CLIENT }))).store!.settled!();
    const whole = counted.calls.length;
    expect(whole).toBeGreaterThan(100);
    const cuts = [...new Set([0, 1, 2, ...Array.from({ length: 8 }, (_, i) => Math.round((whole * (i + 1)) / 9)), whole - 4, whole - 3, whole - 2, whole - 1])];
    for (const closesAfter of cuts) {
      localStorage.clear();
      records.clear();
      database.state.deleted = false;
      const device = xhsDevice();
      const earlier = earlierPackage();
      const closing = device.page({ buildVersion: NEW_CLIENT, closesAfter });
      prefs.__resetHostStore();
      window.xhs = closing.xhs;
      void openHostStorage!();
      await closing.closed;
      // Each key stands in the browser or in the container: the next opening shows all of it.
      const next = await open(device.page({ buildVersion: NEW_CLIENT }));
      expect(next.backend.readSlot()).toBe(earlier.save);
      for (const [key, text] of Object.entries(earlier.prefs)) expect(next.store!.getItem(key)).toBe(text);
      expect(byId(await next.blueprints.readBlueprintDb())).toEqual(byId(earlier.stored));
      expect(Object.keys(localStorage)).toEqual(['other-tool-key']);
    }
  });

  it('[FILE-64] never writes the browser\'s copy over what the container holds', async () => {
    const device = xhsDevice();
    const earlier = earlierPackage();
    device.data.set('petit-planet-locale', JSON.stringify({ v: 'zh' }));
    const opened = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(opened.prefs.readPref('locale')).toBe('zh');
    expect(opened.backend.readSlot()).toBe(earlier.save);
  });

  it('[FILE-64] carries what can be read, and keeps the browser\'s copy, while the blueprints cannot be read', async () => {
    const device = xhsDevice();
    const earlier = earlierPackage();
    vi.stubGlobal('indexedDB', { open: () => { throw new DOMException('The operation is insecure.', 'SecurityError'); }, deleteDatabase: database.factory.deleteDatabase });
    const first = await open(device.page({ buildVersion: NEW_CLIENT }));
    // The visit shows the earlier map, and a save of it goes to the container.
    expect(first.backend.readSlot()).toBe(earlier.save);
    expect(await first.backend.oneMapBackend.put(first.backend.ONE_MAP_ID, null, 'the map edited since')).toBe('stored');
    // What was carried leaves the browser; the records that could not be read stay there.
    expect(localStorage.getItem('petit-planet-autosave')).toBeNull();
    expect(records.size).toBe(earlier.stored.length);

    vi.stubGlobal('indexedDB', database.factory);
    const second = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(second.backend.readSlot()).toBe('the map edited since');
    expect(byId(await second.blueprints.readBlueprintDb())).toEqual(byId(earlier.stored));
    expect(await second.store!.settled!()).toBe(true);
    expect(Object.keys(localStorage)).toEqual(['other-tool-key']);
    expect(database.state.deleted).toBe(true);
    const third = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(third.backend.readSlot()).toBe('the map edited since');
  });

  it('[FILE-66] deletes a blueprint while a save stands refused, and stores the next save', async () => {
    const device = xhsDevice();
    const opened = await open(device.page({ buildVersion: NEW_CLIENT }));
    await opened.blueprints.writeBlueprintDb('b1', { id: 'b1', name: 'Bridge' });
    device.failWrites(1);
    expect(await opened.backend.oneMapBackend.put(opened.backend.ONE_MAP_ID, null, 'one')).toBe('refused');
    await opened.blueprints.removeBlueprintDb(['b1']);
    expect([...device.data.keys()].some((key) => key.includes('b1'))).toBe(false);
    expect(await opened.backend.oneMapBackend.put(opened.backend.ONE_MAP_ID, null, 'two')).toBe('stored');
    expect((await open(device.page({ buildVersion: NEW_CLIENT }))).backend.readSlot()).toBe('two');
  });

  it('[FILE-64] keeps the browser\'s copy of what the container has no room for', async () => {
    const device = xhsDevice({ totalBytes: 100_000 });
    const earlier = earlierPackage();
    const opened = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(opened.store!.getItem('petit-planet-carried')).toBe('started');
    const carried = [...device.data.keys()].filter((key) => key.startsWith('petit-planet-blueprintZ3aZ')).length;
    expect(records.size).toBe(earlier.stored.length - carried);
    expect(localStorage.getItem('petit-planet-autosave') === earlier.save || opened.backend.readSlot() === earlier.save).toBe(true);
    // The blueprints that found no room are counted, for whoever tells the player.
    expect(blueprintsNotCarried()).toBe(earlier.stored.length - carried);
    expect(blueprintsNotCarried()).toBeGreaterThan(0);
  });

  it('[FILE-64] never brings back a blueprint or a setting the player removed while the carry-over is unfinished', async () => {
    // Thirty blueprints of the earlier package, of which the container has room for about half.
    localStorage.setItem('petit-planet-locale', 'en');
    for (let i = 0; i < 30; i++) records.set(`b${String(i).padStart(2, '0')}`, { id: `b${i}`, name: `Blueprint ${i}`, body: longText(5000, `b${i}`) });
    const device = xhsDevice({ totalBytes: 80_000 });
    const first = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(first.store!.getItem('petit-planet-carried')).toBe('started');
    expect(first.prefs.readPref('locale')).toBe('en');
    const shown = (await first.blueprints.readBlueprintDb()).map(([id]) => id).sort();
    expect(shown).toHaveLength(30);
    // The player removes three of them to make room, and the setting.
    const removed = shown.slice(0, 3);
    await first.blueprints.removeBlueprintDb(removed);
    expect(first.prefs.removePref('locale')).toBe(true);
    expect(await first.store!.settled!()).toBe(true);

    for (let opening = 0; opening < 2; opening++) {
      const next = await open(device.page({ buildVersion: NEW_CLIENT }));
      const ids = (await next.blueprints.readBlueprintDb()).map(([id]) => id);
      expect(removed.filter((id) => ids.includes(id))).toEqual([]);
      expect(next.prefs.readStoredPref('locale')).toEqual({ available: true, raw: null });
      expect(ids).toHaveLength(shown.length - removed.length);
      await next.store!.settled!();
    }
  });

  it('[FILE-64] tells nothing of earlier data, and asks no database, where the browser holds none of the app\'s keys', async () => {
    const { openingReadNote } = await import('../../../io/storage/facts');
    await blueprints.deleteBlueprintDb();
    let opens = 0;
    vi.stubGlobal('indexedDB', { open: () => { opens++; throw new DOMException('The operation is insecure.', 'SecurityError'); }, deleteDatabase: database.factory.deleteDatabase });
    const device = xhsDevice();
    for (let opening = 0; opening < 3; opening++) {
      await open(device.page({ buildVersion: NEW_CLIENT }));
      expect(openingReadNote()).toBeNull();
    }
    expect(opens).toBe(0);
  });

  it('[FILE-64] makes no browser database where the earlier package left none', async () => {
    // No connection of an earlier test stands, and the browser holds no database.
    await blueprints.deleteBlueprintDb();
    Object.assign(database.state, { deleted: false, exists: false, opened: 0, created: 0 });
    await open(xhsDevice().page({ buildVersion: NEW_CLIENT }));
    expect(database.state).toMatchObject({ opened: 0, deleted: false });
    localStorage.setItem('petit-planet-locale', 'en');
    const carried = await open(xhsDevice().page({ buildVersion: NEW_CLIENT }));
    expect(carried.prefs.readPref('locale')).toBe('en');
    expect(await carried.store!.settled!()).toBe(true);
    expect(database.state).toMatchObject({ created: 0, exists: false });
  });

  it('[FILE-64] shows every earlier blueprint while the container has room for part of them', async () => {
    localStorage.setItem('petit-planet-locale', 'en');
    for (let i = 0; i < 30; i++) records.set(`b${String(i).padStart(2, '0')}`, { id: `b${i}`, name: `Blueprint ${i}`, body: longText(5000, `b${i}`) });
    const all = [...records.keys()].sort();
    const device = xhsDevice({ totalBytes: 80_000 });
    for (let opening = 0; opening < 2; opening++) {
      const opened = await open(device.page({ buildVersion: NEW_CLIENT }));
      expect((await opened.blueprints.readBlueprintDb()).map(([id]) => id).sort()).toEqual(all);
    }
  });

  it('[FILE-64] never brings back a blueprint the player deleted after the container refused it', async () => {
    localStorage.setItem('petit-planet-locale', 'en');
    records.set('b1', { id: 'b1', name: 'Bridge' });
    const device = xhsDevice();
    const page = device.page({ buildVersion: NEW_CLIENT });
    const set = page.xhs.miniTool!.setStorage as (options: { key: string; data: string }) => Promise<unknown>;
    (page.xhs.miniTool as Record<string, unknown>).setStorage = (options: { key: string; data: string }) =>
      (options.key === 'petit-planet-blueprintZ3aZb1' ? Promise.reject({ errMsg: 'setStorage:fail internal error' }) : set(options));
    const first = await open(page);
    expect((await first.blueprints.readBlueprintDb()).map(([id]) => id)).toEqual(['b1']);
    await first.blueprints.removeBlueprintDb(['b1']);
    for (let opening = 0; opening < 2; opening++) {
      const next = await open(device.page({ buildVersion: NEW_CLIENT }));
      expect(await next.blueprints.readBlueprintDb()).toEqual([]);
    }
  });

  it('[FILE-64] carries the earlier blueprints where the browser\'s other storage cannot be read', async () => {
    records.set('b0', { id: 'b0' });
    const real = window.localStorage;
    vi.stubGlobal('localStorage', new Proxy(real, {
      get(target, name) {
        if (name === 'length' || name === 'key' || name === 'getItem') throw new DOMException('denied', 'SecurityError');
        return Reflect.get(target, name);
      },
    }));
    const opened = await open(xhsDevice().page({ buildVersion: NEW_CLIENT }));
    expect((await opened.blueprints.readBlueprintDb()).map(([id]) => id)).toEqual(['b0']);
  });

  it('[FILE-64] opens the earlier map in the visit where the container refused its mark, and tells no read failure', async () => {
    const { openingReadNote } = await import('../../../io/storage/facts');
    localStorage.setItem('petit-planet-autosave', 'the earlier map');
    localStorage.setItem('petit-planet-locale', 'en');
    const device = xhsDevice();
    device.failWrites(1);
    const first = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(first.backend.readSlot()).toBe('the earlier map');
    expect(first.prefs.readPref('locale')).toBe('en');
    expect(openingReadNote()).toBeNull();
  });

  it('[FILE-64] keeps an earlier map the container never took beside the map it holds, before the browser\'s copy goes', async () => {
    localStorage.setItem('petit-planet-autosave', 'the earlier map');
    const device = xhsDevice();
    device.data.set('petit-planet-autosave', JSON.stringify({ v: 'the map of a later visit' }));
    device.data.set('petit-planet-carried', JSON.stringify({ v: 'started' }));
    const opened = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(opened.backend.readSlot()).toBe('the map of a later visit');
    expect(await opened.store!.settled!()).toBe(true);
    const keptAside = [...device.data].filter(([key, text]) => key.startsWith('petit-planet-aside-') && text.includes('the earlier map'));
    expect(keptAside).toHaveLength(1);
    // Only once the container keeps it does the browser's copy go, and the carry-over end.
    expect(localStorage.getItem('petit-planet-autosave')).toBeNull();
    expect(device.data.get('petit-planet-carried')).toBe(JSON.stringify({ v: 'cleaned' }));
  });

  it('[FILE-64] carries the earlier map where the container does not give back its own mark', async () => {
    localStorage.setItem('petit-planet-autosave', 'the earlier map');
    const device = xhsDevice();
    device.data.set('petit-planet-carried', JSON.stringify({ v: 'started' }));
    const page = () => {
      const opening = device.page({ buildVersion: NEW_CLIENT });
      const get = opening.xhs.miniTool!.getStorage as (options: { key: string }) => Promise<unknown>;
      (opening.xhs.miniTool as Record<string, unknown>).getStorage = (options: { key: string }) =>
        (options.key === 'petit-planet-carried' ? Promise.resolve({ errMsg: 'getStorage:fail' }) : get(options));
      return opening;
    };
    const { openingReadNote } = await import('../../../io/storage/facts');
    for (let opening = 0; opening < 2; opening++) {
      const opened = await open(page());
      expect(opened.backend.readSlot()).toBe('the earlier map');
      // The mark holds nothing of the player's, so its read failure is not told.
      expect(openingReadNote()).toBeNull();
      await opened.store!.settled!();
    }
  });

  it('[FILE-64] tells nothing more once the earlier database was carried where the browser\'s other storage cannot be read', async () => {
    const { openingReadNote } = await import('../../../io/storage/facts');
    records.set('b0', { id: 'b0' });
    const real = window.localStorage;
    vi.stubGlobal('localStorage', new Proxy(real, {
      get(target, name) {
        if (name === 'length' || name === 'key' || name === 'getItem') throw new DOMException('denied', 'SecurityError');
        return Reflect.get(target, name);
      },
    }));
    const device = xhsDevice();
    for (let opening = 0; opening < 3; opening++) {
      const opened = await open(device.page({ buildVersion: NEW_CLIENT }));
      expect((await opened.blueprints.readBlueprintDb()).map(([id]) => id)).toEqual(['b0']);
      expect(openingReadNote()).toBeNull();
      await opened.store!.settled!();
    }
  });

  it('[FILE-64] removes the browser\'s copy of a blueprint once the container holds the player\'s edit of it', async () => {
    localStorage.setItem('petit-planet-locale', 'en');
    for (let i = 0; i < 30; i++) records.set(`b${String(i).padStart(2, '0')}`, { id: `b${i}`, body: longText(5000, `b${i}`) });
    const device = xhsDevice({ totalBytes: 80_000 });
    const opened = await open(device.page({ buildVersion: NEW_CLIENT }));
    const inBrowser = [...records.keys()];
    const inContainer = (await opened.blueprints.readBlueprintDb()).map(([id]) => id).filter((id) => !inBrowser.includes(id));
    await opened.blueprints.removeBlueprintDb(inContainer.slice(0, 2));
    const edited = inBrowser[0]!;
    await opened.blueprints.writeBlueprintDb(edited, { id: edited, body: 'edited' });
    expect(records.has(edited)).toBe(false);
  });

  it('[FILE-64] leaves the browser\'s copy alone on a client older than the container\'s storage', async () => {
    const device = xhsDevice();
    const earlier = earlierPackage();
    const opened = await open(device.page({ buildVersion: OLD_CLIENT }));
    expect(opened.backend.readSlot()).toBe(earlier.save);
    expect(records.size).toBe(earlier.stored.length);
    expect(device.calls).toEqual([]);
  });
});

describe('a saved map beside its second slot, and what the carry-over carried', () => {
  const AUTO = 'petit-planet-autosave';
  const SECOND = 'petit-planet-second-petit-planet-autosave';
  /** An opening whose reads of the keys `unread()` names answer empty, as a container that lists a key and gives no text. */
  const pageOf = (device: Device, unread: () => readonly string[]): Page => {
    const opening = device.page({ buildVersion: NEW_CLIENT });
    const get = opening.xhs.miniTool!.getStorage as (options: { key: string }) => Promise<unknown>;
    (opening.xhs.miniTool as Record<string, unknown>).getStorage = (options: { key: string }) =>
      (unread().includes(options.key) ? Promise.resolve({ data: '', errMsg: 'getStorage:ok' }) : get(options));
    return opening;
  };
  /** An opening whose writes of `key` fail while `fails()` says so. */
  const refusing = (opening: Page, key: string, fails: () => boolean): Page => {
    const set = opening.xhs.miniTool!.setStorage as (options: { key: string; data: unknown }) => Promise<unknown>;
    (opening.xhs.miniTool as Record<string, unknown>).setStorage = (options: { key: string; data: unknown }) =>
      (fails() && options.key === key ? Promise.resolve({ errMsg: 'setStorage:fail' }) : set(options));
    return opening;
  };
  const save = (opened: Awaited<ReturnType<typeof open>>, text: string) => opened.backend.oneMapBackend.put(opened.backend.ONE_MAP_ID, null, text);

  it('[FILE-62] opens the newer of a saved map and its second slot once both give their text', async () => {
    const { openingReadNote } = await import('../../../io/storage/facts');
    const device = xhsDevice();
    device.data.set(AUTO, JSON.stringify({ v: 'the map of an earlier visit' }));
    let unread: string[] = [AUTO];
    const first = await open(pageOf(device, () => unread));
    expect(await save(first, 'the map of visit one')).toBe('stored');
    // The second slot gives nothing this time: the saved map opens, told as the save before the newest.
    unread = [SECOND];
    const second = await open(pageOf(device, () => unread));
    expect(second.backend.readSlot()).toBe('the map of an earlier visit');
    expect(openingReadNote()).toBe('newest');
    expect(await save(second, 'the map of visit two')).toBe('stored');
    expect(JSON.parse(device.data.get(SECOND)!)).toMatchObject({ v: 'the map of visit one' });
    unread = [];
    const third = await open(pageOf(device, () => unread));
    expect(third.backend.readSlot()).toBe('the map of visit two');
    expect(openingReadNote()).toBeNull();
    expect(await save(third, 'the map of visit three')).toBe('stored');
    expect((await open(pageOf(device, () => unread))).backend.readSlot()).toBe('the map of visit three');
  });

  it('[FILE-62] removes the saved map and its second slot both at Start fresh, so no older map returns', async () => {
    const device = xhsDevice();
    device.data.set(AUTO, JSON.stringify({ v: 'the older map', n: 1 }));
    let unread: string[] = [AUTO];
    const first = await open(pageOf(device, () => unread));
    expect(await save(first, 'the newer map')).toBe('stored');
    unread = [];
    const second = await open(pageOf(device, () => unread));
    expect(second.backend.readSlot()).toBe('the newer map');
    await second.backend.oneMapBackend.remove(second.backend.ONE_MAP_ID);
    expect(await second.store!.settled!()).toBe(true);
    expect((await open(pageOf(device, () => unread))).backend.readSlot()).toBeNull();
  });

  it('[FILE-62] keeps a saved map of a release before the second slot at Start fresh, and opens it at the next opening', async () => {
    const device = xhsDevice();
    device.data.set(AUTO, JSON.stringify({ v: 'the released map' }));
    let unread: string[] = [AUTO];
    const first = await open(pageOf(device, () => unread));
    expect(await save(first, 'the map of visit one')).toBe('stored');
    unread = [];
    const second = await open(pageOf(device, () => unread));
    expect(second.backend.readSlot()).toBe('the map of visit one');
    await second.backend.oneMapBackend.remove(second.backend.ONE_MAP_ID);
    await second.store!.settled!();
    expect(JSON.parse(device.data.get(AUTO)!)).toEqual({ v: 'the released map' });
    expect((await open(pageOf(device, () => unread))).backend.readSlot()).toBe('the released map');
  });

  it('[FILE-65] weighs a saved map by its newest save\'s stamp where a part of that save is gone', async () => {
    const { openingReadNote } = await import('../../../io/storage/facts');
    const device = xhsDevice();
    const [was, now] = ['00000001aaaaaa', '00000002bbbbbb'];
    device.data.set(`petit-planet-part-${was}-0-${AUTO}`, JSON.stringify({ p: 'the save before' }));
    device.data.set(AUTO, JSON.stringify({ parts: 1, gen: now, chars: 10, n: 400, was: { parts: 1, gen: was, chars: 15, n: 100 } }));
    device.data.set(SECOND, JSON.stringify({ v: 'an older save', n: 200 }));
    const opened = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(opened.backend.readSlot()).toBe('the save before');
    expect(openingReadNote()).toBe('newest');
  });

  it('[FILE-62] stores the first save and setting, and carries the earlier data, where a read of a missing key fails', async () => {
    const device = xhsDevice();
    const first = await open(device.page({ buildVersion: NEW_CLIENT, system: 'android' }));
    expect(await save(first, 'the first map')).toBe('stored');
    expect(first.prefs.writePref('locale', 'en')).toBe(true);
    expect(await first.store!.settled!()).toBe(true);
    const second = await open(device.page({ buildVersion: NEW_CLIENT, system: 'android' }));
    expect(second.backend.readSlot()).toBe('the first map');
    expect(second.prefs.readPref('locale')).toBe('en');
    localStorage.setItem(AUTO, 'the earlier map');
    const carried = xhsDevice();
    expect((await open(carried.page({ buildVersion: NEW_CLIENT, system: 'android' }))).backend.readSlot()).toBe('the earlier map');
    expect(localStorage.getItem(AUTO)).toBeNull();
  });

  /** An opening whose first `failing` reads of the saved map give nothing, empty on iOS and failed on
   *  Android, and whose list answers are `lists` in turn: `all`, `without` the saved map, or `fail`. */
  const darkMap = (device: Device, system: 'ios' | 'android', failing: number, lists: readonly ('all' | 'without' | 'fail')[]): Page => {
    const page = device.page({ buildVersion: NEW_CLIENT, system });
    const tool = page.xhs.miniTool as Record<string, (options?: { key: string }) => Promise<unknown>>;
    const { getStorageInfo, getStorage } = tool;
    let asked = 0;
    let reads = 0;
    tool.getStorageInfo = async () => {
      const how = lists[asked++] ?? 'all';
      if (how === 'fail') return Promise.reject({ errMsg: 'getStorageInfo:fail' });
      const answer = await getStorageInfo!() as { keys: string[] };
      return how === 'without' ? { ...answer, keys: answer.keys.filter((key) => key !== AUTO) } : answer;
    };
    tool.getStorage = async (options) => (options!.key === AUTO && reads++ < failing
      ? (system === 'ios' ? { data: '', errMsg: 'getStorage:ok' } : Promise.reject({ errMsg: 'getStorage:fail' }))
      : getStorage!(options));
    return page;
  };

  for (const system of ['ios', 'android'] as const) {
    it(`[FILE-62] opens a saved map the opening's list leaves out, read by name, on ${system}`, async () => {
      const device = xhsDevice();
      device.data.set(AUTO, JSON.stringify({ v: 'the released map' }));
      const opened = await open(darkMap(device, system, 1, ['without']));
      expect(opened.backend.readSlot()).toBe('the released map');
    });

    for (const [lists, what] of [
      [['without', 'all'], 'the opening\'s list left out and the next list holds'],
      [['all', 'without'], 'the opening\'s list held and a later list leaves out'],
      [['without', 'fail'], 'the opening\'s list left out and the next list fails'],
    ] as const) {
      it(`[FILE-62] writes no first save over a saved map whose reads give nothing, which ${what}, on ${system}`, async () => {
        const device = xhsDevice();
        device.data.set(AUTO, JSON.stringify({ v: 'the released map' }));
        // Two reads at the opening and one before the first write give nothing.
        const opened = await open(darkMap(device, system, 3, lists));
        expect(await save(opened, 'the map of this visit')).toBe('stored');
        expect(JSON.parse(device.data.get(AUTO)!)).toEqual({ v: 'the released map' });
      });
    }
  }

  it('[FILE-33] erasing local data says it is not done where a removal failed and the list then leaves the key out', async () => {
    const device = xhsDevice();
    device.data.set(AUTO, JSON.stringify({ v: 'the saved map' }));
    const page = device.page({ buildVersion: NEW_CLIENT });
    const tool = page.xhs.miniTool as Record<string, (options?: { key: string }) => Promise<unknown>>;
    await open(page);
    const { getStorageInfo, removeStorage } = tool;
    let lists = 0;
    tool.removeStorage = async (options) => (options!.key === AUTO ? Promise.reject({ errMsg: 'removeStorage:fail' }) : removeStorage!(options));
    tool.getStorageInfo = async () => {
      const answer = await getStorageInfo!() as { keys: string[] };
      return lists++ === 1 ? { ...answer, keys: answer.keys.filter((key) => key !== AUTO) } : answer;
    };
    expect(await wipeLocalData({ clear: () => undefined, setSuspended: () => undefined } as unknown as Autosave)).toBe(false);
  });

  /** After the opening, removals of `key` answer `fail`, its reads give nothing and every list leaves it out. */
  function hidingAfterFailedRemoval(page: ReturnType<ReturnType<typeof xhsDevice>['page']>, key: string): void {
    const tool = page.xhs.miniTool as Record<string, (options?: { key: string }) => Promise<unknown>>;
    const { getStorage, getStorageInfo, removeStorage } = tool;
    tool.removeStorage = async (options) => (options!.key === key ? Promise.reject({ errMsg: 'removeStorage:fail' }) : removeStorage!(options));
    tool.getStorage = async (options) => (options!.key === key ? Promise.reject({ errMsg: 'getStorage:fail' }) : getStorage!(options));
    tool.getStorageInfo = async () => {
      const answer = await getStorageInfo!() as { keys: string[] };
      return { ...answer, keys: answer.keys.filter((name) => name !== key) };
    };
  }

  it('[FILE-33] erasing local data says it is not done where a removal failed, the key then reads nothing and lists leave it out', async () => {
    const device = xhsDevice();
    device.data.set(AUTO, JSON.stringify({ v: 'the saved map' }));
    const page = device.page({ buildVersion: NEW_CLIENT });
    await open(page);
    hidingAfterFailedRemoval(page, AUTO);
    expect(await wipeLocalData({ clear: () => undefined, setSuspended: () => undefined } as unknown as Autosave)).toBe(false);
    expect(device.data.has(AUTO)).toBe(true);
  });

  it('[FILE-62] says a blueprint deletion is not done where its removal failed, the key then reads nothing and lists leave it out', async () => {
    const device = xhsDevice();
    device.data.set('petit-planet-blueprintZ3aZb1', JSON.stringify({ v: JSON.stringify({ id: 'b1', name: 'Bridge' }) }));
    const page = device.page({ buildVersion: NEW_CLIENT });
    const opened = await open(page);
    expect((await opened.blueprints.readBlueprintDb()).map(([id]) => id)).toEqual(['b1']);
    hidingAfterFailedRemoval(page, 'petit-planet-blueprintZ3aZb1');
    await expect(opened.blueprints.removeBlueprintDb(['b1'])).rejects.toBeDefined();
  });

  it('[FILE-33] erasing local data says it is not done where a part no save stands on would not go, then reads nothing and lists leave it out', async () => {
    const device = xhsDevice();
    const part = 'petit-planet-part-00000001abcdef-0-petit-planet-autosave';
    device.data.set(part, JSON.stringify({ v: 'a part a day old' }));
    const page = device.page({ buildVersion: NEW_CLIENT });
    const tool = page.xhs.miniTool as Record<string, (options?: { key: string }) => Promise<unknown>>;
    const { removeStorage } = tool;
    tool.removeStorage = async (options) => (options!.key === part ? Promise.reject({ errMsg: 'removeStorage:fail' }) : removeStorage!(options));
    const opened = await open(page);
    await opened.store!.settled!();
    hidingAfterFailedRemoval(page, part);
    expect(await wipeLocalData({ clear: () => undefined, setSuspended: () => undefined } as unknown as Autosave)).toBe(false);
    expect(device.data.has(part)).toBe(true);
  });

  it('[FILE-33] erasing local data removes a saved map the container leaves out of its list', async () => {
    const device = xhsDevice();
    device.data.set(AUTO, JSON.stringify({ v: 'a map the list leaves out' }));
    const page = device.page({ buildVersion: NEW_CLIENT });
    const info = page.xhs.miniTool!.getStorageInfo as () => Promise<{ keys: string[] }>;
    (page.xhs.miniTool as Record<string, unknown>).getStorageInfo = async () => {
      const answer = await info();
      return { ...answer, keys: answer.keys.filter((key) => key !== AUTO && key !== SECOND) };
    };
    const opened = await open(page);
    expect(await save(opened, 'the map of this visit')).toBe('stored');
    expect(await wipeLocalData({ clear: () => undefined, setSuspended: () => undefined } as unknown as Autosave)).toBe(true);
    expect([...device.data.keys()]).toEqual([]);
  });

  it('[FILE-65] tells the save before where the second slot\'s newest save misses a part', async () => {
    const { openingReadNote } = await import('../../../io/storage/facts');
    const device = xhsDevice();
    device.data.set(AUTO, JSON.stringify({ v: 'the saved map' }));
    const first = await open(pageOf(device, () => [AUTO]));
    const before = longText(500_000, 'a');
    expect(await save(first, before)).toBe('stored');
    const kept = new Map(device.data);
    expect(await save(first, longText(500_000, 'b'))).toBe('stored');
    for (const [key, text] of kept) if (key.startsWith('petit-planet-part-')) device.data.set(key, text);
    const head = JSON.parse(device.data.get(SECOND)!) as { gen: string };
    device.data.delete(partKeys(device).find((key) => key.includes(head.gen))!);
    const second = await open(pageOf(device, () => [AUTO]));
    expect(second.backend.readSlot()).toBe(before);
    expect(openingReadNote()).toBe('newest');
  });

  it('[FILE-64] keeps the browser\'s copy of a carried key the container lists and does not give back, and the carry-over goes on', async () => {
    localStorage.setItem(AUTO, 'the earlier map');
    const device = xhsDevice();
    device.data.set('petit-planet-carried', JSON.stringify({ v: 'carried' }));
    device.data.set(AUTO, JSON.stringify({ v: 'the earlier map' }));
    const opened = await open(pageOf(device, () => [AUTO]));
    await opened.store!.settled!();
    expect(localStorage.getItem(AUTO)).toBe('the earlier map');
    expect(device.data.get('petit-planet-carried')).toBe(JSON.stringify({ v: 'carried' }));
  });

  it('[FILE-64] never carries in again a map or a blueprint the player removed after the container refused the mark', async () => {
    localStorage.setItem(AUTO, 'the earlier map');
    records.set('b1', { id: 'b1' });
    const device = xhsDevice();
    let failMark = true;
    const first = await open(refusing(device.page({ buildVersion: NEW_CLIENT }), 'petit-planet-carried', () => failMark));
    expect(first.backend.readSlot()).toBe('the earlier map');
    expect((await first.blueprints.readBlueprintDb()).map(([id]) => id)).toEqual(['b1']);
    await first.blueprints.removeBlueprintDb(['b1']);
    await first.backend.oneMapBackend.remove(first.backend.ONE_MAP_ID);
    await first.store!.settled!();
    failMark = false;
    for (let opening = 0; opening < 2; opening++) {
      const later = await open(refusing(device.page({ buildVersion: NEW_CLIENT }), 'petit-planet-carried', () => failMark));
      expect(later.backend.readSlot()).toBeNull();
      expect(await later.blueprints.readBlueprintDb()).toEqual([]);
      await later.store!.settled!();
    }
    expect(localStorage.getItem(AUTO)).toBeNull();
  });

  it('[FILE-64] never carries in again a setting the player removed after the container refused the mark', async () => {
    localStorage.setItem('petit-planet-blueprint-author', 'Ana');
    const device = xhsDevice();
    device.failWrites(1);
    const first = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(first.prefs.readPref('blueprintAuthor')).toBe('Ana');
    expect(first.prefs.removePref('blueprintAuthor')).toBe(true);
    expect(await first.store!.settled!()).toBe(true);
    for (let opening = 0; opening < 2; opening++) {
      const later = await open(device.page({ buildVersion: NEW_CLIENT }));
      expect(later.prefs.readPref('blueprintAuthor')).toBeNull();
      await later.store!.settled!();
    }
    expect(localStorage.getItem('petit-planet-blueprint-author')).toBeNull();
    expect(device.data.get('petit-planet-carried')).toBe(JSON.stringify({ v: 'cleaned' }));
  });

  it('[FILE-64] reads the record of what was carried by name where the opening\'s list leaves it out, and carries nothing back', async () => {
    const { fnv1a32 } = await import('../../../core/base/hash');
    const sum = (text: string): string => `${fnv1a32(text).toString(36)}.${fnv1a32(text, 0x050c5d1f).toString(36)}.${text.length.toString(36)}`;
    const SUMS = 'petit-planet-carried-sums';
    localStorage.setItem('petit-planet-blueprint-author', 'Ana');
    const device = xhsDevice();
    device.data.set('petit-planet-carried', JSON.stringify({ v: 'started' }));
    device.data.set(SUMS, JSON.stringify({ v: JSON.stringify({ 'petit-planet-blueprint-author': sum('Ana') }) }));
    const page = device.page({ buildVersion: NEW_CLIENT });
    const tool = page.xhs.miniTool as Record<string, () => Promise<unknown>>;
    const { getStorageInfo } = tool;
    let lists = 0;
    tool.getStorageInfo = async () => {
      const answer = await getStorageInfo!() as { keys: string[] };
      return lists++ === 0 ? { ...answer, keys: answer.keys.filter((key) => key !== SUMS) } : answer;
    };
    const opened = await open(page);
    await opened.store!.settled!();
    expect(opened.prefs.readPref('blueprintAuthor')).toBeNull();
    expect(device.data.has('petit-planet-blueprint-author')).toBe(false);
    expect(localStorage.getItem('petit-planet-blueprint-author')).toBeNull();
  });

  it('[FILE-64] keeps the browser\'s copy of an earlier map the container refused, though the visit shows it', async () => {
    localStorage.setItem(AUTO, 'the earlier map');
    const device = xhsDevice();
    const opened = await open(refusing(device.page({ buildVersion: NEW_CLIENT }), AUTO, () => true));
    expect(opened.backend.readSlot()).toBe('the earlier map');
    await opened.store!.settled!();
    expect(device.data.has(AUTO)).toBe(false);
    expect(localStorage.getItem(AUTO)).toBe('the earlier map');
  });

  it('[FILE-64] keeps no copy aside of a carried map the player went on editing', async () => {
    localStorage.setItem(AUTO, 'the earlier map');
    const device = xhsDevice();
    let failMark = true;
    const first = await open(refusing(device.page({ buildVersion: NEW_CLIENT }), 'petit-planet-carried', () => failMark));
    expect(await save(first, 'the earlier map, edited')).toBe('stored');
    failMark = false;
    const second = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(second.backend.readSlot()).toBe('the earlier map, edited');
    await second.store!.settled!();
    expect([...device.data.keys()].filter((key) => key.startsWith('petit-planet-aside-'))).toEqual([]);
    expect(localStorage.getItem(AUTO)).toBeNull();
    expect(device.data.get('petit-planet-carried')).toBe(JSON.stringify({ v: 'cleaned' }));
  });

  it('[FILE-62] stores the visit\'s setting beside one the container leaves out of its list, never over it', async () => {
    const device = xhsDevice();
    device.data.set('petit-planet-locale', JSON.stringify({ v: 'fr' }));
    let lag = true;
    const opening = (): Page => {
      const page = device.page({ buildVersion: NEW_CLIENT });
      const info = page.xhs.miniTool!.getStorageInfo as () => Promise<{ keys: string[] }>;
      (page.xhs.miniTool as Record<string, unknown>).getStorageInfo = async () => {
        const answer = await info();
        return lag ? { ...answer, keys: answer.keys.filter((key) => key !== 'petit-planet-locale') } : answer;
      };
      return page;
    };
    const first = await open(opening());
    expect(first.prefs.writePref('locale', 'en')).toBe(true);
    expect(await first.store!.settled!()).toBe(true);
    expect(JSON.parse(device.data.get('petit-planet-locale')!)).toEqual({ v: 'fr' });
    lag = false;
    expect((await open(opening())).prefs.readPref('locale')).toBe('en');
    expect(JSON.parse(device.data.get('petit-planet-locale')!)).toEqual({ v: 'fr' });
  });

  it('[FILE-62] writes no save over a second slot the opening could not read, where the saved map reads nothing and the list fails', async () => {
    const device = xhsDevice();
    device.data.set(SECOND, JSON.stringify({ v: 'the map in the second slot', n: Date.now() - 60_000 }));
    const page = device.page({ buildVersion: NEW_CLIENT });
    const tool = page.xhs.miniTool as Record<string, (options?: { key: string }) => Promise<unknown>>;
    const { getStorage, getStorageInfo } = tool;
    let lists = 0;
    tool.getStorage = async (options) => (options!.key === SECOND ? Promise.reject({ errMsg: 'getStorage:fail' }) : getStorage!(options));
    tool.getStorageInfo = async () => (lists++ === 0 ? getStorageInfo!() : Promise.reject({ errMsg: 'getStorageInfo:fail' }));
    const opened = await open(page);
    await save(opened, 'the map of this visit');
    await opened.store!.settled!();
    expect(JSON.parse(device.data.get(SECOND)!)).toMatchObject({ v: 'the map in the second slot' });
  });

  it('[FILE-62] tells at the next opening of a save made while the other slot could not be read, which its stamp puts behind it', async () => {
    const device = xhsDevice();
    // A save whose stamp a clock set forward made, in the second slot.
    device.data.set(SECOND, JSON.stringify({ v: 'the save a later clock stamped', n: Date.now() + 3600_000 }));
    const page = device.page({ buildVersion: NEW_CLIENT });
    const tool = page.xhs.miniTool as Record<string, (options?: { key: string }) => Promise<unknown>>;
    const { getStorage } = tool;
    tool.getStorage = async (options) => (options!.key === SECOND ? Promise.reject({ errMsg: 'getStorage:fail' }) : getStorage!(options));
    const first = await open(page);
    expect(await save(first, 'the map of this visit')).toBe('stored');
    await first.store!.settled!();
    const next = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(next.backend.readSlot()).toBe('the save a later clock stamped');
    expect(next.store!.behindAtOpening!('petit-planet-autosave')).toBe('the map of this visit');
    expect(await wipeLocalData({ clear: () => undefined, setSuspended: () => undefined } as unknown as Autosave)).toBe(true);
    expect(next.store!.behindAtOpening!('petit-planet-autosave')).toBeNull();
  });

  for (const system of ['ios', 'android'] as const) {
    it(`[FILE-62] says a blueprint deletion is done only where its second slot the opening could not read is gone too, on ${system}`, async () => {
      const MAIN = 'petit-planet-blueprintZ3aZb1';
      const BESIDE = `petit-planet-second-${MAIN}`;
      const staged = (): Device => {
        const device = xhsDevice();
        device.data.set('petit-planet-carried', JSON.stringify({ v: 'cleaned' }));
        device.data.set(MAIN, JSON.stringify({ v: JSON.stringify({ id: 'b1', name: 'Old' }), n: 100 }));
        device.data.set(BESIDE, JSON.stringify({ v: JSON.stringify({ id: 'b1', name: 'Newer' }), n: 200 }));
        return device;
      };
      /** A page whose reads of the second slot fail, the first `failing` of them. */
      const failingBeside = (device: Device, failing: number): Page => {
        const page = device.page({ buildVersion: NEW_CLIENT, system });
        const tool = page.xhs.miniTool as Record<string, (options?: { key: string }) => Promise<unknown>>;
        const { getStorage } = tool;
        let reads = 0;
        tool.getStorage = async (options) => (options!.key === BESIDE && reads++ < failing ? Promise.reject({ errMsg: 'getStorage:fail' }) : getStorage!(options));
        return page;
      };
      const shownNames = async (opened: Awaited<ReturnType<typeof open>>): Promise<string[]> =>
        (await opened.blueprints.readBlueprintDb()).map(([, record]) => (record as { name: string }).name);

      // The second slot gives its text once the opening is over: the deletion takes it too.
      const answering = staged();
      const first = await open(failingBeside(answering, 2));
      expect(await shownNames(first)).toEqual(['Old']);
      await expect(first.blueprints.removeBlueprintDb(['b1'])).resolves.toBeUndefined();
      expect(await shownNames(await open(answering.page({ buildVersion: NEW_CLIENT, system })))).toEqual([]);

      // The second slot never gives its text: the deletion is not done.
      const silent = staged();
      const second = await open(failingBeside(silent, Infinity));
      expect(await shownNames(second)).toEqual(['Old']);
      await expect(second.blueprints.removeBlueprintDb(['b1'])).rejects.toBeDefined();
    });
  }

  it('[FILE-62] removes a blueprint and a setting from both slots where the key holds a save with no stamp', async () => {
    const device = xhsDevice();
    device.data.set('petit-planet-carried', JSON.stringify({ v: 'cleaned' }));
    for (const [key, older, newer] of [
      ['petit-planet-blueprintZ3aZb1', JSON.stringify({ id: 'b1', name: 'Old' }), JSON.stringify({ id: 'b1', name: 'Newer' })],
      ['petit-planet-blueprint-author', 'Ana', 'Bea'],
    ] as const) {
      device.data.set(key, JSON.stringify({ v: older }));
      device.data.set(`petit-planet-second-${key}`, JSON.stringify({ v: newer, n: 200 }));
    }
    const first = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect((await first.blueprints.readBlueprintDb()).map(([, record]) => (record as { name: string }).name)).toEqual(['Newer']);
    expect(first.prefs.readPref('blueprintAuthor')).toBe('Bea');
    await expect(first.blueprints.removeBlueprintDb(['b1'])).resolves.toBeUndefined();
    expect(first.prefs.removePref('blueprintAuthor')).toBe(true);
    expect(await first.prefs.prefWritesConfirmed(['blueprintAuthor'])).toBe('stored');
    const next = await open(device.page({ buildVersion: NEW_CLIENT }));
    expect(await next.blueprints.readBlueprintDb()).toEqual([]);
    expect(next.prefs.readPref('blueprintAuthor')).toBeNull();
  });

  it('[FILE-62] writes no setting over one a later list of the visit named, whose read gives nothing and which a list then leaves out', async () => {
    const device = xhsDevice();
    device.data.set('petit-planet-locale', JSON.stringify({ v: 'fr' }));
    const page = device.page({ buildVersion: NEW_CLIENT });
    const tool = page.xhs.miniTool as Record<string, (options?: { key: string }) => Promise<unknown>>;
    const { getStorage, getStorageInfo } = tool;
    let lists = 0;
    tool.getStorage = async (options) => (options!.key === 'petit-planet-locale' ? { data: '', errMsg: 'getStorage:ok' } : getStorage!(options));
    // The opening's list and every list after the second leave the setting out; the second names it.
    tool.getStorageInfo = async () => {
      const answer = await getStorageInfo!() as { keys: string[] };
      return lists++ === 1 ? answer : { ...answer, keys: answer.keys.filter((key) => key !== 'petit-planet-locale') };
    };
    const opened = await open(page);
    expect(opened.prefs.writePref('blueprintAuthor', 'Ana')).toBe(true);
    expect(await opened.store!.settled!()).toBe(true);
    expect(lists).toBe(2);
    opened.prefs.writePref('locale', 'en');
    await opened.store!.settled!();
    expect(JSON.parse(device.data.get('petit-planet-locale')!)).toEqual({ v: 'fr' });
  });

  it('[FILE-64] never carries over a key the container holds and leaves out of its list', async () => {
    localStorage.setItem('petit-planet-locale', 'en');
    const device = xhsDevice();
    device.data.set('petit-planet-carried', JSON.stringify({ v: 'started' }));
    device.data.set('petit-planet-locale', JSON.stringify({ v: 'fr' }));
    const opening = device.page({ buildVersion: NEW_CLIENT });
    const info = opening.xhs.miniTool!.getStorageInfo as () => Promise<{ keys: string[] }>;
    (opening.xhs.miniTool as Record<string, unknown>).getStorageInfo = async () => {
      const answer = await info();
      return { ...answer, keys: answer.keys.filter((key) => key !== 'petit-planet-locale') };
    };
    const opened = await open(opening);
    await opened.store!.settled!();
    expect(JSON.parse(device.data.get('petit-planet-locale')!)).toMatchObject({ v: 'fr' });
  });
});
