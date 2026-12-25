// @vitest-environment jsdom
/** Seeded random visits of the Xiaohongshu small tool over the container double, on both systems'
 *  answers, with reads, writes and removals that fail (a write also landing and answered as failed), reads
 *  that answer empty, and lists of keys that fail or leave one key out, at random; saves, Start fresh, a
 *  setting removed, earlier blueprints deleted, a blueprint and a setting in both their slots, earlier
 *  data to carry over and Local data. Whatever happens: no write lands on a key whose value the visit did
 *  not read, the player's newest stored save stays reachable, and a setting or blueprint the player
 *  removed is never carried in again. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserDatabase, xhsDevice } from '../../_support/xhs-container';
import * as backend from '../../../io/storage/maps/map-backend';
import { openHostStorage } from '../../../platform/host/host-bridge-xhs';
import * as blueprints from '../../../platform/storage/blueprint-db';
import * as prefs from '../../../platform/storage/prefs';
import { __resetStorageGate } from '../../../platform/storage/storage-gate';
import type { Autosave } from '../../../io/storage/autosave';
import { wipeLocalData } from '../../../io/storage/local-reset';

type Device = ReturnType<typeof xhsDevice>;
type Page = ReturnType<Device['page']>;
type System = 'ios' | 'android';

const NEW_CLIENT = 9460000;
/** Runs a system; each is two to five visits. */
const RUNS = 8000;
const AUTHOR = 'petit-planet-blueprint-author';

/** mulberry32: the same seed gives the same visits. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const records = new Map<string, unknown>();
const database = browserDatabase(records);
beforeEach(() => { vi.stubGlobal('indexedDB', database.factory); vi.useFakeTimers({ toFake: ['Date'] }); });
afterEach(() => { delete window.xhs; prefs.__resetHostStore(); __resetStorageGate(); vi.unstubAllGlobals(); vi.useRealTimers(); });

/** What one visit's container calls broke, and the keys whose value the visit read or wrote. */
interface Visit {
  seen: Set<string>; erasing: boolean; overwritten: string[]; leftOutAtOpening: Set<string>; lists: number;
  /** Whether the store is still opening, and the keys whose reads failed or gave nothing while it was. */
  opening: boolean; failedAtOpening: Set<string>;
}

/** An opening whose calls fail, answer empty or leave keys out at the rate `rate`, and that records
 *  every write landing on a key whose present value the visit never read. Two faults are left out, each
 *  a key that to any reader holds nothing, and only for a key no list of the visit has named: a list
 *  that leaves out a key whose last read failed or gave nothing, and two list answers in a row that
 *  leave out the same key, which the visit never read. */
