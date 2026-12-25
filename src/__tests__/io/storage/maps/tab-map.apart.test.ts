/**
 * A map whose newest save the browser refuses to store, opened as a separate map by copying that
 * save (`TabMap.apart`): whatever other tabs do meanwhile, a page that dies, a database copy of the
 * journal that will not let an entry go, the newest save is never lost; and a tab never opens a
 * map whose journal it could not take in for want of a reachable store.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTabMap, type TabMap, type TabPorts } from '../../../../io/storage/maps/tab-map';
import { createMapLibrary, type MapLibrary } from '../../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapWrite } from '../../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../../io/storage/maps/map-facts';
import { readStoredSave } from '../../../../io/storage/stored-save';
import { storedSave, workingMap } from '../../../_support/stored-maps';
import { tabWorld, type WorldTab } from '../../../_support/tab-world';

const edited = (n: number): [string, ReturnType<typeof mapFacts>] => {
  const state = workingMap('Harbour');
  state.notes = { title: 'Harbour', description: `edit ${n}` };
  return [storedSave(state), mapFacts(state)];
};
const editOf = (save: string | null | undefined): number | undefined => {
  const told = save ? readStoredSave(save)?.state.notes?.description : undefined;
  return told === undefined ? undefined : Number(told.slice('edit '.length));
};

/** How the journal's database copy and the store behave for a page: a `set` waits on `gate` where
 *  it gives one; `setRefused` and `removeRefused` say whether it refuses now, `allFails` whether it
 *  cannot be read; `entriesFail` whether the store cannot be listed, `claimFails` whether a claim of
 *  map `id` does not reach it. */
interface Deep {
  gate?: () => Promise<void> | null; setRefused?: () => boolean; removeRefused?: () => boolean; allFails?: () => boolean;
  entriesFail?: () => boolean; claimFails?: (id: string) => boolean; claimRejects?: (id: string) => boolean;
  /** The database's copy lets an entry go at once rather than a task later. */
  fastRemove?: boolean;
  /** Runs as the page first keeps a value with a map, before the store hears it. */
  beforeKeep?: () => void;
  /** Whether the store refuses what the page keeps with a map now; `keepHangs` whether it never answers. */
  keepRefused?: () => boolean; keepHangs?: () => boolean;
}

afterEach(() => vi.useRealTimers());

function setup(deepOf: Deep = {}) {
  vi.useFakeTimers();
  let refusing: Exclude<MapWrite, 'stored'> | null = null;
  /** The maps the store refuses while it refuses; null for every map. */
  let only: ReadonlySet<string> | null = null;
  const backend = memoryMapBackend((id) => (refusing && (!only || only.has(id)) ? refusing : null));
  const world = tabWorld({ tasks: true });
  const deep = new Map<string, string>();
  const task = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });
  const open = (never = false, how: Deep = deepOf): { page: WorldTab; maps: MapLibrary; tab: TabMap } => {
    const page = world.open();
    const ports: TabPorts = {
      ...page.ports,
      deepJournal: {
        set: async (key, text) => {
          const gate = how.gate?.();
          if (gate) await gate;
          await task();
          if (how.setRefused?.()) return false;
          deep.set(key, text);
          return true;
        },
        remove: async (key) => {
          if (!how.fastRemove) await task();
          if (how.removeRefused?.()) return false;
          deep.delete(key);
          return true;
        },
        all: async () => {
          await task();
          if (how.allFails?.()) throw new Error('the database cannot be read');
          return [...deep].map(([key, text]) => ({ key, text }));
        },
      },
    };
    const maps = createMapLibrary({
      ...backend,
      entries: () => (how.entriesFail?.() ? Promise.reject(new Error('the store cannot be read')) : backend.entries()),
      claim: (id) => (how.claimRejects?.(id) ? Promise.reject(new Error('the store cannot be reached'))
        : how.claimFails?.(id) ? Promise.resolve('unavailable' as const) : backend.claim(id)),
      put: (...args) => (never ? new Promise<never>(() => {}) : putsRefused ? 'full' : backend.put(...args)),
      setAttachment: (...args) => {
        const before = how.beforeKeep;
        how = { ...how, beforeKeep: undefined };
        before?.();
        if (how.keepHangs?.()) return new Promise<never>(() => {});
        return how.keepRefused?.() ? 'refused' : backend.setAttachment(...args);
      },
    });
    return { page, maps, tab: createTabMap(maps, ports) };
  };
  const rest = async (): Promise<void> => { for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(0); };
  const drive = async <T,>(work: Promise<T>): Promise<T> => {
    let done = false;
    void work.then(() => { done = true; }, () => { done = true; });
    for (let i = 0; i < 400 && !done; i++) await vi.advanceTimersByTimeAsync(10);
    return work;
  };
  const records = async (): Promise<(number | undefined)[]> => Promise.all((await backend.entries()).map(async ([each]) => editOf(await backend.save(each))));
  /** A map stored at edit 0 whose page held it, hid with edit 1 the database never stored, and closed. */
  const seed = async (): Promise<string> => {
    const first = open();
    const { id } = await first.maps.create(...edited(0));
    first.page.close();
    const page = open(true);
    await drive(page.tab.start(null, true));
    expect(await drive(page.tab.reserve(id))).toBe('reserved');
    await drive(page.maps.read(id));
    expect(await drive(page.tab.bind(id))).toBe('bound');
    void page.tab.write(...edited(1), { immediate: true, worthy: true });
    await rest();
    page.page.close();
    return id;
  };
  /** The browser stores again and a tab starts: what the records hold then. */
  const finish = async (): Promise<(number | undefined)[]> => {
    world.fill(false);
    refusing = null;
    only = null;
    await drive(open(false, {}).tab.start());
    await rest();
    return records();
  };
  /** Whether the store refuses every save for want of room while it takes claims. */
  let putsRefused = false;
  const refuse = (how: typeof refusing, ids: readonly string[] | null = null): void => {
    refusing = how;
    only = ids && new Set(ids);
  };
  return { world, deep, open, rest, drive, seed, finish, records, refuse,
    refusing: () => refusing, refusePuts: (refused: boolean): void => { putsRefused = refused; } };
}

