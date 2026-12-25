/**
 * The one carry-over of what an earlier build of a host's package kept in the browser's storage into
 * the host's own: the keys under the app's prefixes and the blueprint library's records. The host's
 * storage is the authority: a key it already holds is never written over by the browser's copy, so a
 * carry-over that stopped halfway goes on at the next opening without touching what was changed since.
 * Each key is carried once: a fingerprint of each carried value is kept in the host's storage, and a
 * browser copy equal to it is removed and never carried again, so a value the player changes or removes
 * later stays as the player left it. The mark says `started` as soon as an earlier package's keys are
 * found, and `carried` once everything the browser held could be read and the host's storage stored
 * and gave back every carried key; then the browser's copy is removed
 * where the host's storage holds it as the browser held it: a value the two hold differently stays in
 * the browser, unread. With the mark at `cleaned` the browser's storage is not read again.
 */
import { BLUEPRINT_KEY_PREFIX, deleteBrowserBlueprints, deleteBrowserRecords, leaveInBrowser, readBrowserBlueprints } from './blueprint-db';
import { UNANSWERED, answeredWithin } from '../async/answered-within';
import { fnv1a32 } from '../../core/base/hash';
import { asideKey, type ContainerStore } from './container-store';
import { PREFS, readBrowserKept, removeBrowserCarried, removeBrowserKept, type CarryMark } from './prefs';

/** The key that says how far the carry-over came (`prefs.ts:CARRY_MARKS`). */
const CARRIED_KEY = PREFS.carried.key;
/** How long the browser's database may take to answer, in ms: an open that never answers is known in
 *  the field, and the tool starts without the records then. */
const DATABASE_MS = 4000;

/** How many blueprints of the earlier build the host's storage does not hold after this opening's
 *  carry-over, for whoever tells the player; 0 where all were carried or none was there. */
let shortOf = 0;
export const blueprintsNotCarried = (): number => shortOf;
/** Whether this opening's carry-over could not read what the earlier build kept, so part of it is
 *  missing from the visit and read again at the next opening; for whoever tells the player. */
let unreadEarlier = false;
export const earlierDataUnread = (): boolean => unreadEarlier;

const mark = async (store: ContainerStore, value: CarryMark): Promise<boolean> => {
  try { store.setItem(CARRIED_KEY, value); } catch { return false; }
  return (await store.confirmed([CARRIED_KEY])) === 'stored';
};

/** The key of the fingerprints of what was carried (`prefs.ts:PREFS.carriedSums`). */
const SUMS_KEY = PREFS.carriedSums.key;
/** A fingerprint of `text`: two FNV-1a hashes of it and its length. */
const sumOf = (text: string): string => `${fnv1a32(text).toString(36)}.${fnv1a32(text, 0x050c5d1f).toString(36)}.${text.length.toString(36)}`;
/** The fingerprints of what was carried, by key, as the store holds them; empty where it holds none. */
const sumsIn = (store: ContainerStore): Record<string, string> => {
  try {
    const data: unknown = JSON.parse(store.getItem(SUMS_KEY) ?? '{}');
    return data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, string> : {};
  } catch { return {}; }
};

/** Whether the store holds the fingerprints as the container does, asked for by name where the list the
 *  store opened with left the record out: a record the container does not give is never taken for none. */
async function sumsKnown(store: ContainerStore): Promise<boolean> {
  if (store.getItem(SUMS_KEY) !== null) return true;
  if (store.readAtOpening?.(SUMS_KEY)) return false;
  return (await store.absent(SUMS_KEY)) || store.getItem(SUMS_KEY) !== null;
}

/** The key set where the browser's database did not answer in time (`prefs.ts:PREFS.carryUnanswered`). */
const UNANSWERED_KEY = PREFS.carryUnanswered.key;
/** Whether this opening went without the browser's database because an earlier one waited for it in vain. */
let unansweredBefore = false;

/** The blueprint records the browser's database holds, each as the key and text the host's storage
 *  keeps it under; null where the database cannot be read in time or a record cannot be written as JSON.
 *  A database that once did not answer in time is not waited for again: it is asked without waiting,
 *  and waited for again at the opening after it answered. That is recorded only where an earlier
 *  package is `known`, so a page with none records nothing. */
