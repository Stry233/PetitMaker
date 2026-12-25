/**
 * A host container's storage as the app's key store (`prefs.ts:KeyStore`). The container's calls answer
 * later than the call, and the app reads a key on the calling thread, so the store is read whole as it
 * opens and kept in memory: a read answers from memory, a write changes memory at once and is sent to
 * the container, each key's writes in the order made, and `confirmed` says how the container answered.
 *
 * What the container's document leaves unsaid is taken the harder way. A call that fails may have
 * stored ("存储接口调用失败也不等于写入一定未发生"), so nothing a head may name is removed because a call failed. A call
 * may never answer, so each has a limit after which the store stops waiting, answers the write as
 * refused and sends that key no more until the call does answer, since it may still land. Only letters,
 * digits and `-` go into a key and only a JSON object into `data`, as in the document's own examples;
 * at most `CALLS_AT_ONCE` calls are under way at a time.
 *
 * A value that fits one key is one call. A longer one is cut into parts under keys of their own, each
 * read back, and its own key then holds a head naming them and the parts of the value before; those
 * are removed only once the new head was stored and read back. A reader that misses a part of the
 * newest takes the value before, and a head it cannot read at all is kept under another key when the
 * next value is stored. A key the container lists and whose text it does not give, twice, is one this
 * build cannot read: its text is asked again and kept aside before anything is stored over it, and meanwhile its saves go to
 * a second slot; where both give their saves, the stamp each save there carries says which is newer. A key the list
 * of keys did not name is asked for itself before its first write, and goes to its second slot where it
 * holds anything. A part no head names is removed only once it is older than any write can be.
 *
 * Nothing here falls back to the browser's storage: a container that cannot be read gives a store
 * that holds nothing and refuses every write (`unavailableStore`).
 */
import { UNANSWERED, answeredWithin } from '../async/answered-within';
import type { KeyStore, OpeningRead, PrefWrite } from './prefs';