describe('a map whose newest save the browser refuses to store, opened as a separate map', () => {
  it('[FILE-51] keeps the newest save where another tab takes the map while the copy is being made', async () => {
    let release = (): void => {};
    let gated = false;
    const env = setup({ gate: () => (gated ? new Promise<void>((resolve) => { release = resolve; }) : null) });
    const id = await env.seed();
    env.refuse('refused');
    const copying = env.open();
    await env.drive(copying.tab.start(null, true));
    expect(await env.drive(copying.tab.reserve(id))).toBe('unready');
    gated = true;
    const apart = copying.tab.apart(id);
    await env.rest();
    gated = false;
    const other = env.open(false, {});
    await env.drive(other.tab.start(null, true));
    await env.drive(other.tab.takeToOpen(id));
    release();
    await env.drive(apart);
    other.page.close();
    copying.page.close();
    expect(await env.finish()).toContain(1);
  });

  it('[FILE-51] keeps the newest save where the journal\'s database copy will not let entries go while the browser refuses to store', async () => {
    let env!: ReturnType<typeof setup>;
    env = setup({ setRefused: () => env.refusing() !== null, removeRefused: () => env.refusing() !== null });
    const id = await env.seed();
    env.refuse('refused');
    const copying = env.open();
    await env.drive(copying.tab.start(null, true));
    expect(await env.drive(copying.tab.reserve(id))).toBe('unready');
    const apart = await env.drive(copying.tab.apart(id));
    expect(editOf(apart?.save)).toBe(1);
    expect(await env.drive(copying.tab.bind(apart!.id))).toBe('bound');
    env.refuse(null);
    await env.drive(Promise.resolve(copying.tab.write(...edited(1))));
    await env.rest();
    copying.page.close();
    const records = await env.finish();
    expect(records).toContain(1);
    expect(records.every((edit) => edit === 0 || edit === 1), 'only the original and its newest save').toBe(true);
  });

  it('[FILE-51] leaves the separate map to the tab that made it where another tab starts while the copy is being made', async () => {
    let release = (): void => {};
    let gated = false;
    const env = setup({ gate: () => (gated ? new Promise<void>((resolve) => { release = resolve; }) : null) });
    const id = await env.seed();
    env.refuse('refused');
    const copying = env.open();
    await env.drive(copying.tab.start(null, true));
    await env.drive(copying.tab.reserve(id));
    gated = true;
    const apart = copying.tab.apart(id);
    await env.rest();
    gated = false;
    env.refuse(null);
    const other = env.open(false, {});
    await env.drive(other.tab.start());
    release();
    const made = await env.drive(apart);
    expect(made).not.toBeNull();
    expect(await env.drive(copying.tab.bind(made!.id))).toBe('bound');
    expect(other.tab.state().id).not.toBe(made!.id);
    expect(other.tab.opening()).not.toBe(made!.id);
  });

  it('[FILE-51] opens no map whose journal it could not take in because the store could not be reached, and loses none of it', async () => {
    const env = setup();
    const id = await env.seed();
    env.refuse('unavailable');
    const tab = env.open();
    await env.drive(tab.tab.start(null, true));
    expect(await env.drive(tab.tab.reserve(id))).not.toBe('reserved');
    tab.page.close();
    expect(await env.finish()).toContain(1);
  });

  it('[FILE-51] keeps what is edited in the separate map where its record was made and the claim of it did not reach the store', async () => {
    let original = '';
    const env = setup({ claimFails: (id) => original !== '' && id !== original });
    const id = await env.seed();
    original = id;
    env.refuse('refused');
    const copying = env.open();
    await env.drive(copying.tab.start(null, true));
    expect(await env.drive(copying.tab.reserve(id))).toBe('unready');
    // The store takes writes again just as the copy is made.
    env.refuse(null);
    const apart = await env.drive(copying.tab.apart(id));
    if (apart) {
      expect(await env.drive(copying.tab.bind(apart.id))).toBe('bound');
      await env.drive(Promise.resolve(copying.tab.write(...edited(5), { immediate: true, worthy: true })));
      await env.rest();
      copying.page.close();
      expect(await env.finish()).toContain(5);
    } else {
      copying.page.close();
      expect(await env.finish()).toContain(1);
    }
  });

  it('[FILE-51] opens no map whose journal\'s database copy could not be read, and loses none of it', async () => {
    let failing = false;
    const env = setup({ allFails: () => failing });
    const first = env.open();
    const { id } = await first.maps.create(...edited(0));
    first.page.close();
    const holder = env.open(true);
    await env.drive(holder.tab.start(null, true));
    await env.drive(holder.tab.reserve(id));
    await env.drive(holder.maps.read(id));
    expect(await env.drive(holder.tab.bind(id))).toBe('bound');
    // Local storage has no room: the save is in the database's copy alone.
    env.world.fill(true);
    void holder.tab.write(...edited(1), { immediate: true, worthy: true });
    await env.rest();
    holder.page.close();
    env.world.fill(false);
    failing = true;
    const tab = env.open();
    await env.drive(tab.tab.start(null, true));
    expect(await env.drive(tab.tab.reserve(id))).not.toBe('reserved');
    failing = false;
    tab.page.close();
    expect(await env.finish()).toContain(1);
  });

  it('[FILE-51] lets the map go where the store could not be read as its journal was taken in', async () => {
    let failing = false;
    const env = setup({ entriesFail: () => failing });
    const id = await env.seed();
    const tab = env.open();
    failing = true;
    expect(await env.drive(tab.tab.reserve(id))).toBe('unready');
    failing = false;
    const other = env.open(false, {});
    await env.drive(other.tab.start(null, true));
    expect(await env.drive(other.tab.reserve(id))).toBe('reserved');
  });

  it('[FILE-51] opens apart the newest save this build reads, leaving a later build\'s save in the journal', async () => {
    const env = setup();
    const id = await env.seed();
    const [, facts] = edited(9);
    const later = env.open();
    later.page.ports.journal.set(`${id}@99`, JSON.stringify({ v: 2, at: 1, bind: 99, seq: 1, n: 1, facts, save: '{"format":"a later build"}' }));
    env.refuse('refused');
    const copying = env.open();
    await env.drive(copying.tab.start(null, true));
    expect(await env.drive(copying.tab.reserve(id))).toBe('unready');
    const apart = await env.drive(copying.tab.apart(id));
    expect(editOf(apart?.save)).toBe(1);
  });

  it('[FILE-51] opens the copy made before while the stored map still cannot take that save, and makes no other', async () => {
    const env = setup();
    const id = await env.seed();
    env.refuse('full');
    const made = new Set<string>();
    for (let visit = 0; visit < 3; visit++) {
      const tab = env.open();
      await env.drive(tab.tab.start(null, true));
      expect(await env.drive(tab.tab.reserve(id))).toBe('unready');
      const apart = await env.drive(tab.tab.apart(id));
      expect(editOf(apart?.save)).toBe(1);
      made.add(apart!.id);
      tab.page.close();
      await env.rest();
    }
    expect(made.size, 'one copy over three visits').toBe(1);
    const records = await env.finish();
    expect(records.filter((edit) => edit === 1)).toHaveLength(2);
    expect(env.world.journal()).toEqual([]);
  });
});