async function browserRecords(store: ContainerStore, known: boolean): Promise<Entry[] | null> {
  if (store.getItem(UNANSWERED_KEY) !== null) {
    unansweredBefore = true;
    readBrowserBlueprints().then(() => { try { store.removeItem(UNANSWERED_KEY); } catch { /* asked again next time */ } }, () => undefined);
    return null;
  }
  try {
    const found: Entry[] = [];
    for (const [id, value] of await answeredWithin(readBrowserBlueprints(), DATABASE_MS)) {
      const text: unknown = JSON.stringify(value);
      if (typeof text !== 'string') return null;
      found.push({ key: BLUEPRINT_KEY_PREFIX + id, text });
    }
    return found;
  } catch (error) {
    if (error === UNANSWERED && known) { try { store.setItem(UNANSWERED_KEY, 'unanswered'); } catch { /* waited for again next time */ } }
    return null;
  }
}

/** A key of the browser's copy and the text it holds there. */
interface Entry { key: string; text: string }

/**
 * Removes from the browser each of `entries` the host's storage holds alike or that equals what was
 * carried (`sums`), which the player may have changed or removed since, and each the host's storage
 * holds otherwise once the browser's text is kept aside there (`container-store.ts:asideKey`); and says
 * whether every entry went. A key whose value in the host's storage the opening could not read whole
 * keeps its browser copy, and so does a value neither carried nor held.
 */
async function drain(store: ContainerStore, entries: readonly Entry[], sums: Record<string, string>): Promise<boolean> {
  const going: Entry[] = [];
  const asides: { entry: Entry; key: string }[] = [];
  for (const entry of entries) {
    if (store.readAtOpening?.(entry.key)) continue;
    const held = store.getItem(entry.key);
    if (sums[entry.key] === sumOf(entry.text)) going.push(entry);
    // A value written this visit counts as held only once the container confirmed it; until then the browser keeps it.
    else if (held === entry.text) { if ((await store.confirmed([entry.key])) === 'stored') going.push(entry); }
    else if (held !== null) {
      try {
        const key = asideKey(entry.key);
        store.setItem(key, entry.text);
        asides.push({ entry, key });
      } catch { /* no room: the browser keeps it */ }
    }
  }
  for (const { entry, key } of asides) if ((await store.confirmed([key])) === 'stored') going.push(entry);
  removeBrowserCarried(going.filter(({ key }) => !key.startsWith(BLUEPRINT_KEY_PREFIX)));
  const ids = going.filter(({ key }) => key.startsWith(BLUEPRINT_KEY_PREFIX)).map(({ key }) => key.slice(BLUEPRINT_KEY_PREFIX.length));
  if (ids.length > 0) {
    try { await answeredWithin(deleteBrowserRecords(ids), DATABASE_MS); } catch { return false; }
    leaveInBrowser(leftRecords.filter(([id]) => !ids.includes(id)));
  }
  return going.length === entries.length;
}

/** The records read from the browser's database at this opening, while they stand there. */
let leftRecords: (readonly [string, unknown])[] = [];
const leave = (records: Entry[] | null): void => {
  leftRecords = (records ?? []).map(({ key, text }) => [key.slice(BLUEPRINT_KEY_PREFIX.length), JSON.parse(text) as unknown] as const);
  leaveInBrowser(leftRecords);
};

/** Carries the browser's copy into `store`, called before `store` becomes the page's. An earlier
 *  package is known by the app's keys in the browser's storage, by records of a database the browser
 *  already holds where that storage cannot be read, and then by the mark `started`: where none shows
 *  one, nothing is carried, made or told. Whatever could be read is carried, so the visit shows it, and
 *  a blueprint the host's storage did not take is shown from the browser's database. The browser's copy
 *  of a value goes only once the mark stands and the host's storage holds that value or keeps the
 *  browser's text aside; the carry-over ends only once nothing of the browser's copy is left. */