function faultyPage(device: Device, system: System, rate: number, next: () => number, visit: Visit): Page {
  const page = device.page({ buildVersion: NEW_CLIENT, system });
  const tool = page.xhs.miniTool as Record<string, (options?: { key: string; data?: string }) => Promise<Record<string, unknown>>>;
  const { getStorage, setStorage, getStorageInfo, removeStorage } = tool;
  const fail = (api: string) => Promise.reject({ errMsg: `${api}:fail random` });
  /** The keys whose last read the double faulted, which no list leaves out until a read gives their text
   *  unless a list of the visit held them before. */
  const faulted = new Set<string>();
  /** The keys some list of this visit held. */
  const named = new Set<string>();
  /** The key the last list answer left out. */
  let leftOut: string | null = null;
  const writes = (key: string): void => {
    if (!visit.erasing && device.data.has(key) && !visit.seen.has(key)) visit.overwritten.push(key);
  };
  tool.getStorage = async (options) => {
    const roll = next();
    if (roll < rate && device.data.has(options!.key)) {
      faulted.add(options!.key);
      if (visit.opening) visit.failedAtOpening.add(options!.key);
      return roll < rate / 2 ? fail('getStorage') : { data: '', errMsg: 'getStorage:ok' };
    }
    const answer = await getStorage!(options);
    if (typeof answer.data === 'string' && answer.data !== '') { visit.seen.add(options!.key); faulted.delete(options!.key); }
    return answer;
  };
  tool.setStorage = async (options) => {
    const roll = next();
    if (roll < rate / 2) return fail('setStorage');
    writes(options!.key);
    const answer = await setStorage!(options);
    visit.seen.add(options!.key);
    // A write that lands and is answered as failed.
    return roll < rate ? fail('setStorage') : answer;
  };
  tool.getStorageInfo = async () => {
    // A list that fails, which the document allows of every call.
    if (next() < rate / 2) return fail('getStorageInfo');
    const answer = await getStorageInfo!() as { keys?: string[] };
    const first = visit.lists++ === 0;
    const before = leftOut;
    leftOut = null;
    if (next() < rate && answer.keys && answer.keys.length > 0) {
      const left = answer.keys[Math.floor(next() * answer.keys.length)]!;
      if ((!faulted.has(left) || named.has(left)) && (left !== before || visit.seen.has(left) || named.has(left))) {
        for (const key of answer.keys) if (key !== left) named.add(key);
        if (first) visit.leftOutAtOpening.add(left);
        leftOut = left;
        return { ...answer, keys: answer.keys.filter((key) => key !== left) };
      }
    }
    for (const key of answer.keys ?? []) named.add(key);
    return answer;
  };
  tool.removeStorage = async (options) => {
    if (next() < rate / 2) return fail('removeStorage');
    writes(options!.key);
    const answer = await removeStorage!(options);
    visit.seen.delete(options!.key);
    return answer;
  };
  return page;
}

async function open(page: Page): Promise<void> {
  prefs.__resetHostStore();
  __resetStorageGate();
  window.xhs = page.xhs;
  const store = await openHostStorage!();
  if (store) prefs.keepInHostStore(store);
}

/** The keys under which the container holds `text` as a whole value, with the stamp each carries. */
const holders = (device: Device, text: string): { key: string; n?: number }[] => [...device.data].flatMap(([key, stored]) => {
  try {
    const value = JSON.parse(stored) as { v?: unknown; n?: number };
    return value.v === text ? [{ key, n: value.n }] : [];
  } catch { return []; }
});

const AUTO = 'petit-planet-autosave';
const LEFT_OUT_UNREAD = 'left out of the opening\'s list and not given when read by name';
const BEHIND = 'made while the other slot could not be read, behind it by the clock, and known to the opening';
const SECOND = 'petit-planet-second-petit-planet-autosave';

/** Why a stored save the opening did not offer is kept, among the cases the branch record lists; null
 *  for a case it does not list. */
function keptBecause(device: Device, visit: Visit, text: string): string | null {
  const where = holders(device, text);
  if (!prefs.prefStorageAvailable()) return 'storage that cannot be used';
  if (where.some(({ key }) => key.startsWith('petit-planet-aside-'))) return 'kept aside';
  if (prefs.hostKeyStore()?.behindAtOpening?.(AUTO) === text) return BEHIND;
  if (prefs.prefReadAtOpening('autosave') !== null) return 'told by Welcome back';
  if ([AUTO, SECOND].some((key) => visit.leftOutAtOpening.has(key) && visit.failedAtOpening.has(key))) return LEFT_OUT_UNREAD;
  if (where.some(({ key, n }) => key === AUTO && n === undefined) && device.data.has(SECOND)) return 'released, behind a newer second slot';
  return null;
}

/** How often a stored save was only kept and not offered, by reason, over every run of a system. */
const onlyKept = new Map<string, number>();