/** The container's storage calls, each rejecting where the container fails or refuses it. */
export interface ContainerApi {
  /** Every key stored, null where the container names none, with the bytes used and the store's limit
   *  in bytes where it says them. */
  info(): Promise<{ keys: readonly string[] | null; usedBytes?: number; limitBytes?: number }>;
  /** The JSON text under `key`; null or '' where the key holds nothing. */
  get(key: string): Promise<string | null>;
  /** Stores `data`, JSON text, under `key`, over what it held. */
  set(key: string, data: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** The most one key holds and the most the whole store holds, in bytes, as the container documents them. */
  readonly keyBytes: number;
  readonly totalBytes: number;
  /** How long a call may go unanswered before the store stops waiting for it, in ms. */
  readonly callMs: number;
}

/** A key store over a container. */
export interface ContainerStore extends KeyStore {
  /** Whether the container, asked for `key` itself, answers that it holds nothing there; a value its
   *  list of keys left out is taken into the store instead, as read at the opening. */
  absent(key: string): Promise<boolean>;
  confirmed(keys: readonly string[]): Promise<PrefWrite>;
  settled(): Promise<boolean>;
  erase(own: (key: string) => boolean): Promise<boolean>;
  onRefusal(listener: (how: Exclude<PrefWrite, 'stored'>, key: string) => void): () => void;
}

/** The characters a value is cut at before each part's size is asked: a value up to this long, the
 *  largest saves measured among them, stays under its own key where it fits. */
const PART_CHARS = 450_000;
/** The calls under way at once, and the keys read at once as the store opens. */
const CALLS_AT_ONCE = 2;
/** How old a part no head names must be before it is removed, in ms: far longer than a write lasts,
 *  which `WRITE_MS` bounds, so no page can still be about to name it. */
const ORPHAN_MS = 24 * 3600_000;
/** How long a long value's write may take from its first part to its head, in ms; one that took
 *  longer, as on a page frozen in between, starts again under new parts. */
const WRITE_MS = 600_000;

const PART = /^petit-planet-part-([0-9a-z]+)-(\d+)-(.+)$/;
const ASIDE = /^petit-planet-aside-([0-9a-z]+)-(.+)$/;
/** The prefix of a key's second slot, which holds the saves made while the key itself has not given its text. */
const SECOND = 'petit-planet-second-';
/** `key` in letters, digits and `-` alone: every other character, and `Z`, as `Z<hex>Z`. */
const plain = (key: string): string => key.replace(/[^A-Ya-z0-9-]/g, (c) => `Z${c.charCodeAt(0).toString(16)}Z`);
const named = (name: string): string => name.replace(/Z([0-9a-f]+)Z/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
const partName = (key: string, gen: string, index: number): string => `petit-planet-part-${gen}-${index}-${plain(key)}`;
/** A token for a value's parts that begins with the time it was made, in eight characters. */
const token = (): string => Date.now().toString(36).padStart(8, '0') + Math.random().toString(36).slice(2, 8);
const madeAt = (gen: string): number => parseInt(gen.slice(0, 8), 36);

/** A key of its own under which `key`'s text is kept aside, for a store's `setItem`; the store reads it
 *  as kept aside at the next opening, and Local data removes it. */
export const asideKey = (key: string): string => `petit-planet-aside-${token()}-${plain(key)}`;

/** What a read that answered `text` says of a key: its text, or for an empty answer `gone` where this
 *  visit removed the key, since the container's list of keys may lag a removal, and anywhere else
 *  `unread`, a read that did not give what the key holds. */
const readOf = (text: string | null | undefined, removedHere: boolean): string | 'gone' | 'unread' =>
  text !== null && text !== undefined && text !== '' ? text : removedHere ? 'gone' : 'unread';

const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
const utf8 = (text: string): number => (encoder ? encoder.encode(text).length : text.length * 3);
/** The most bytes `text` can take: a container does not say whether it counts UTF-8 or two bytes a character. */
const mostBytes = (text: string): number => Math.max(utf8(text), text.length * 2);
/** The fewest bytes `text` can take under either count. */
const fewestBytes = (text: string): number => Math.min(utf8(text), text.length * 2);

/** `value` cut so that each part, as the JSON it is stored as, fits one key under either count, with
 *  room left for the key itself; a surrogate pair is never cut in two. */
function partsOf(value: string, keyBytes: number): string[] {
  const room = keyBytes - 1024;
  const fits = (part: string): boolean => mostBytes(JSON.stringify({ p: part })) <= room;
  const cut = (text: string, chars: number): string[] => {
    if (text.length <= chars && fits(text)) return [text];
    const parts: string[] = [];
    for (let at = 0; at < text.length;) {
      let end = Math.min(text.length, at + chars);
      const last = text.charCodeAt(end - 1);
      if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
      if (end <= at) end = Math.min(text.length, at + 2);
      const part = text.slice(at, end);
      if (fits(part) || part.length <= 2) parts.push(part); else parts.push(...cut(part, Math.ceil(part.length / 2)));
      at = end;
    }
    return parts;
  };
  return cut(value, PART_CHARS);
}

/** Where a long value's parts are: `parts` of them under the token `gen`, `chars` characters in all,
 *  with the save's stamp `n` where the value has a second slot beside it (`SECOND`), and `u` where the
 *  save was written while the other slot could not be read, so its stamp was set by the clock alone. */
interface Parts { parts: number; gen: string; chars: number; n?: number; u?: 1 }
/** A head: the value's parts, and those of the value before while they may still stand. */
interface Head extends Parts { was?: Parts }

const partsIn = (data: unknown): Parts | null => {
  if (!data || typeof data !== 'object') return null;
  const { parts, gen, chars, n, u } = data as Partial<Record<keyof Parts, unknown>>;
  if (!(typeof parts === 'number' && Number.isInteger(parts) && parts > 0 && typeof gen === 'string' && typeof chars === 'number')) return null;
  return { parts, gen, chars, ...(typeof n === 'number' ? { n } : {}), ...(u === 1 ? { u } : {}) };
};
/** A save's stamp: of two saves of one key, in the key and in its second slot, the larger is the newer,
 *  and a save with none is older than any with one. */
const stampOf = (data: unknown): number => {
  const n = data && typeof data === 'object' ? (data as { n?: unknown }).n : undefined;
  return typeof n === 'number' ? n : 0;
};
const parsed = (text: string | null | undefined): unknown => {
  try { return text ? JSON.parse(text) : null; } catch { return null; }
};
/** Whether two JSON values hold the same, whatever order or spacing a container gives a text back in. */
const alike = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  return Object.keys(x).length === Object.keys(y).length && Object.keys(x).every((key) => alike(x[key], y[key]));
};

const quota = (): Error => {
  if (typeof DOMException !== 'undefined') return new DOMException('The host storage is full', 'QuotaExceededError');
  return Object.assign(new Error('The host storage is full'), { name: 'QuotaExceededError' });
};

/** What the container held as it was read. */
interface Read {
  values: Map<string, string>;
  /** The parts each long value stands in. */
  forms: Map<string, Parts>;
  /** The text under each key that holds something this build cannot read; null where the container
   *  listed the key and its text could not be read. */
  unread: Map<string, string | null>;
  /** The keys whose newest value could not be read, read as the value before. */
  before: Set<string>;
  /** The second slot each key's saves go to, where its save is the newer or the key has not given its text (`SECOND`). */
  seconds: Map<string, string>;
  /** The slots that hold the older of a key's two saves, kept until the key is removed. */
  older: Set<string>;
  /** The older save of each key whose slot was written while the other could not be read (`Parts.u`). */
  behind: Map<string, string>;
  /** The newest stamp each key's saves were read with. */
  stamps: Map<string, number>;
  /** The slots whose save carries no stamp: a release before the second slot wrote it, or a save of a key with no second slot. */
  unstamped: Set<string>;
  /** The names the container listed as the store opened. */
  listed: Set<string>;
  /** Parts no head names that are older than any write. */
  aged: string[];
  limitBytes: number;
}

async function readAll(api: ContainerApi, byName: readonly string[]): Promise<Read> {
  const info = await answeredWithin(api.info(), api.callMs);
  // A container that names no keys says nothing of what it holds, unless it also says it holds nothing.
  if (!info.keys && info.usedBytes !== 0) throw new Error('the container names no keys');
  const listedNames = [...(info.keys ?? [])];
  // The keys read by name whatever the list says, with their second slots: a list may leave a key out.
  const unlisted = byName.flatMap((key) => [plain(key), plain(SECOND + key)]).filter((name) => !listedNames.includes(name));
  const names = [...listedNames, ...unlisted];
  const data = new Map<string, string>();
  /** The keys listed whose text could not be read, which hold something all the same. */
  const missed: string[] = [];
  for (let at = 0; at < names.length; at += CALLS_AT_ONCE) {
    await Promise.all(names.slice(at, at + CALLS_AT_ONCE).map(async (name) => {
      for (let tries = 0; tries < 2; tries++) {
        try {
          const text = readOf(await answeredWithin(api.get(name), api.callMs), false);
          if (text !== 'unread' && text !== 'gone') { data.set(name, text); return; }
        } catch (error) { if (error === UNANSWERED) throw error; }
      }
      // A key read by name that the list left out and that gave no text says nothing of what it holds.
      if (!unlisted.includes(name)) missed.push(name);
    }));
  }
  const whole = (key: string, where: Parts): string | null => {
    let text = '';
    for (let index = 0; index < where.parts; index++) {
      const part = (parsed(data.get(partName(key, where.gen, index))) as { p?: unknown } | null)?.p;
      if (typeof part !== 'string') return null;
      text += part;
    }
    return text.length === where.chars ? text : null;
  };
  const values = new Map<string, string>();
  const forms = new Map<string, Parts>();
  const unread = new Map<string, string | null>();
  for (const name of missed) if (!PART.test(name) && !ASIDE.test(name)) unread.set(named(name), null);
  const fellBack = new Set<string>();
  const stamps = new Map<string, number>();
  const unstamped = new Set<string>();
  /** The slots whose save was written while the other slot could not be read. */
  const blind = new Set<string>();
  /** The parts some head stands on, as `<name of the value's key>|<token>`. */
  const stood = new Set<string>();
  for (const [name, text] of data) {
    const aside = ASIDE.exec(name);
    if (aside) {
      const kept = parsed(text) as Head | null;
      // A head kept aside names the parts of the key it was read from, or, stored aside whole, its own.
      for (const where of [partsIn(kept), partsIn(kept?.was)]) if (where) stood.add(`${aside[2]}|${where.gen}`).add(`${name}|${where.gen}`);
      continue;
    }
    if (PART.test(name)) continue;
    const key = named(name);
    const held = parsed(text) as ({ v?: unknown } & Partial<Head>) | null;
    if (typeof held?.v === 'string') {
      values.set(key, held.v);
      stamps.set(key, stampOf(held));
      if (typeof held.n !== 'number') unstamped.add(key);
      if ((held as { u?: unknown }).u === 1) blind.add(key);
      continue;
    }
    const now = partsIn(held);
    const was = partsIn(held?.was);
    const newest = now ? whole(key, now) : null;
    const before = newest === null && was ? whole(key, was) : null;
    if (now && newest !== null) {
      values.set(key, newest);
      stamps.set(key, stampOf(now));
      if (now.n === undefined) unstamped.add(key);
      if (now.u === 1) blind.add(key);
      forms.set(key, now);
      stood.add(`${name}|${now.gen}`);
    } else if (was && before !== null) {
      // A part of the newest is gone: the value before still stands whole.
      fellBack.add(key);
      values.set(key, before);
      // The newest save stands in the head though a part of it is gone: its own stamp is the key's.
      stamps.set(key, Math.max(stampOf(now), stampOf(was)));
      if (now?.n === undefined && was.n === undefined) unstamped.add(key);
      if (now?.u === 1 || was.u === 1) blind.add(key);
      forms.set(key, was);
      stood.add(`${name}|${was.gen}`);
    } else {
      unread.set(key, text);
      for (const where of [now, was]) if (where) stood.add(`${name}|${where.gen}`);
    }
  }
  // A key that has not given its text stays as it is, and its second slot, which holds the saves made
  // since, is read in its stead; where both give their text, the newer save by its stamp is read.
  const seconds = new Map<string, string>();
  const older = new Set<string>();
  const behind = new Map<string, string>();
  for (const [key, value] of [...values]) {
    if (!key.startsWith(SECOND)) continue;
    const main = key.slice(SECOND.length);
    values.delete(key);
    const newest = Math.max(stamps.get(main) ?? 0, stamps.get(key) ?? 0);
    if (values.has(main) && (stamps.get(main) ?? 0) >= (stamps.get(key) ?? 0)) {
      older.add(key);
      if (blind.has(key)) behind.set(main, value);
      fellBack.delete(key);
    } else {
      if (values.has(main)) older.add(main);
      if (values.has(main) && blind.has(main)) behind.set(main, values.get(main)!);
      seconds.set(main, key);
      values.set(main, value);
      if (fellBack.delete(key)) fellBack.add(main); else fellBack.delete(main);
      if (unread.get(main) === null) unread.delete(main);
    }
    stamps.set(main, newest);
  }
  // A second slot that has not given its text may hold the newer save: the key reads as the save before
  // it where the key gave its own, else as not read.
  for (const key of unread.keys()) {
    if (!key.startsWith(SECOND)) continue;
    const main = key.slice(SECOND.length);
    if (values.has(main)) fellBack.add(main);
  }
  // A head or an aside that could not be read may name any part, so none is taken for aged then.
  const aged = missed.length > 0 ? [] : [...data.keys()].filter((name) => {
    const part = PART.exec(name);
    return part && !stood.has(`${part[3]}|${part[1]}`) && Date.now() - madeAt(part[1]!) > ORPHAN_MS;
  });
  const limit = typeof info.limitBytes === 'number' && info.limitBytes > 0 ? info.limitBytes : api.totalBytes;
  const listed = new Set([...listedNames, ...unlisted.filter((name) => data.has(name))]);
  return { values, forms, unread, before: fellBack, seconds, older, behind, stamps, unstamped, listed, aged, limitBytes: limit };
}

/**
 * Reads the container and answers the store over it. Rejects where the container cannot be read, after
 * asking once more: a read that failed is not an empty store, and nothing is written over what it holds.
 * `byName` are the keys read by name whatever the list says, whose reading at the opening the player is told;
 * `released` the keys whose save with no stamp, as a release before the second slot wrote it, a removal keeps.
 */
export async function openContainerStore(api: ContainerApi, byName: readonly string[] = [], released: readonly string[] = []): Promise<ContainerStore> {
  let read: Read;
  try { read = await readAll(api, byName); } catch { read = await readAll(api, byName); }
  const mirror = read.values;
  const forms = read.forms;
  const unread = read.unread;
  const limitBytes = read.limitBytes;
  const seconds = read.seconds;
  /** Where a key's value is stored: its second slot where it has one, else the key itself. */
  const slotOf = (key: string): string => seconds.get(key) ?? key;
  /** The keys the container holds something under, each where it is stored. */
  const held = new Set<string>([...[...mirror.keys()].map(slotOf), ...unread.keys(), ...read.older]);
  /** The newest stamp each key with a second slot was saved with, which its next save goes past. */
  const stamps = read.stamps;
  /** The keys the opening did not read that answered, asked for themselves, that they hold nothing. */
  const checked = new Set<string>();
  /** Every name this visit knows the container may hold, listed or not, for Local data. */
  const known = new Set<string>(read.listed);
  /** The names some list of this visit held, or a read gave text for, and the visit did not remove since:
   *  a read that gives no text never makes one of them absent ("读取失败…不代表没有历史数据"). */
  const listed = new Set<string>(read.listed);
  /** The container's list of keys, whose every name is known from then on. */
  const listKeys = async (): Promise<Awaited<ReturnType<ContainerApi['info']>>> => {
    const info = await call(() => api.info());
    for (const name of info.keys ?? []) { known.add(name); if (!removedHere.has(name)) listed.add(name); }
    return info;
  };
  /** The slots that hold a save with no stamp (`Read.unstamped`). */
  const unstamped = read.unstamped;
  /** The keys this visit removed, whose empty reads say they are gone. */
  const removedHere = new Set<string>();
  /** How each key that could not be read whole was read as the store opened, for what the player is told. */
  const opened = new Map<string, OpeningRead>([
    ...[...unread.keys()].map((key) => [key.startsWith(SECOND) ? key.slice(SECOND.length) : key, 'unread'] as const),
    ...[...read.before].map((key) => [key, 'before'] as const),
  ]);
  /** How the newest write of each key ended where the container did not take it. */
  const ended = new Map<string, Exclude<PrefWrite, 'stored'>>();
  /** The keys whose answer somebody asked for (`confirmed`), who then tells of it. */
  const asked = new Set<string>();
  const listeners = new Set<(how: Exclude<PrefWrite, 'stored'>, key: string) => void>();
  /** The value of each key whose refusal the listeners were told of, so that sending it again tells nothing more. */
  const told = new Map<string, string | undefined>();
  const owed = new Set<string>();
  /** Each key's writes, one after another. */
  const chains = new Map<string, Promise<void>>();
  /** The keys a call for which went unanswered and may still land: none is sent until it has answered. */
  const inDoubt = new Set<string>();
  /** A call went unanswered: what is already owed is answered as refused at once, until something new is asked. */
  let stalled = false;
  let order: string[] = [...mirror.keys()];

  let free = CALLS_AT_ONCE;
  const waiting: (() => void)[] = [];
  const release = (): void => {
    const next = waiting.shift();
    if (next) next(); else free++;
  };
  /** One call to the container, among at most `CALLS_AT_ONCE`, waited for up to the limit. A call for
   *  `doubt`'s own key that went unanswered keeps that key from being sent until it answers. */
  const call = async <T,>(work: () => Promise<T>, doubt?: string): Promise<T> => {
    if (free > 0) free--; else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      const under = work();
      try { return await answeredWithin(under, api.callMs); } catch (error) {
        if (error === UNANSWERED) {
          stalled = true;
          if (doubt !== undefined) {
            inDoubt.add(doubt);
            // The container answers again: the key that waited is sent, with what else was owed since.
            const answered = (): void => {
              inDoubt.delete(doubt);
              stalled = false;
              if (ended.has(doubt)) owe(doubt);
            };
            under.then(answered, answered);
          }
        }
        throw error;
      }
    } finally { release(); }
  };
  /** Stores `data` under `name` and reads it back; rejects unless the container holds it. */
  const put = async (name: string, data: string, doubt?: string): Promise<void> => {
    known.add(name);
    removedHere.delete(name);
    await call(() => api.set(name, data), doubt);
    if (!alike(parsed(await call(() => api.get(name))), parsed(data))) throw new Error('the container gave back another text');
  };
  /**
   * What the container holds under `name`, asked for that key itself: its text; `absent` where it gives
   * none and the list of keys does not hold it; `unread` where the list holds it and it gives no text.
   * The list is asked again for every read that gives no text, since the list the store opened with may
   * have left the key out. Rejects with `UNANSWERED` where a call goes unanswered.
   */
  const presence = async (name: string): Promise<{ text: string } | 'absent' | 'unread'> => {
    let text: string | null | undefined;
    try { text = await call(() => api.get(name)); } catch (error) {
      if (error === UNANSWERED) throw error;
    }
    if (text) { known.add(name); if (!removedHere.has(name)) listed.add(name); return { text }; }
    if (listed.has(name)) return 'unread';
    try {
      const info = await listKeys();
      if (!(info.keys ? !info.keys.includes(name) : info.usedBytes === 0)) return 'unread';
      return 'absent';
    } catch (error) {
      if (error === UNANSWERED) throw error;
      return 'unread';
    }
  };
  /** Whether the container holds nothing under `name`, asked of it. */
  const gone = async (name: string): Promise<boolean> => {
    try { return (await presence(name)) === 'absent'; } catch { return false; }
  };
  const take = async (name: string, doubt?: string): Promise<void> => {
    removedHere.add(name);
    // A key the list held stays listed until a removal is answered done, so a list that leaves it out after a failed removal is not taken for its absence.
    try { await call(() => api.remove(name), doubt); listed.delete(name); } catch (error) { if (error === UNANSWERED) throw error; }
    if (!(await gone(name))) throw new Error('the container still holds the key');
  };
  /** Removes a key the app no longer stands on, whatever the answer; one the container answers done is no longer taken as listed. */
  const discard = (name: string): Promise<void> => call(() => api.remove(name)).then(() => { listed.delete(name); }, () => undefined);
  /** Removes the parts of a value the container no longer stands on; one that stays is removed once it has aged. */
  const drop = async (key: string, where: Parts): Promise<void> => {
    for (let index = 0; index < where.parts; index++) await discard(partName(key, where.gen, index));
  };