export async function carryOver(store: ContainerStore): Promise<void> {
  shortOf = 0;
  unreadEarlier = false;
  unansweredBefore = false;
  leave(null);
  const state = store.getItem(CARRIED_KEY);
  if (state === 'cleaned') return;
  const kept = readBrowserKept();
  if (state !== 'carried') {
    let records: Entry[] | null | undefined;
    if (state !== 'started' && !kept?.length) {
      if (kept !== null) return;
      // The browser's storage cannot be read: a database the browser holds still shows an earlier package.
      records = await browserRecords(store, false);
      if (!records?.length) return;
    }
    // Without the mark a later opening may not know of the earlier package once its keys went, so none goes before it stands.
    const marked = state === 'started' || (await mark(store, 'started'));
    records ??= await browserRecords(store, true);
    leave(records);
    // Only a read that failed is told; a browser storage that cannot be read at all says nothing of what it holds.
    unreadEarlier = records === null && !unansweredBefore;
    const entries = [...(kept ?? []), ...(records ?? [])].filter(({ key }) => key !== CARRIED_KEY && key !== UNANSWERED_KEY && key !== SUMS_KEY);
    // Without the record of what was carried, a value the player removed could be carried in again.
    if (!(await sumsKnown(store))) { unreadEarlier = true; return; }
    const sums = sumsIn(store);
    let whole = kept !== null && records !== null;
    // A key once carried is never carried again, one whose value in the host's storage could not be read
    // whole is not written over, and one the list of keys left out is asked for itself first.
    const candidates = entries.filter(({ key }) => store.getItem(key) === null && !store.readAtOpening?.(key) && !(key in sums));
    const asked = await Promise.all(candidates.map(({ key }) => store.absent(key)));
    const carried: Entry[] = [];
    for (const [index, { key, text }] of candidates.entries()) {
      if (!asked[index]) {
        if (store.getItem(key) === null) whole = false;
        continue;
      }
      try {
        store.setItem(key, text);
        carried.push({ key, text });
      } catch {
        whole = false;
        if (key.startsWith(BLUEPRINT_KEY_PREFIX)) shortOf++;
      }
    }
    const stored = (await store.confirmed(carried.map(({ key }) => key))) === 'stored';
    const taken = stored ? carried : [];
    // What the store did not take is asked key by key, for the count the player is told.
    if (!stored) {
      for (const entry of carried) {
        if ((await store.confirmed([entry.key])) === 'stored') taken.push(entry);
        else if (entry.key.startsWith(BLUEPRINT_KEY_PREFIX)) shortOf++;
      }
    }
    // What was carried is recorded once the host's storage holds it, never before, so a record never names a value it lacks.
    let summed = true;
    if (taken.length > 0) {
      const next = { ...sums, ...Object.fromEntries(taken.map(({ key, text }) => [key, sumOf(text)])) };
      try { store.setItem(SUMS_KEY, JSON.stringify(next)); } catch { /* no room for the record: the carry-over is not done */ }
      summed = store.getItem(SUMS_KEY) === JSON.stringify(next) && (await store.confirmed([SUMS_KEY])) === 'stored';
      if (summed) Object.assign(sums, next);
    }
    if (!marked) {
      // The mark is sent again with the next writes; once it stands, the browser's copy of what is held goes.
      void store.settled().then(async () => { if (store.getItem(CARRIED_KEY) === 'started' && (await store.confirmed([CARRIED_KEY])) === 'stored') await drain(store, entries, sumsIn(store)); });
      return;
    }
    if (!(await drain(store, entries, sums)) || !stored || !whole || !summed) return;
    if (!(await mark(store, 'carried'))) return;
  }
  const records = await browserRecords(store, true);
  const left = readBrowserKept();
  if (records === null || left === null) return;
  leave(records);
  // The carry-over ends only once nothing of the browser's copy is left, the database included.
  if (!(await sumsKnown(store))) return;
  if (!(await drain(store, [...left, ...records].filter(({ key }) => key !== SUMS_KEY), sumsIn(store)))) return;
  // The tab's own keys an earlier package left in the session's storage hold nothing to carry.
  removeBrowserKept(() => false);
  if ((await deleteBrowserBlueprints()) !== 'deleted') return;
  leave(null);
  await mark(store, 'cleaned');
}