async function run(seed: number, system: System): Promise<string[]> {
  const next = random(seed);
  const found: string[] = [];
  localStorage.clear();
  sessionStorage.clear();
  records.clear();
  Object.assign(database.state, { deleted: false, exists: false, opened: 0, created: 0 });
  const device = xhsDevice();
  /** The newest save the container took, and every save tried since, any of which may stand for it. */
  let kept: string[] = [];
  let earlier = false;
  if (next() < 0.5) {
    earlier = true;
    localStorage.setItem('petit-planet-autosave', `earlier ${seed}`);
    localStorage.setItem(AUTHOR, 'Ana');
    records.set('b1', { id: 'b1', name: 'Bridge' });
    database.state.exists = true;
    kept = [`earlier ${seed}`];
    const state = next();
    if (state < 0.2) device.data.set('petit-planet-carried', JSON.stringify({ v: 'started' }));
  }
  // A blueprint and a setting saved in both their slots, the second slot the newer and the key's own save
  // stamped or, as one made before its second slot, not; from a stream of their own so that the rest of
  // the run rolls as it would without them.
  const staging = random(~seed);
  if (!earlier && staging() < 0.25) {
    const stamped = staging() < 0.5;
    for (const [key, value] of [['petit-planet-blueprintZ3aZb1', JSON.stringify({ id: 'b1', name: 'Bridge' })], [AUTHOR, 'Ana']] as const) {
      device.data.set(key, JSON.stringify(stamped ? { v: value, n: 100 } : { v: value }));
      device.data.set(`petit-planet-second-${key}`, JSON.stringify({ v: value, n: 200 }));
    }
  }
  if (next() < 0.3) {
    // A save of a release before the second slot, unstamped.
    device.data.set('petit-planet-autosave', JSON.stringify({ v: `released ${seed}` }));
    kept = [`released ${seed}`];
  }
  /** Whether the player's removal of the setting was stored where nothing can carry it back. */
  let authorRemoved = false;
  /** Whether the player's deletion of the earlier blueprint was stored where nothing can carry it back. */
  let blueprintRemoved = false;
  const shownBlueprints = async (): Promise<string[]> => {
    try { return (await blueprints.readBlueprintDb()).map(([id]) => id); } catch { return []; }
  };
  /** What a visit with no fault left as the map, for a next visit with none to open: a save, or null. */
  let cleanLast: string | null | undefined;
  const visits = 2 + Math.floor(next() * 4);
  let clock = Date.UTC(2027, 0, 1) + seed * 600_000;
  for (let at = 0; at < visits; at++) {
    // Each visit a minute after the one before, or, now and then, on a phone whose clock was set an hour back;
    // stamps follow this clock whatever the machine's pace.
    clock += next() < 0.15 ? -3600_000 : 60_000;
    vi.setSystemTime(clock);
    const visit: Visit = { seen: new Set(), erasing: false, overwritten: [], leftOutAtOpening: new Set(), lists: 0, opening: true, failedAtOpening: new Set() };
    const rate = next() < 0.3 ? 0 : next() * 0.3;
    await open(faultyPage(device, system, rate, next, visit));
    visit.opening = false;
    const shown = prefs.prefStorageAvailable() ? backend.readSlot() : null;
    if (rate === 0 && cleanLast !== undefined && shown !== cleanLast) found.push(`${seed}/${system} visit ${at}: opened ${String(shown)} where the visit before with no fault left ${String(cleanLast)}`);
    cleanLast = undefined;
    const offered = kept.some((text) => shown === text);
    const inBrowser = kept.some((text) => earlier && localStorage.getItem(AUTO) === text);
    const stored = kept.filter((text) => holders(device, text).length > 0);
    if (kept.length > 0 && !offered && !inBrowser && stored.length === 0) found.push(`${seed}/${system} visit ${at}: the newest stored save ${kept[0]} is out of reach`);
    if (!offered && !inBrowser && stored.length > 0) {
      const why = keptBecause(device, visit, stored[0]!);
      if (why === null) found.push(`${seed}/${system} visit ${at}: ${stored[0]} is kept and not offered, which the branch record does not list`);
      else onlyKept.set(why, (onlyKept.get(why) ?? 0) + 1);
    }
    if (authorRemoved && prefs.readPref('blueprintAuthor') !== null) found.push(`${seed}/${system} visit ${at}: a removed setting came back`);
    if (blueprintRemoved && (await shownBlueprints()).includes('b1')) found.push(`${seed}/${system} visit ${at}: a deleted blueprint came back`);
    for (let step = 1 + Math.floor(next() * 4); step > 0; step--) {
      const action = next();
      if (action < 0.5) {
        const text = `save ${seed}-${at}-${step}`;
        // Where the storage cannot be used at all the slot refuses by throwing.
        const how = await Promise.resolve().then(() => backend.oneMapBackend.put(backend.ONE_MAP_ID, null, text)).catch(() => 'refused' as const);
        if (rate === 0 && how !== 'stored') found.push(`${seed}/${system} visit ${at}: ${text} answered ${how} with no fault`);
        // A save answered as not stored may still have landed over the one before.
        kept = how === 'stored' ? [text] : kept.length > 0 ? [...kept, text] : [];
        if (rate === 0) cleanLast = how === 'stored' ? text : undefined;
      } else if (action < 0.65) {
        await Promise.resolve().then(() => backend.oneMapBackend.remove(backend.ONE_MAP_ID)).catch(() => undefined);
        kept = [];
        cleanLast = undefined;
      } else if (action < 0.8) {
        if (prefs.readPref('blueprintAuthor') !== null && prefs.removePref('blueprintAuthor')) {
          const how = await prefs.prefWritesConfirmed(['blueprintAuthor']);
          const sums = device.data.get('petit-planet-carried-sums') ?? '';
          if (how === 'stored' && (localStorage.getItem(AUTHOR) === null || sums.includes(AUTHOR))) authorRemoved = true;
        }
      } else if (action < 0.84) {
        if ((await shownBlueprints()).includes('b1')) {
          const deleted = await blueprints.removeBlueprintDb(['b1']).then(() => true, () => false);
          const sums = device.data.get('petit-planet-carried-sums') ?? '';
          if (deleted && (!records.has('b1') || sums.includes('petit-planet-blueprint:b1'))) blueprintRemoved = true;
        }
      } else if (action < 0.9) {
        prefs.writePref('locale', next() < 0.5 ? 'en' : 'fr');
      } else {
        visit.erasing = true;
        const wiped = await wipeLocalData({ clear: () => undefined, setSuspended: () => undefined } as unknown as Autosave).catch(() => false);
        visit.erasing = false;
        const left = [...device.data.keys()].filter((key) => key.startsWith('petit'));
        if (wiped && left.length > 0) found.push(`${seed}/${system} visit ${at}: Local data answered done and left ${left.join(', ')}`);
        if (rate === 0 && !wiped) found.push(`${seed}/${system} visit ${at}: Local data did not finish with no fault`);
        // Erasing removes what the player made, done or not.
        kept = [];
        cleanLast = undefined;
        if (wiped) { authorRemoved = false; blueprintRemoved = false; earlier = false; }
        break;
      }
    }
    await prefs.hostKeyStore()?.settled?.();
    for (const key of visit.overwritten) found.push(`${seed}/${system} visit ${at}: wrote over ${key}, which it never read`);
  }
  return found;
}

describe('random visits over the container\'s storage', () => {
  for (const system of ['ios', 'android'] as const) {
    it(`[FILE-62] loses no stored save, writes over nothing unread and brings back no removal, on ${system}`, async () => {
      const found: string[] = [];
      onlyKept.clear();
      for (let seed = 1; seed <= RUNS; seed++) found.push(...await run(seed, system));
      expect(found).toEqual([]);
      // Saves only kept and not offered fall in the cases the branch record lists.
      expect([...onlyKept.keys()].every((why) => ['storage that cannot be used', 'kept aside', 'told by Welcome back', LEFT_OUT_UNREAD, BEHIND, 'released, behind a newer second slot'].includes(why))).toBe(true);
    });
  }
});