describe('a map another tab takes over', () => {
  /** A tab has map `id` at edit 1 and is frozen, and another tab is about to ask for it: `claim`
   *  says how that tab's claim of the map ends. */
  async function takenFromFrozen(claim: 'taken' | 'unavailable' | 'rejected' = 'taken', kept?: string, more: Deep = {}) {
    let asked = false;
    const env = setup({ ...more, claimFails: () => asked && claim === 'unavailable', claimRejects: () => asked && claim === 'rejected' });
    const first = env.open();
    const { id } = await first.maps.create(...edited(0));
    first.page.close();
    const had = env.open();
    await env.drive(had.tab.start(null, true));
    await env.drive(had.tab.reserve(id));
    await env.drive(had.maps.read(id));
    await env.drive(had.tab.bind(id));
    await env.drive(Promise.resolve(had.tab.write(...edited(1))));
    if (kept !== undefined) expect(await env.drive(Promise.resolve(had.tab.keep('assistant-log', kept)))).toBe('stored');
    had.page.freeze();
    const taker = env.open();
    await env.drive(taker.tab.start(null, true));
    asked = true;
    return { env, id, had, taker };
  }

  it('[FILE-52] keeps the last save the tab that had the map made as its page hid, which lands in the map where the taking tab has not saved it since', async () => {
    const { env, id, had, taker } = await takenFromFrozen();
    expect(await env.drive(taker.tab.takeToOpen(id))).toBe('taken');
    await env.drive(taker.maps.read(id));
    expect(await env.drive(taker.tab.bind(id))).toBe('bound');
    // The page's hide handler runs as it thaws, before it hears its map was taken.
    const hid = Promise.resolve(had.tab.write(...edited(2), { immediate: true, worthy: true }));
    had.page.thaw();
    expect(await env.drive(hid)).toBe('paused');
    await env.rest();
    had.page.close();
    taker.page.close();
    expect(await env.finish()).toEqual([2]);
  });

  it('[FILE-52] gives the map back to the tab that had it where the store did not take the claim', async () => {
    const { env, id, had, taker } = await takenFromFrozen('unavailable');
    const taking = env.drive(taker.tab.takeToOpen(id));
    had.page.thaw();
    expect(await taking).toBe('handed');
    await env.rest();
    expect(taker.tab.opening()).toBeNull();
  });

  it('[FILE-52] gives the map back to the tab that had it where the claim could not reach the store', async () => {
    const { env, id, had, taker } = await takenFromFrozen('rejected');
    const taking = env.drive(taker.tab.takeToOpen(id));
    had.page.thaw();
    expect(await taking).toBe('handed');
    expect(taker.tab.opening()).toBeNull();
  });

  /** A tab has map `id` at edit 1, is frozen, and another tab takes the map while the store is full. */
  async function takenWhileFull(kept?: string, more: Deep = {}) {
    const { env, id, had, taker } = await takenFromFrozen('taken', kept, more);
    env.refuse('full');
    expect(await env.drive(taker.tab.takeToOpen(id))).toBe('taken');
    await env.drive(taker.maps.read(id));
    expect(await env.drive(taker.tab.bind(id))).toBe('bound');
    return { env, id, had, taker };
  }

  it('[FILE-52] keeps what the taking tab edits where its claim was refused and the tab that had the map saves first once the store takes writes', async () => {
    const { env, had, taker } = await takenWhileFull();
    await env.drive(Promise.resolve(taker.tab.write(...edited(3))));
    env.refuse(null);
    const hid = Promise.resolve(had.tab.write(...edited(2), { immediate: true, worthy: true }));
    had.page.thaw();
    await env.drive(hid);
    await env.rest();
    expect(await env.drive(Promise.resolve(taker.tab.write(...edited(4))))).toBe('stored');
    await env.rest();
    had.page.close();
    taker.page.close();
    const end = await env.finish();
    expect(end).toContain(2);
    expect(end).toContain(4);
  });

  it('[FILE-52] keeps what the taking tab kept with the map as its page hid where its claim was refused', async () => {
    const { env, taker } = await takenWhileFull();
    await env.drive(Promise.resolve(taker.tab.keep('assistant-log', 'conversation', true)));
    await env.drive(Promise.resolve(taker.tab.write(...edited(4), { immediate: true, worthy: true })));
    await env.rest();
    taker.page.close();
    env.world.fill(false);
    env.refuse(null);
    const next = env.open(false, {});
    await env.drive(next.tab.start());
    await env.rest();
    const kept = await Promise.all((await next.maps.list()).map((entry) => env.drive(Promise.resolve(next.maps.attachment(entry.id, 'assistant-log')))));
    expect(kept).toContain('conversation');
  });

  it('[FILE-52] keeps what the taking tab keeps with the map apart where its claim was refused and the tab that had the map stored since', async () => {
    const { env, id, had, taker } = await takenWhileFull('theirs');
    env.refuse(null);
    const hid = Promise.resolve(had.tab.write(...edited(2), { immediate: true, worthy: true }));
    had.page.thaw();
    await env.drive(hid);
    await env.rest();
    await env.drive(Promise.resolve(taker.tab.keep('assistant-log', 'mine')));
    expect(await env.drive(Promise.resolve(taker.tab.write(...edited(4))))).toBe('stored');
    await env.rest();
    const copy = taker.tab.state().id!;
    expect(copy).not.toBe(id);
    const kept = (map: string): Promise<string | null> => env.drive(Promise.resolve(taker.maps.attachment(map, 'assistant-log')));
    expect([await kept(id), await kept(copy)]).toEqual(['theirs', 'mine']);
  });

  it('[FILE-52] holds what the taking tab keeps once its claim is taken after the record moved, for the separate map its next save makes', async () => {
    const { env, id, had, taker } = await takenWhileFull('theirs');
    let parted = 0;
    taker.tab.onParted(() => { parted++; });
    env.refuse(null);
    const hid = Promise.resolve(had.tab.write(...edited(2), { immediate: true, worthy: true }));
    had.page.thaw();
    await env.drive(hid);
    await env.rest();
    expect(await env.drive(Promise.resolve(taker.tab.keep('assistant-log', 'whole')))).toBe('stored');
    expect(parted).toBe(0);
    expect(await env.drive(Promise.resolve(taker.tab.write(...edited(4))))).toBe('stored');
    await env.rest();
    expect(parted).toBe(1);
    const kept = (map: string): Promise<string | null> => env.drive(Promise.resolve(taker.maps.attachment(map, 'assistant-log')));
    expect([await kept(id), await kept(taker.tab.state().id!)]).toEqual(['theirs', 'whole']);
  });

  /** What the maps hold under `name` once a tab starts: the original's first, then the others'. */
  async function sessions(env: ReturnType<typeof setup>, id: string, names: readonly string[] = ['assistant-log']) {
    const page = env.open(false, {});
    const maps = (await env.drive(page.maps.list())).map((entry) => entry.id).sort((x, y) => (x === id ? -1 : y === id ? 1 : 0));
    return Promise.all(maps.map((map) => Promise.all(names.map((name) => env.drive(Promise.resolve(page.maps.attachment(map, name)))))));
  }

  it('[FILE-52] keeps what the taking tab kept as its page hid with no save after it as a separate map, never over the map', async () => {
    const { env, id, had, taker } = await takenWhileFull('theirs');
    expect(await env.drive(Promise.resolve(taker.tab.kept('assistant-log')))).toBe('theirs');
    await env.drive(Promise.resolve(taker.tab.keep('assistant-log', 'conversation', true)));
    await env.rest();
    had.page.close();
    taker.page.close();
    env.refuse(null);
    await env.drive(env.open(false, {}).tab.start(id));
    await env.rest();
    expect(await sessions(env, id)).toEqual([['theirs'], ['conversation']]);
    expect(await env.records()).toEqual([1, 1]);
    expect(env.world.journal()).toEqual([]);
    expect([...env.deep.keys()]).toEqual([]);
  });

  for (const fast of [false, true]) {
    it(`[FILE-52] keeps both sessions where the tab that had the map journaled a newer one as well${fast ? ', the journal letting entries go at once' : ''}`, async () => {
      const { env, id, had, taker } = await takenWhileFull('theirs');
      expect(await env.drive(Promise.resolve(taker.tab.kept('assistant-log')))).toBe('theirs');
      await env.drive(Promise.resolve(taker.tab.keep('assistant-log', 'conversation', true)));
      await env.rest();
      const newer = Promise.resolve(had.tab.keep('assistant-log', 'newer', true));
      had.page.thaw();
      await env.drive(newer);
      await env.rest();
      had.page.close();
      taker.page.close();
      env.refuse(null);
      await env.drive(env.open(false, fast ? { fastRemove: true } : {}).tab.start(id));
      await env.rest();
      expect((await sessions(env, id)).flat()).toEqual(expect.arrayContaining(['newer', 'conversation']));
      expect(env.world.journal()).toEqual([]);
    });
  }

  it('[FILE-52] keeps both sessions where the tab that had the map keeps a newer one while a start takes the other in', async () => {
    const { env, id, had, taker } = await takenWhileFull('theirs');
    expect(await env.drive(Promise.resolve(taker.tab.kept('assistant-log')))).toBe('theirs');
    await env.drive(Promise.resolve(taker.tab.keep('assistant-log', 'conversation', true)));
    await env.rest();
    taker.page.close();
    env.refuse(null);
    let late: Promise<unknown> = Promise.resolve();
    const page = env.open(false, { beforeKeep: () => { late = Promise.resolve(had.tab.keep('assistant-log', 'newer', true)); } });
    await env.drive(page.tab.start(id));
    await env.rest();
    await env.drive(late);
    await env.rest();
    expect((await sessions(env, id)).flat()).toEqual(expect.arrayContaining(['newer', 'conversation']));
  });

  it('[FILE-52] keeps everything the taking tab kept with no save after it together in one separate map', async () => {
    const { env, id, had, taker } = await takenWhileFull('theirs');
    expect(await env.drive(Promise.resolve(taker.tab.kept('assistant-log')))).toBe('theirs');
    await env.drive(Promise.resolve(taker.tab.keep('assistant-log', 'conversation', true)));
    await env.drive(Promise.resolve(taker.tab.keep('assistant-marks', 'marks', true)));
    await env.rest();
    taker.page.close();
    had.page.close();
    env.refuse(null);
    await env.drive(env.open(false, {}).tab.start(id));
    await env.rest();
    expect(await sessions(env, id, ['assistant-log', 'assistant-marks'])).toEqual([['theirs', null], ['conversation', 'marks']]);
  });

  it('[FILE-52] makes the separate map of the taking tab\'s newest save where local storage kept an earlier one', async () => {
    const { env, had, taker } = await takenWhileFull('theirs');
    await env.drive(Promise.resolve(taker.tab.write(...edited(4), { immediate: true, worthy: true })));
    await env.rest();
    env.world.fill(true);
    await env.drive(Promise.resolve(taker.tab.write(...edited(5), { immediate: true, worthy: true })));
    await env.rest();
    taker.page.close();
    had.page.close();
    expect((await env.finish()).sort()).toEqual([1, 5]);
    expect(env.world.journal()).toEqual([]);
  });

  it('[FILE-52] makes one separate map with the taking tab\'s newest session where the database\'s copy kept an earlier one', async () => {
    let deepRefuses = false;
    const { env, id, had, taker } = await takenWhileFull('theirs', { setRefused: () => deepRefuses });
    await env.drive(Promise.resolve(taker.tab.keep('assistant-log', 'earlier', true)));
    await env.rest();
    deepRefuses = true;
    await env.drive(Promise.resolve(taker.tab.keep('assistant-log', 'later', true)));
    await env.rest();
    taker.page.close();
    had.page.close();
    env.refuse(null);
    await env.drive(env.open(false, {}).tab.start(id));
    await env.rest();
    expect(await sessions(env, id)).toEqual([['theirs'], ['later']]);
  });

  it('[FILE-52] makes one separate map of what the taking tab journaled however often the browser starts while the database\'s copy keeps the entries and the separate map is edited', async () => {
    const { env, id, had, taker } = await takenWhileFull('theirs');
    await env.drive(Promise.resolve(taker.tab.write(...edited(4), { immediate: true, worthy: true })));
    await env.drive(Promise.resolve(taker.tab.keep('assistant-log', 'conversation', true)));
    await env.rest();
    taker.page.close();
    had.page.close();
    env.refuse(null);
    const keeps: Deep = { removeRefused: () => true };
    const first = env.open(false, keeps);
    await env.drive(first.tab.start());
    await env.rest();
    first.page.close();
    const copy = (await env.drive(env.open(false, keeps).maps.list())).map((entry) => entry.id).find((each) => each !== id)!;
    const editing = env.open(false, keeps);
    expect(await env.drive(editing.tab.start(copy))).toEqual({ open: copy });
    await env.drive(editing.maps.read(copy));
    expect(await env.drive(editing.tab.bind(copy))).toBe('bound');
    expect(await env.drive(Promise.resolve(editing.tab.keep('assistant-log', 'continued')))).toBe('stored');
    await env.rest();
    editing.page.close();
    for (let visit = 0; visit < 3; visit++) {
      const page = env.open(false, keeps);
      await env.drive(page.tab.start(id));
      await env.rest();
      page.page.close();
    }
    expect(await sessions(env, id)).toEqual([['theirs'], ['continued']]);
  });

  it('[FILE-52] keeps the session the tab that had the map kept after the taking tab took it, where the taking tab saves with no save between', async () => {
    const { env, id, had, taker } = await takenWhileFull('theirs');
    await env.drive(Promise.resolve(taker.tab.keep('assistant-log', 'mine')));
    env.refuse(null);
    const newer = Promise.resolve(had.tab.keep('assistant-log', 'newer', true));
    had.page.thaw();
    await env.drive(newer);
    await env.rest();
    expect(await env.drive(Promise.resolve(taker.tab.write(...edited(5))))).toBe('stored');
    await env.rest();
    const copy = taker.tab.state().id!;
    expect(copy).not.toBe(id);
    const kept = (map: string): Promise<string | null> => env.drive(Promise.resolve(taker.maps.attachment(map, 'assistant-log')));
    expect([await kept(id), await kept(copy)]).toEqual(['newer', 'mine']);
  });

  it('[FILE-52] keeps the taking tab\'s session in its one separate map where the store refused it there at first', async () => {
    const { env, id, had, taker } = await takenWhileFull('theirs');
    await env.drive(Promise.resolve(taker.tab.keep('assistant-log', 'conversation', true)));
    await env.rest();
    taker.page.close();
    had.page.close();
    env.refuse(null);
    const refused = env.open(false, { keepRefused: () => true });
    await env.drive(refused.tab.start(id));
    await env.rest();
    refused.page.close();
    await env.drive(env.open(false, {}).tab.start(id));
    await env.rest();
    expect(await sessions(env, id)).toEqual([['theirs'], ['conversation']]);
    expect(env.world.journal()).toEqual([]);
  });

  it('[FILE-52] makes one separate map of the taking tab\'s session where a page closes while the separate map takes it', async () => {
    const { env, id, had, taker } = await takenWhileFull('theirs');
    await env.drive(Promise.resolve(taker.tab.keep('assistant-log', 'conversation', true)));
    await env.rest();
    taker.page.close();
    had.page.close();
    env.refuse(null);
    let hung = false;
    const closing = env.open(false, { keepHangs: () => { hung = true; return true; } });
    void closing.tab.reserve(id);
    for (let i = 0; i < 400 && !hung; i++) await vi.advanceTimersByTimeAsync(10);
    expect(hung).toBe(true);
    closing.page.close();
    await env.drive(env.open(false, {}).tab.start(id));
    await env.rest();
    expect(await sessions(env, id)).toEqual([['theirs'], ['conversation']]);
  });

  it('[FILE-52] says the edits went to a separate map only once its first save is stored', async () => {
    const { env, id, had, taker } = await takenWhileFull('theirs');
    let parted = 0;
    taker.tab.onParted(() => { parted++; });
    env.refuse(null);
    const hid = Promise.resolve(had.tab.write(...edited(2), { immediate: true, worthy: true }));
    had.page.thaw();
    await env.drive(hid);
    await env.rest();
    env.refusePuts(true);
    expect(await env.drive(Promise.resolve(taker.tab.write(...edited(3))))).toBe('full');
    await env.rest();
    expect(parted).toBe(0);
    env.refusePuts(false);
    expect(await env.drive(Promise.resolve(taker.tab.write(...edited(4))))).toBe('stored');
    await env.rest();
    expect(parted).toBe(1);
    expect(taker.tab.state().id).not.toBe(id);
    expect((await env.records()).sort()).toEqual([2, 4]);
  });

  it('[FILE-52] makes one separate map of two saves that waited on the same claim', async () => {
    const { env, id, had, taker } = await takenWhileFull('theirs');
    let parted = 0;
    taker.tab.onParted(() => { parted++; });
    env.refuse(null);
    const hid = Promise.resolve(had.tab.write(...edited(2), { immediate: true, worthy: true }));
    had.page.thaw();
    await env.drive(hid);
    await env.rest();
    const both = Promise.all([Promise.resolve(taker.tab.write(...edited(3))), Promise.resolve(taker.tab.write(...edited(4)))]);
    expect(await env.drive(both)).toEqual(['stored', 'stored']);
    await env.rest();
    expect(parted).toBe(1);
    expect(taker.tab.state().id).not.toBe(id);
    expect((await env.records()).sort()).toEqual([2, 4]);
  });

  it('[FILE-52] makes one separate map of what the taking tab journaled where the database\'s copy keeps the entry and takes no word of the copy', async () => {
    const { env, id } = await hidWhileFull();
    env.refuse(null);
    for (let visit = 0; visit < 2; visit++) {
      const page = env.open(false, { removeRefused: () => true, setRefused: () => true });
      await env.drive(page.tab.start(id));
      await env.rest();
      page.page.close();
    }
    expect((await env.records()).filter((edit) => edit === 4)).toHaveLength(1);
  });

  /** The taking tab journals edit 4 as its page hides while the store is full, and both tabs close. */
  async function hidWhileFull() {
    const { env, id, had, taker } = await takenWhileFull();
    await env.drive(Promise.resolve(taker.tab.write(...edited(4), { immediate: true, worthy: true })));
    await env.rest();
    had.page.close();
    taker.page.close();
    return { env, id };
  }

  it('[FILE-52] makes one separate map of what the taking tab journaled, however often the browser starts', async () => {
    const { env, id } = await hidWhileFull();
    env.refuse(null);
    for (let visit = 0; visit < 3; visit++) {
      const page = env.open(false, { removeRefused: () => true });
      await env.drive(page.tab.start(id));
      await env.rest();
      page.page.close();
    }
    expect((await env.records()).filter((edit) => edit === 4)).toHaveLength(1);
  });

  it('[FILE-52] makes one separate map of what the taking tab journaled where the map is opened as the browser starts', async () => {
    const { env, id } = await hidWhileFull();
    env.refuse(null);
    await env.drive(env.open(false, {}).tab.start(id));
    await env.rest();
    expect((await env.records()).filter((edit) => edit === 4)).toHaveLength(1);
  });

  it('[FILE-52] opens the separate map made of what the taking tab journaled while the store still cannot take it', async () => {
    const { env, id } = await hidWhileFull();
    const first = env.open(false, {});
    expect(await env.drive(first.tab.start(id))).toMatchObject({ unready: true });
    const apart = (await env.drive(first.tab.apart(id)))!;
    expect(editOf(apart.save)).toBe(4);
    await env.rest();
    first.page.close();
    const again = env.open(false, {});
    expect(await env.drive(again.tab.start(id))).toMatchObject({ unready: true });
    expect((await env.drive(again.tab.apart(id)))?.id).toBe(apart.id);
  });

  it('[FILE-52] keeps what the taking tab journaled as its page hid where its claim was refused, whatever the tab that had the map journaled after', async () => {
    const { env, had, taker } = await takenWhileFull();
    await env.drive(Promise.resolve(taker.tab.write(...edited(4), { immediate: true, worthy: true })));
    await env.rest();
    const hid = Promise.resolve(had.tab.write(...edited(2), { immediate: true, worthy: true }));
    had.page.thaw();
    await env.drive(hid);
    await env.rest();
    had.page.close();
    taker.page.close();
    expect(await env.finish()).toContain(4);
  });

  it('[FILE-52] gives the map back to a tab that was asked for it where the journal could not be read', async () => {
    let unreadable = false;
    const env = setup({ allFails: () => unreadable });
    const first = env.open();
    const { id } = await first.maps.create(...edited(0));
    first.page.close();
    const had = env.open();
    await env.drive(had.tab.start(null, true));
    await env.drive(had.tab.reserve(id));
    await env.drive(had.maps.read(id));
    await env.drive(had.tab.bind(id));
    let back = false;
    had.tab.onReturned(() => { back = true; void had.tab.takeBack(id); });
    const taker = env.open();
    await env.drive(taker.tab.start(null, true));
    unreadable = true;
    expect(await env.drive(taker.tab.takeToOpen(id))).toBe('unread');
    await env.rest();
    expect(back).toBe(true);
    expect(had.tab.state()).toEqual({ id, status: 'own' });
  });
});