  /** Why the container did not take a write that needs `bytes` more: full where its own count leaves no room. */
  const refusal = async (bytes: number): Promise<Exclude<PrefWrite, 'stored'>> => {
    try {
      const info = await listKeys();
      const limit = typeof info.limitBytes === 'number' && info.limitBytes > 0 ? info.limitBytes : limitBytes;
      return typeof info.usedBytes === 'number' && info.usedBytes + bytes > limit ? 'full' : 'refused';
    } catch { return 'refused'; }
  };

  /** The fewest bytes each value takes with its key, their sum, and what the container was last known to hold of each. */
  const costOf = (key: string, value: string): number => fewestBytes(plain(key)) + fewestBytes(JSON.stringify({ v: value }));
  const costs = new Map<string, number>([...mirror].map(([key, value]) => [key, costOf(key, value)]));
  const taken = new Map<string, number>(costs);
  let total = [...costs.values()].reduce((sum, bytes) => sum + bytes, 0);

  /** Sends what memory holds under `key` now, so several writes owed for one key send the newest once. */
  const send = async (key: string): Promise<void> => {
    owed.delete(key);
    const value = mirror.get(key);
    let at = slotOf(key);
    let grows = 0;
    /** The parts this write stored under its own token, while no head naming them was handed over. */
    let unnamed: string[] = [];
    try {
      if (stalled || inDoubt.has(key)) throw UNANSWERED;
      // The slot the write goes to is settled again each time it turns to the second slot, which may itself not have been read.
      for (let turned = true; turned;) {
        turned = false;
        while (unread.has(at)) {
          // What this build cannot read is kept under a key of its own before anything is stored over it;
          // a key that has not once given its text is asked again, and stays as it is while it gives none.
          const kept = unread.get(at);
          const found = kept === null || kept === undefined ? await presence(plain(at)) : { text: kept };
          if (found !== 'unread') {
            if (found !== 'absent') await put(asideKey(at), found.text);
            unread.delete(at);
            break;
          }
          // A removal is not done while the key gives no text; a key read by name turns to its second slot, as for a save.
          if (at !== key || seconds.has(key) || (value === undefined && !byName.includes(key))) throw new Error('the container has not given the text it holds');
          at = SECOND + key;
          seconds.set(key, at);
        }
        // A key the opening did not read may hold a value the list of keys left out: it is asked for once
        // before the first write, and its saves go to the second slot where it answers anything but nothing.
        while (value !== undefined && !held.has(at) && !checked.has(at) && !removedHere.has(plain(at))) {
          if ((await presence(plain(at))) === 'absent') { checked.add(at); break; }
          if (at !== key || seconds.has(key)) throw new Error('the container holds a value the opening did not read');
          unread.set(key, null);
          at = SECOND + key;
          seconds.set(key, at);
          turned = true;
          break;
        }
      }
      const name = plain(at);
      const before = forms.get(at);
      /** The key's other slot: its second where the save goes to the key, else the key itself. */
      const other = at === key ? SECOND + key : key;
      // Where the key has a second slot, or is read by name, whose second slot the list may leave out, the
      // save carries a stamp past every one read or written, so the next opening reads the newer of the two.
      const stamp = at !== key || held.has(other) || unread.has(other) || byName.includes(key) ? Math.max(Date.now(), (stamps.get(key) ?? 0) + 1) : undefined;
      // Where the other slot was not read, its stamp is unknown and the clock alone sets this one, which may be behind;
      // so too for a key read by name whose other slot the opening did not find, which a list may have left out.
      const mark = unread.has(other) || (byName.includes(key) && !held.has(other) && !checked.has(other)) ? { u: 1 as const } : {};
      if (value === undefined) {
        if (held.has(at)) await take(name, key);
        held.delete(at);
        forms.delete(at);
        taken.delete(key);
        // The save in the other slot goes too, so no earlier value comes back. One the opening did not read,
        // or that the list of keys left out, is asked for and goes once it gives its text, and while it gives
        // none the removal is not done; a key read by name keeps it, as the player was told how it read.
        // A save with no stamp of a key in `released` was written by a release before the second slot: it is
        // kept, never removed here; of any other key it goes with the rest, as the player removed that value.
        const unknown = held.has(other) ? unread.has(other) : !checked.has(other) && !removedHere.has(plain(other));
        if (unknown && !byName.includes(key)) {
          const found = await presence(plain(other));
          if (found === 'unread') throw new Error('the container has not given the text it holds');
          unread.delete(other);
          if (found === 'absent') { held.delete(other); checked.add(other); } else {
            held.add(other);
            if (stampOf(parsed(found.text)) === 0) unstamped.add(other);
            else { const where = partsIn(parsed(found.text)); if (where) forms.set(other, where); }
          }
        }
        if (held.has(other) && !unread.has(other) && !(unstamped.has(other) && released.includes(key))) {
          await take(plain(other), key);
          held.delete(other);
          const was = forms.get(other);
          forms.delete(other);
          if (was) await drop(other, was);
        }
      } else {
        // From the first call the container may hold the value whatever it answers, so a removal asks it.
        held.add(at);
        const parts = partsOf(value, api.keyBytes);
        if (parts.length === 1) {
          grows = Math.max(0, costOf(key, value) - (taken.get(key) ?? 0));
          await put(name, JSON.stringify(stamp === undefined ? { v: value } : { v: value, n: stamp, ...mark }), key);
          forms.delete(at);
        } else {
          grows = costOf(key, value);
          const started = Date.now();
          const where: Parts = { parts: parts.length, gen: token(), chars: value.length, ...(stamp === undefined ? {} : { n: stamp, ...mark }) };
          for (const [index, part] of parts.entries()) {
            unnamed.push(partName(at, where.gen, index));
            await put(unnamed[index]!, JSON.stringify({ p: part }));
          }
          if (Date.now() - started > WRITE_MS) throw new Error('the parts are too old to be named');
          // From here the container may hold the head whatever it answers, so its parts stay.
          unnamed = [];
          await put(name, JSON.stringify({ ...where, ...(before ? { was: before } : {}) } satisfies Head), key);
          forms.set(at, where);
        }
        held.add(at);
        taken.set(key, costOf(key, value));
        if (stamp !== undefined) stamps.set(key, stamp);
      }
      ended.delete(key);
      told.delete(key);
      // The new value was stored and read back: the parts of the one before stand for nothing now.
      if (before && forms.get(at) !== before) await drop(at, before);
    } catch (error) {
      // No head was handed over for these parts and their token is this write's own, so nothing can name
      // them: they are taken back, or each retry would leave more of them in a store with little room.
      for (const part of unnamed) await discard(part);
      const how = value === undefined || error === UNANSWERED ? 'refused' : await refusal(grows);
      ended.set(key, how);
      if (!asked.has(key) && !(told.has(key) && told.get(key) === value)) {
        told.set(key, value);
        for (const listener of listeners) listener(how, key);
      }
    }
  };
  /** How many writes were issued, for whoever waits for all of them. */
  let issued = 0;
  function owe(key: string): void {
    if (owed.has(key)) return;
    owed.add(key);
    issued++;
    chains.set(key, (chains.get(key) ?? Promise.resolve()).then(() => send(key)));
  }
  /** Sends again each key whose last write the container did not take, once. */
  const retry = (): void => {
    stalled = false;
    for (const key of [...ended.keys()]) owe(key);
  };
  /** Resolves once every write issued so far has ended. */
  const idle = async (): Promise<void> => {
    for (let seen = -1; seen !== issued;) {
      seen = issued;
      await Promise.all([...chains.values()]);
    }
  };
  // Parts older than any write that no head names are removed, behind everything else.
  const tidy = Promise.resolve().then(async () => { for (const name of read.aged) await discard(name); });