describe('a copy opened again', () => {
  it('[FILE-51] is not opened again with older content once it was edited and stored since', async () => {
    const env = setup();
    const id = await env.seed();
    env.refuse('full', [id]);
    const copying = env.open();
    await env.drive(copying.tab.start(null, true));
    expect(await env.drive(copying.tab.reserve(id))).toBe('unready');
    const apart = (await env.drive(copying.tab.apart(id)))!;
    expect(await env.drive(copying.tab.bind(apart.id))).toBe('bound');
    expect(await env.drive(Promise.resolve(copying.tab.write(...edited(7))))).toBe('stored');
    await env.rest();
    copying.page.close();
    const again = env.open();
    await env.drive(again.tab.start(null, true));
    expect(await env.drive(again.tab.reserve(id))).toBe('unready');
    const reopened = await env.drive(again.tab.apart(id));
    expect(reopened?.id === apart.id && editOf(reopened.save) !== 7, 'the copy reopened with older content').toBe(false);
    again.page.close();
    expect(await env.finish()).toContain(7);
  });

  it('[FILE-51] leaves the journal with the save of an earlier build it was made of', async () => {
    const env = setup();
    const first = env.open();
    const { id } = await first.maps.create(...edited(0));
    first.page.close();
    env.refuse('full', [id]);
    const [save, facts] = edited(9);
    const tab = env.open();
    tab.page.ports.journal.set(id, JSON.stringify({ v: 2, at: 1, bind: 0, seq: 1, n: 1, facts, save }));
    await env.drive(tab.tab.start(null, true));
    expect(await env.drive(tab.tab.reserve(id))).toBe('unready');
    const apart = await env.drive(tab.tab.apart(id));
    expect(apart).not.toBeNull();
    tab.page.close();
    // A start while the map still cannot take the save keeps what says which copy was made of it.
    const later = env.open();
    await env.drive(later.tab.start(null, true));
    expect(await env.drive(later.tab.reserve(id))).toBe('unready');
    expect((await env.drive(later.tab.apart(id)))?.id).toBe(apart!.id);
    later.page.close();
    await env.finish();
    expect(env.world.journal().map(([key]) => key)).toEqual([]);
    expect(await env.records()).toContain(9);
  });
});