  return {
    get length() { return order.length; },
    key: (index) => order[index] ?? null,
    getItem: (key) => mirror.get(key) ?? null,
    setItem(key, value) {
      const cost = costOf(key, value);
      const next = total - (costs.get(key) ?? 0) + cost;
      if (next > limitBytes) throw quota();
      if (!mirror.has(key)) order.push(key);
      mirror.set(key, value);
      costs.set(key, cost);
      total = next;
      retry();
      owe(key);
    },
    removeItem(key) {
      // A key whose second slot holds something, read or not, is removed there too.
      if (!mirror.has(key) && !held.has(key) && !held.has(SECOND + key) && !ended.has(key)) return;
      mirror.delete(key);
      total -= costs.get(key) ?? 0;
      costs.delete(key);
      order = order.filter((other) => other !== key);
      stalled = false;
      owe(key);
    },
    // The list of keys may leave out a key the container holds: asked for itself, a key answers.
    async absent(key) {
      if (mirror.has(key) || unread.has(key) || held.has(key)) return false;
      let found: Awaited<ReturnType<typeof presence>>;
      try { found = await presence(plain(key)); } catch { return false; }
      if (found === 'absent') return true;
      if (found === 'unread') { unread.set(key, null); return false; }
      const text = found.text;
      const kept = parsed(text) as { v?: unknown } | null;
      if (typeof kept?.v === 'string') {
        mirror.set(key, kept.v);
        order.push(key);
        const cost = costOf(key, kept.v);
        costs.set(key, cost);
        taken.set(key, cost);
        total += cost;
      } else unread.set(key, text);
      held.add(key);
      return false;
    },
    readAtOpening: (key) => opened.get(key) ?? null,
    unreadAtOpening: () => [...opened].filter(([, how]) => how === 'unread').map(([key]) => key),
    behindAtOpening: (key) => read.behind.get(key) ?? null,
    confirmed(keys) {
      for (const key of keys) asked.add(key);
      return Promise.all(keys.map((key) => chains.get(key))).then(() => {
        const how = keys.map((key) => ended.get(key));
        return how.includes('full') ? 'full' : how.includes('refused') ? 'refused' : 'stored';
      });
    },
    // Asking sends once more what the container did not take, so a removal that failed can be finished by asking again.
    async settled() {
      retry();
      await idle();
      await tidy;
      return ended.size === 0;
    },
    // Everything of the app's the container holds, read or not: its keys, the parts and what was kept aside.
    async erase(own) {
      stalled = false;
      await idle();
      try {
        const ours = (name: string): boolean => PART.test(name) || ASIDE.test(name) || own(named(name));
        const info = await listKeys();
        if (!info.keys && info.usedBytes !== 0) return false;
        // The keys this visit found by asking for them, which the list may leave out, go too.
        const outside = [...known].filter((name) => ours(name) && !(info.keys ?? []).includes(name));
        /** The keys whose removal failed, or that the list may leave out, each asked for itself after. */
        const doubtful = new Set(outside);
        for (const name of [...(info.keys ?? []).filter(ours), ...outside]) {
          removedHere.add(name);
          await call(() => api.remove(name)).then(() => { listed.delete(name); }, (error) => {
            if (error === UNANSWERED) throw error;
            doubtful.add(name);
          });
        }
        const after = await listKeys();
        const left = after.keys ? after.keys.filter(ours).length : after.usedBytes === 0 ? 0 : 1;
        if (left > 0) return false;
        for (const name of doubtful) if (!(await gone(name))) return false;
        mirror.clear(); forms.clear(); unread.clear(); held.clear(); ended.clear(); costs.clear(); taken.clear(); seconds.clear();
        checked.clear(); stamps.clear(); opened.clear(); known.clear(); listed.clear(); unstamped.clear(); read.behind.clear();
        order = [];
        total = 0;
        return true;
      } catch { return false; }
    },
    onRefusal(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/** The store of a page whose container's storage cannot be used: it holds nothing, cannot be read,
 *  which the app tells from an empty store (`prefs.ts:prefStorageAvailable`), refuses every write and
 *  can erase nothing, since what the container holds is out of its reach. */
export function unavailableStore(): KeyStore {
  const refuse = (): never => { throw new Error('The host storage is unavailable'); };
  return {
    get length(): number { return refuse(); },
    key: refuse,
    getItem: refuse,
    setItem: refuse,
    removeItem: () => undefined,
    confirmed: () => Promise.resolve('refused'),
    settled: () => Promise.resolve(true),
    erase: () => Promise.resolve(false),
  };
}
