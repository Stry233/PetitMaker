import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTabMap, TAKE_OVER_WAIT_MS, type TabMap } from '../../../../io/storage/maps/tab-map';
import { createMapLibrary, type MapLibrary } from '../../../../io/storage/maps/map-library';
import { memoryMapBackend, oneMapBackend, ONE_MAP_ID, type MapBackend } from '../../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../../io/storage/maps/map-facts';
import { readStoredSave } from '../../../../io/storage/stored-save';
import { PREFS } from '../../../../platform/storage/prefs';
import { storedSave, workingMap } from '../../../_support/stored-maps';
import { takeMap, tabWorld, type TabWorld, type WorldTab } from '../../../_support/tab-world';

interface Opened { tab: TabMap; maps: MapLibrary; page: WorldTab }

let backend: MapBackend;
let world: TabWorld;
let clock = 1000;

/** A tab of the app: its own library over the browser's one store, and its binding. */
function openTab(session?: string | null): Opened {
  const page = world.open(session);
  const maps = createMapLibrary(backend, { now: () => clock });
  return { tab: createTabMap(maps, page.ports, () => clock), maps, page };
}

/** Stores a map titled `title` from a tab that then closes, and answers its id. */
async function stored(title: string): Promise<string> {
  const { maps, page } = openTab();
  const state = workingMap(title);
  const { id } = await maps.create(storedSave(state), mapFacts(state));
  page.close();
  return id;
}

const titleOf = async (id: string): Promise<string | undefined> => readStoredSave((await backend.save(id))!)?.state.notes?.title;

/** The tab's save of a map titled `title`, as the autosave hands it over. */
const save = (title: string): [string, ReturnType<typeof mapFacts>] => {
  const state = workingMap(title);
  return [storedSave(state), mapFacts(state)];
};

beforeEach(() => {
  backend = memoryMapBackend();
  world = tabWorld();
  clock = 1000;
  localStorage.clear();
});
afterEach(() => vi.useRealTimers());

describe('work done on a map the tab does not have', () => {
  it('holds the map while the work runs, so no other tab takes it meanwhile, and lets it go after', async () => {
    const id = await stored('Harbour');
    const first = openTab();
    const second = openTab();
    let during: string | undefined;
    const done = await first.tab.holding(id, async () => {
      during = await second.tab.reserve(id);
      return 'done';
    });
    expect(done).toBe('done');
    expect(during).toBe('held');
    expect(await second.tab.reserve(id)).toBe('reserved');
  });

  it('counts the map it holds for the work as its own, not as one another tab holds', async () => {
    const id = await stored('Harbour');
    const first = openTab();
    const second = openTab();
    let ownReading: ReadonlySet<string> | undefined;
    let otherReading: ReadonlySet<string> | undefined;
    await first.tab.holding(id, async () => {
      ownReading = await first.tab.heldElsewhere();
      otherReading = await second.tab.heldElsewhere();
    });
    expect(ownReading).toEqual(new Set());
    expect(otherReading).toEqual(new Set([id]));
  });

  it('counts that map as its own in a reading that ends after the work did', async () => {
    const id = await stored('Harbour');
    // The browser answers which locks are held as they stood when asked, and may answer only later.
    const { page } = openTab();
    let answer: () => void = () => {};
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    const names = async (): Promise<readonly string[]> => { const now = await page.ports.locks.names(); await answered; return now; };
    const tab = createTabMap(createMapLibrary(backend, { now: () => clock }), { ...page.ports, locks: { ...page.ports.locks, names } }, () => clock);
    let reading: Promise<ReadonlySet<string>> | undefined;
    await tab.holding(id, async () => { reading = tab.heldElsewhere(); });
    answer();
    expect(await reading).toEqual(new Set());
  });

  it('runs nothing on a map another tab holds, nor on the one this tab holds for itself', async () => {
    const id = await stored('Harbour');
    const first = openTab();
    const second = openTab();
    await takeMap(second.tab, id);
    let ran = false;
    expect(await first.tab.holding(id, async () => { ran = true; })).toBe('held');
    expect(await second.tab.holding(id, async () => { ran = true; })).toBe('held');
    expect(ran).toBe(false);
  });

  it('leaves the map this tab holds for an opening as it is', async () => {
    const id = await stored('Harbour');
    const other = await stored('Orchard');
    const { tab } = openTab();
    expect(await tab.reserve(id)).toBe('reserved');
    expect(await tab.holding(other, async () => 'done')).toBe('done');
    const second = openTab();
    expect(await second.tab.reserve(id)).toBe('held');
    expect(await second.tab.reserve(other)).toBe('reserved');
  });

  it('lets the map go where the work fails', async () => {
    const id = await stored('Harbour');
    const first = openTab();
    await expect(first.tab.holding(id, async () => { throw new Error('the work failed'); })).rejects.toThrow('the work failed');
    expect(await openTab().tab.reserve(id)).toBe('reserved');
  });
});

describe('a map the tab has just let go', () => {
  it('is no other tab\'s while the browser has not yet let its lock go', async () => {
    const left = await stored('Harbour');
    const opened = await stored('Orchard');
    world.deliverAsTasks(true);
    const { tab } = openTab();
    expect(await takeMap(tab, left)).toBe('bound');
    expect(await takeMap(tab, opened)).toBe('bound');
    // A lock let go stays the browser's until a later task, and the map read meanwhile is not another tab's.
    expect(world.held()).toContain(`petit-map:${left}`);
    expect(await tab.heldElsewhere()).toEqual(new Set());
  });
});

describe('what a tab opens as it starts', () => {
  it('starts on the library, and opens no other map in its place, when it was opened for a map this browser does not keep', async () => {
    await stored('Harbour');
    const { tab } = openTab();
    expect(await tab.start('a-map-kept-elsewhere')).toEqual({ library: null });
    expect(tab.state()).toEqual({ id: null, status: 'none' });
  });

  it('opens an empty map while nothing is stored', async () => {
    const { tab } = openTab();
    expect(await tab.start()).toEqual({ empty: true });
    expect(tab.state()).toEqual({ id: null, status: 'none' });
  });

  it('opens the most recently changed map no tab holds', async () => {
    await stored('Older');
    clock = 2000;
    const newer = await stored('Newer');
    const { tab } = openTab();
    expect(await tab.start()).toEqual({ open: newer });
  });

  it('gives one stored map to the first of two tabs and shows the second the library with that map marked', async () => {
    const id = await stored('Only map');
    const first = openTab();
    const second = openTab();
    expect(await first.tab.start()).toEqual({ open: id });
    expect(await second.tab.start()).toEqual({ library: id });
    expect(await second.tab.bind(id)).toBe('held');
    expect(second.tab.state()).toEqual({ id: null, status: 'none' });
    expect(await second.tab.heldElsewhere()).toEqual(new Set([id]));
    expect(await first.tab.heldElsewhere()).toEqual(new Set());
  });

  it('treats a duplicated tab, which starts with its original\'s memory, as a new tab', async () => {
    const id = await stored('Original');
    const original = openTab();
    expect(await original.tab.start()).toEqual({ open: id });
    expect(await original.tab.bind(id)).toBe('bound');
    const copy = openTab(original.page.ports.session.get());
    expect(copy.page.ports.session.get()).toBe(id);
    expect(await copy.tab.start()).toEqual({ library: id });
    expect(copy.page.ports.session.get()).toBeNull();
    expect(original.tab.state()).toEqual({ id, status: 'own' });
  });

  it('returns a reloaded tab to its own map, not to the most recently changed one', async () => {
    const mine = await stored('Mine');
    const before = openTab();
    await before.tab.start();
    // The tab opens another, older map than the most recent one and is then reloaded.
    clock = 2000;
    await stored('Changed later by another tab');
    expect(await before.tab.bind(mine)).toBe('bound');
    const session = before.page.ports.session.get();
    before.page.close();
    const after = openTab(session);
    expect(await after.tab.start()).toEqual({ open: mine });
  });

  it('opens another map when the one it remembers was deleted', async () => {
    const gone = await stored('Deleted');
    clock = 2000;
    const kept = await stored('Kept');
    const { maps, page } = openTab();
    await maps.remove(gone);
    page.close();
    expect(await openTab(gone).tab.start()).toEqual({ open: kept });
  });

  it('passes over a map this build cannot read', async () => {
    const readable = await stored('Readable');
    clock = 2000;
    const unreadable = await stored('Unreadable');
    await backend.putEntry(unreadable, { format: 'something newer', changedAt: 2000 });
    expect(await openTab().tab.start()).toEqual({ open: readable });
    expect(await openTab(unreadable).tab.start()).toEqual({ library: readable });
  });

  it('frees a map for the next tab once its tab closes', async () => {
    const id = await stored('Passed on');
    const first = openTab();
    await first.tab.start();
    first.page.close();
    expect(await openTab().tab.start()).toEqual({ open: id });
  });
});

describe('the map a tab writes', () => {
  it('writes nothing to the map it was offered until it is bound to it', async () => {
    const id = await stored('Offered');
    const { tab, maps } = openTab();
    await tab.start();
    expect(tab.state()).toEqual({ id: null, status: 'none' });
    await maps.read(id);
    await tab.bind(id);
    expect(tab.state()).toEqual({ id, status: 'own' });
    expect(await tab.write(...save('Written once bound'))).toBe('stored');
    expect(await titleOf(id)).toBe('Written once bound');
  });

  it('saves what is drawn before the offered map is bound as a map of its own', async () => {
    const id = await stored('Offered');
    const { tab } = openTab();
    await tab.start();
    expect(await tab.write(...save('Drawn before the map was bound'))).toBe('stored');
    expect(await titleOf(id)).toBe('Offered');
    expect(tab.state().id).not.toBe(id);
    expect((await backend.entries()).length).toBe(2);
  });

  it('stores the first save of a new map as a new record and stays with it', async () => {
    const other = await stored('Another map');
    const { tab, maps, page } = openTab();
    expect(await tab.write(...save('First save'))).toBe('stored');
    const { id } = tab.state();
    expect(id).not.toBeNull();
    expect(id).not.toBe(other);
    expect(page.ports.session.get()).toBe(id);
    expect(await tab.write(...save('Second save'))).toBe('stored');
    expect((await maps.list()).map((e) => e.title).sort()).toEqual(['Another map', 'Second save']);
    expect(world.held()).toHaveLength(1);
  });

  it('leaves the map it was offered as it is and starts a record of its own once it lets the offer go', async () => {
    const offered = await stored('Offered and declined');
    const { tab, maps } = openTab();
    expect(await tab.start()).toEqual({ open: offered });
    tab.unreserve();
    expect(await tab.write(...save('A new map'))).toBe('stored');
    expect(tab.state().id).not.toBe(offered);
    expect(await titleOf(offered)).toBe('Offered and declined');
    expect(await maps.list()).toHaveLength(2);
    // The declined map is free for another tab.
    expect(await openTab().tab.bind(offered)).toBe('bound');
  });

  it('goes on writing its map when the browser wrongly answers that it does not hold the lock it holds', async () => {
    const { tab, page } = openTab();
    await tab.write(...save('Before the wrong answer'));
    const { id } = tab.state();
    page.doubt();
    expect(await tab.write(...save('After the wrong answer'))).toBe('stored');
    expect(tab.state()).toEqual({ id, status: 'own' });
    expect(await titleOf(id!)).toBe('After the wrong answer');
    expect(await tab.write(...save('And after that'))).toBe('stored');
  });

  it('holds a second map for the tab while it goes on writing its own, and moves to it once bound', async () => {
    const other = await stored('Opened from the library');
    const { tab, maps } = openTab();
    await tab.write(...save('The tab\'s own'));
    const mine = tab.state().id!;
    expect(await tab.reserve(other)).toBe('reserved');
    expect(tab.state()).toEqual({ id: mine, status: 'own' });
    expect(await tab.write(...save('Still the tab\'s own'))).toBe('stored');
    expect(await titleOf(mine)).toBe('Still the tab\'s own');
    expect(await titleOf(other)).toBe('Opened from the library');
    // No other tab opens the map held for this one.
    expect(await openTab().tab.bind(other)).toBe('held');
    expect(await tab.bind(other)).toBe('bound');
    expect(tab.state()).toEqual({ id: other, status: 'own' });
    expect(world.held()).toEqual([`petit-map:${other}`]);
    expect((await maps.list()).map((e) => e.title).sort()).toEqual(['Opened from the library', 'Still the tab\'s own']);
  });

  it('tells its listeners when the tab\'s map changes', async () => {
    const { tab } = openTab();
    const seen: (string | null)[] = [];
    tab.subscribe(() => seen.push(tab.state().status));
    await tab.write(...save('New'));
    tab.release();
    expect(seen).toEqual(['own', 'none']);
  });
});

describe('a tab bound again to the map it left', () => {
  /** A tab that saved a map and left it, with what its next save of the map would have carried. */
  async function leftMap() {
    const first = openTab();
    await first.tab.write(...save('Harbour'));
    const id = first.tab.state().id!;
    const left = first.maps.next(id);
    first.tab.release();
    return { first, id, left };
  }

  it('is bound where no tab saved the map meanwhile, and goes on saving it', async () => {
    const { first, id, left } = await leftMap();
    // Another tab only looks at the map and lets it go.
    const second = openTab();
    await second.maps.read(id);
    await second.tab.bind(id);
    second.tab.release();
    expect(await first.tab.bind(id, left)).toBe('bound');
    expect(first.tab.state()).toEqual({ id, status: 'own' });
    expect(await first.tab.write(...save('Harbour, drawn on'))).toBe('stored');
    expect(await titleOf(id)).toBe('Harbour, drawn on');
  });

  it('is not bound where another tab saved the map meanwhile: what the page remembers is saved as a map of its own', async () => {
    const { first, id, left } = await leftMap();
    const second = openTab();
    expect(await second.tab.start()).toEqual({ open: id });
    await second.maps.read(id);
    await second.tab.bind(id);
    expect(await second.tab.write(...save('Harbour with a pier'))).toBe('stored');
    second.page.close();

    expect(await first.tab.bind(id, left)).toBe('moved');
    expect(first.tab.state()).toEqual({ id: null, status: 'none' });
    expect(world.held(), 'the map is free for any tab').toEqual([]);
    expect(await first.tab.write(...save('Harbour as remembered'))).toBe('stored');
    expect(await titleOf(id)).toBe('Harbour with a pier');
    expect((await backend.entries()).length).toBe(2);
  });

  it('is not bound where the save another tab made as it closed reached only the journal', async () => {
    const { first, id, left } = await leftMap();
    const second = openTab();
    await second.maps.read(id);
    await second.tab.bind(id);
    void second.tab.write(...save('Saved as the tab closed'), { immediate: true, worthy: true });
    second.page.close();
    expect(await first.tab.bind(id, left)).toBe('moved');
    expect(first.tab.state().status).toBe('none');
  });

  it('is not bound to a map deleted meanwhile', async () => {
    const { first, id, left } = await leftMap();
    await openTab().maps.remove(id);
    expect(await first.tab.bind(id, left)).toBe('moved');
    expect(first.tab.state()).toEqual({ id: null, status: 'none' });
  });
});

describe('taking a map over from another tab', () => {
  it('has the holder save and let go, leaves it paused and gives the map to the taker', async () => {
    const id = await stored('Shared');
    const holder = openTab();
    await holder.tab.start();
    await holder.maps.read(id);
    await holder.tab.bind(id);
    let flushed = 0;
    holder.tab.onLetGo(async () => { flushed++; await holder.tab.write(...save('Saved as it let go')); });
    const taker = openTab();
    expect(await taker.tab.start()).toEqual({ library: id });
    expect(await takeMap(taker.tab, id)).toBe('bound');
    expect(flushed).toBe(1);
    expect(await titleOf(id)).toBe('Saved as it let go');
    expect(holder.tab.state()).toEqual({ id, status: 'paused' });
    expect(taker.tab.state()).toEqual({ id, status: 'own' });
    expect(await holder.tab.write(...save('Written while paused'))).toBe('paused');
    expect(await titleOf(id)).toBe('Saved as it let go');
    await taker.maps.read(id);
    expect(await taker.tab.write(...save('Written by the taker'))).toBe('stored');
    expect(await titleOf(id)).toBe('Written by the taker');
  });

  it('takes the map from a frozen holder after a moment, and the holder writes nothing when it wakes', async () => {
    vi.useFakeTimers();
    const id = await stored('Held by a frozen tab');
    const holder = openTab();
    await holder.tab.start();
    await holder.maps.read(id);
    await holder.tab.bind(id);
    holder.page.freeze();
    const taker = openTab();
    await taker.tab.start();
    const taking = takeMap(taker.tab, id);
    await vi.advanceTimersByTimeAsync(TAKE_OVER_WAIT_MS);
    expect(await taking).toBe('bound');
    await taker.maps.read(id);
    expect(await taker.tab.write(...save('Written by the taker'))).toBe('stored');

    holder.page.thaw();
    // The waking tab's first save comes due before it has heard that its lock was taken.
    expect(await holder.tab.write(...save('Written on waking'))).toBe('paused');
    expect(await titleOf(id)).toBe('Written by the taker');
    expect(holder.tab.state()).toEqual({ id, status: 'paused' });
  });

  it('opens the map its page was opened for before any other, and the library where another tab holds that map', async () => {
    const older = await stored('Asked for by a new tab');
    clock += 60_000;
    await stored('Saved later');
    const first = openTab();
    expect(await first.tab.start(older)).toEqual({ open: older });
    await first.tab.bind(older);
    const second = openTab();
    expect(await second.tab.start(older), 'another tab has it open').toEqual({ library: older });
    const third = openTab();
    expect(await third.tab.start('no-such-map'), 'a map no record holds opens the library, and no other map in its place').toEqual({ library: null });
  });

  it('holds a taken map for a tab that is about to open it, and writes it only once bound', async () => {
    const id = await stored('Taken to be opened');
    const other = await stored('The taker\'s own');
    const holder = openTab();
    await holder.tab.start();
    await holder.tab.bind(id);
    const taker = openTab();
    await taker.tab.start();
    await taker.maps.read(other);
    await taker.tab.bind(other);
    await taker.tab.takeToOpen(id);
    // The lock never stood free: the tab that lost it is paused, and the taker still edits its own map.
    expect(holder.tab.state()).toEqual({ id, status: 'paused' });
    expect(taker.tab.state()).toEqual({ id: other, status: 'own' });
    expect(world.held().sort()).toEqual([`petit-map:${id}`, `petit-map:${other}`].sort());
    expect(await taker.tab.bind(id)).toBe('bound');
    expect(taker.tab.state()).toEqual({ id, status: 'own' });
    expect(world.held()).toEqual([`petit-map:${id}`]);
  });

  it('gives a map back to the tab it asked only where it claimed nothing of it: once claimed, the map is no longer that tab\'s to take back', async () => {
    let full = false;
    backend = memoryMapBackend(() => (full ? 'full' : null));
    const id = await stored('Claimed');
    // A save the binding that has the map journaled, which reaches the journal only as the taker
    // claims the record, as a page's save can; the browser has no room to store it then.
    const late = save('Journaled late');
    const writer = openTab();
    const entry = { v: 2, at: clock, bind: 1, seq: 2, n: 1, facts: late[1], save: late[0] };
    const holder = openTab();
    await holder.tab.start();
    await holder.maps.read(id);
    expect(await holder.tab.bind(id)).toBe('bound');
    let tookBack: boolean | null = null;
    holder.tab.onReturned(() => { void holder.tab.takeBack(id).then((ok) => { tookBack = ok; }); });
    const taker = openTab();
    await taker.tab.start();
    const claim = taker.maps.claim.bind(taker.maps);
    vi.spyOn(taker.maps, 'claim').mockImplementation(async (claimed) => {
      const how = await claim(claimed);
      full = true;
      writer.page.ports.journal.set(`${id}@1`, JSON.stringify(entry));
      return how;
    });
    expect(await taker.tab.takeToOpen(id)).toBe('unready');
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(tookBack, 'the tab asked for the map takes back no record another binding claimed').toBeNull();
    expect(holder.tab.state()).toEqual({ id, status: 'paused' });
    expect(taker.tab.opening()).toBeNull();
  });

  it('lets a paused tab take its map back', async () => {
    const id = await stored('Back and forth');
    const first = openTab();
    await first.tab.start();
    await first.tab.bind(id);
    const second = openTab();
    await takeMap(second.tab, id);
    expect(first.tab.state().status).toBe('paused');
    expect(await takeMap(first.tab, id)).toBe('bound');
    expect(first.tab.state()).toEqual({ id, status: 'own' });
    expect(second.tab.state()).toEqual({ id, status: 'paused' });
  });
});

describe('a tab where the browser keeps one map', () => {
  it('opens the slot\'s map, holds no lock and writes the slot before the call returns', async () => {
    const maps = createMapLibrary(oneMapBackend);
    const page = world.open();
    const tab = createTabMap(maps, page.ports);
    expect(await tab.start()).toEqual({ empty: true });
    const [text, facts] = save('In the slot');
    expect(tab.write(text, facts)).toBe('stored');
    expect(localStorage.getItem(PREFS.autosave.key)).toBe(text);
    expect(tab.state()).toEqual({ id: ONE_MAP_ID, status: 'own' });
    expect(world.held()).toEqual([]);
    expect(await createTabMap(createMapLibrary(oneMapBackend), world.open().ports).start()).toEqual({ open: ONE_MAP_ID });
  });
});

describe('a save made as the page is hidden or left', () => {
  /** A tab whose database never answers, as the page dies before the write is committed. */
  function dyingTab(session?: string | null): Opened {
    const page = world.open(session);
    const never = (): Promise<never> => new Promise<never>(() => {});
    const maps = createMapLibrary({ ...backend, put: never, setAttachment: never }, { now: () => clock });
    return { tab: createTabMap(maps, page.ports, () => clock), maps, page };
  }
  const leaving = { immediate: true, worthy: true };

  it('is in the journal before the call returns, and out of it once the record is stored', async () => {
    const { tab } = openTab();
    await tab.write(...save('Before hiding'));
    const { id } = tab.state();
    const [text, facts] = save('As the page hides');
    const writing = tab.write(text, facts, leaving);
    expect(world.journal().map(([key]) => key.split('@')[0])).toEqual([id]);
    expect(await writing).toBe('stored');
    expect(world.journal()).toEqual([]);
    expect(await titleOf(id!)).toBe('As the page hides');
  });

  it('is still made by a page whose locks the browser let go before the page heard that it leaves', async () => {
    const { tab, page } = openTab();
    await tab.write(...save('Before leaving'));
    const { id } = tab.state();
    page.leave();
    // The page hears of the lost lock, and that no lock is to be had, before the event it saves on.
    await new Promise((done) => setTimeout(done, 0));
    expect(tab.state()).toEqual({ id, status: 'own' });
    const [text, facts] = save('As the page leaves');
    const writing = tab.write(text, facts, leaving);
    expect(world.journal().map(([key]) => key.split('@')[0])).toEqual([id]);
    expect(await writing).toBe('stored');
    expect(await titleOf(id!)).toBe('As the page leaves');
  });

  it('is taken in at the next start when the page died before the record was stored', async () => {
    const id = await stored('Stored before');
    const dying = dyingTab();
    await dying.tab.start();
    await dying.maps.read(id);
    await dying.tab.bind(id);
    clock = 2000;
    void dying.tab.write(...save('Reached only the journal'), leaving);
    dying.page.close();
    expect(await titleOf(id)).toBe('Stored before');

    const next = openTab(dying.page.ports.session.get());
    expect(await next.tab.start()).toEqual({ open: id });
    expect(await titleOf(id)).toBe('Reached only the journal');
    expect(world.journal()).toEqual([]);
    expect((await next.maps.list())[0]).toMatchObject({ title: 'Reached only the journal', createdAt: 1000, changedAt: 2000 });
  });

  it('makes a record at the next start of a new map whose first save reached only the journal', async () => {
    const dying = dyingTab();
    void dying.tab.write(...save('Never reached the database'), leaving);
    const { id } = dying.tab.state();
    dying.page.close();
    expect(await backend.entries()).toEqual([]);
    const next = openTab(dying.page.ports.session.get());
    expect(await next.tab.start()).toEqual({ open: id });
    expect(await titleOf(id!)).toBe('Never reached the database');
    expect(world.journal()).toEqual([]);
  });

  it('drops a journal entry of a save its record already holds', async () => {
    const { tab, maps, page } = openTab();
    clock = 2000;
    await tab.write(...save('Stored'));
    const { id } = tab.state();
    // The stamp the tab's next save would carry: the record holds the save before it.
    const { bind, seq } = maps.next(id!);
    page.ports.journal.set(id!, JSON.stringify({ v: 2, at: 9000, bind, seq: seq - 1, facts: save('The save the record holds')[1], save: save('The save the record holds')[0] }));
    page.close();
    await openTab().tab.start();
    expect(await titleOf(id!)).toBe('Stored');
    expect(world.journal()).toEqual([]);
  });

  it('takes in a journal entry of the save after the one its record holds, whatever time the entry gives', async () => {
    const { tab, maps, page } = openTab();
    clock = 2000;
    await tab.write(...save('Stored'));
    const { id } = tab.state();
    const { bind, seq } = maps.next(id!);
    page.ports.journal.set(id!, JSON.stringify({ v: 2, at: 1500, bind, seq, facts: save('The save after it')[1], save: save('The save after it')[0] }));
    page.close();
    await openTab().tab.start();
    expect(await titleOf(id!)).toBe('The save after it');
    expect(world.journal()).toEqual([]);
  });

  it('leaves the journal of a map a live tab holds to that tab', async () => {
    const id = await stored('Held by a living tab');
    const holder = dyingTab();
    await holder.tab.start();
    await holder.maps.read(id);
    await holder.tab.bind(id);
    void holder.tab.write(...save('Still being written'), leaving);
    expect(await openTab().tab.start()).toEqual({ library: id });
    expect(world.journal().map(([key]) => key.split('@')[0])).toEqual([id]);
    expect(await titleOf(id)).toBe('Held by a living tab');
  });

  it('keeps what goes with the map through a page that died, too', async () => {
    const id = await stored('With a session');
    const dying = dyingTab();
    await dying.tab.start();
    await dying.maps.read(id);
    await dying.tab.bind(id);
    void dying.tab.keep('assistant-log', 'the log as the page hid', true);
    dying.page.close();
    expect(await backend.attachment(id, 'assistant-log')).toBeNull();
    const next = openTab(dying.page.ports.session.get());
    await next.tab.start();
    expect(await backend.attachment(id, 'assistant-log')).toBe('the log as the page hid');
    expect(world.journal()).toEqual([]);
  });

  it('never lands a journal on a map this build cannot read', async () => {
    const id = await stored('Unreadable later');
    await backend.putEntry(id, { format: 'something newer' });
    const text = await backend.save(id);
    const { page } = openTab();
    // An entry of the journal's own format, stamped as the save after the one the record was made with.
    page.ports.journal.set(id, JSON.stringify({ v: 2, at: 9000, bind: 0, seq: 2, facts: save('Over it')[1], save: save('Over it')[0] }));
    await openTab().tab.start();
    expect(await backend.save(id)).toBe(text);
    expect((await backend.entries())[0]![1]).toEqual({ format: 'something newer' });
  });

  /** A journal entry of map `id` whose save is not one this build reads, stamped `seq`. */
  const unreadableEntry = (seq: number): string => JSON.stringify({ v: 2, at: 9000, bind: 0, seq, facts: save('From a later build')[1], save: 'a save a later build wrote' });

  it('keeps a journal entry whose save this build cannot read while it is the save after the one its record holds', async () => {
    const id = await stored('Stored');
    const { page } = openTab();
    page.ports.journal.set(id, unreadableEntry(2));
    page.close();
    await openTab().tab.start();
    expect(await titleOf(id)).toBe('Stored');
    expect(world.journal().map(([key]) => key.split('@')[0])).toEqual([id]);
  });

  it('drops a journal entry whose save this build cannot read once its record holds that save or a later one', async () => {
    const id = await stored('Stored');
    const { page } = openTab();
    page.ports.journal.set(id, unreadableEntry(1));
    page.close();
    await openTab().tab.start();
    expect(await titleOf(id)).toBe('Stored');
    expect(world.journal()).toEqual([]);
  });

  it('keeps a journal entry whose save this build cannot read through a tab that opens its map', async () => {
    const id = await stored('Stored');
    const { page } = openTab();
    page.ports.journal.set(id, unreadableEntry(2));
    page.close();
    const next = openTab();
    expect(await next.tab.start()).toEqual({ open: id });
    next.page.close();
    await openTab().tab.start();
    expect(world.journal().map(([key]) => key.split('@')[0])).toEqual([id]);
  });

  it('keeps a journal entry whose save this build cannot read where no record holds its map', async () => {
    const { page } = openTab();
    page.ports.journal.set('m-no-record', unreadableEntry(3));
    page.close();
    await openTab().tab.start();
    expect(world.journal().map(([key]) => key.split('@')[0])).toEqual(['m-no-record']);
  });
});

describe('what the journal holds of a map leaves it only once the record holds it', () => {
  const leaving = { immediate: true, worthy: true };
  /** How many of the store's next saves find no room. */
  let refusals = 0;
  /** The browser's store, which has no room for the next `refusals` saves. */
  const short = (): MapBackend => ({ ...backend, put: (...args) => (refusals-- > 0 ? 'full' : backend.put(...args)) });
  const openOver = (over: MapBackend, session?: string | null): Opened => {
    const page = world.open(session);
    const maps = createMapLibrary(over, { now: () => clock });
    return { tab: createTabMap(maps, page.ports, () => clock), maps, page };
  };
  /** A tab had map `id` open, edited it to `title` and hid, and its page died before the database stored the save. */
  async function hiddenEdit(id: string, title: string): Promise<void> {
    const never = (): Promise<never> => new Promise<never>(() => {});
    const dying = openOver({ ...backend, put: never, setAttachment: never });
    await dying.tab.start();
    await dying.maps.read(id);
    await dying.tab.bind(id);
    clock += 1000;
    void dying.tab.write(...save(title), leaving);
    dying.page.close();
  }
  const journalKeys = (): string[] => world.journal().map(([key]) => key.replace(/@\d+$/, ''));

  beforeEach(() => { refusals = 0; });

  it('is not taken by a tab while the store refuses to take the entry in, and opens with the entry once it has room', async () => {
    const id = await stored('Stored before');
    await hiddenEdit(id, 'Newest edit');
    refusals = 2;
    const next = openOver(short());
    // The start names the map; nothing takes it while its newest save has no place in the record.
    expect(await next.tab.start(null, true)).toEqual({ open: id });
    expect(await next.tab.reserve(id)).toBe('unready');
    expect(world.held()).toEqual([]);
    expect(journalKeys()).toEqual([id]);
    expect(await titleOf(id)).toBe('Stored before');
    // With room again the same tab takes the map, and what it reads is the newest save.
    expect(await next.tab.reserve(id)).toBe('reserved');
    const read = await next.maps.read(id);
    if (typeof read === 'string') throw new Error(read);
    expect(read.opened.state.notes?.title).toBe('Newest edit');
    expect(await next.tab.bind(id)).toBe('bound');
    expect(journalKeys()).toEqual([]);
  });

  it('is not renamed from another tab while the store refuses to take the entry in', async () => {
    const id = await stored('Stored before');
    await hiddenEdit(id, 'Newest edit');
    refusals = 1;
    const other = openOver(short());
    expect(await other.tab.holding(id, () => other.maps.rename(id, 'Renamed'))).toBe('unready');
    expect(world.held()).toEqual([]);
    other.page.close();
    await openTab().tab.start();
    expect(await titleOf(id)).toBe('Newest edit');
    expect(journalKeys()).toEqual([]);
  });

  it('makes the record again where the database lost it and the map was not deleted', async () => {
    const { page } = openTab();
    page.ports.journal.set('m-lost', JSON.stringify({ v: 2, at: 9000, bind: 0, seq: 3, facts: save('Newest edit')[1], save: save('Newest edit')[0] }));
    page.close();
    await openTab().tab.start();
    expect(await titleOf('m-lost')).toBe('Newest edit');
    expect(journalKeys()).toEqual([]);
  });

  /** A tab that has map `id` open; with `closing.on` its database commits nothing more, as a page being closed. */
  async function holderOf(id: string): Promise<Opened & { closing: { on: boolean } }> {
    const never = (): Promise<never> => new Promise<never>(() => {});
    const closing = { on: false };
    const opened = openOver({
      ...backend,
      put: (...args) => (closing.on ? never() : backend.put(...args)),
      setAttachment: (...args) => (closing.on ? never() : backend.setAttachment(...args)),
    });
    expect(await opened.tab.reserve(id)).toBe('reserved');
    await opened.maps.read(id);
    expect(await opened.tab.bind(id)).toBe('bound');
    return { ...opened, closing };
  }

  it('is taken in by a build that reads it, though a tab of a build that could not took the map meanwhile', async () => {
    const id = await stored('Stored before');
    const newer = save('Newest edit, of a later build');
    const { page } = openTab();
    page.ports.journal.set(id, JSON.stringify({ v: 2, at: 9000, bind: 0, seq: 2, facts: newer[1], save: newer[0] }));
    page.close();
    const earlierPage = world.open();
    const reader = (text: string): ReturnType<typeof readStoredSave> => (text === newer[0] ? null : readStoredSave(text));
    const earlier = createTabMap(createMapLibrary(backend, { now: () => clock, reader }), earlierPage.ports, () => clock);
    expect(await earlier.reserve(id)).toBe('reserved');
    earlierPage.close();
    expect(journalKeys()).toEqual([id]);
    await openTab().tab.start();
    expect(await titleOf(id)).toBe('Newest edit, of a later build');
    expect(journalKeys()).toEqual([]);
  });

  it('is kept where it is of a journal format this build does not know', async () => {
    const id = await stored('Stored before');
    const { page } = openTab();
    page.ports.journal.set(id, JSON.stringify({ v: 3, at: 9000, bind: 0, seq: 2, facts: save('Newest edit')[1], save: save('Newest edit')[0], more: 'what a later format adds' }));
    page.ports.journal.set(`${id}/assistant-log`, JSON.stringify({ v: 3, bind: 0, seq: 4, value: 'a log', more: 1 }));
    page.close();
    const next = openTab();
    expect(await next.tab.start()).toEqual({ open: id });
    next.page.close();
    await openTab().tab.start();
    expect(journalKeys().sort()).toEqual([id, `${id}/assistant-log`].sort());
    expect(await titleOf(id)).toBe('Stored before');
  });

  it('is read by the tab that takes the map where a closing page journaled it as that tab claimed the record', async () => {
    const id = await stored('Stored before');
    const a = await holderOf(id);
    // The browser begins to close A's tab: its locks go before the page hears that it leaves.
    a.page.leave();
    const b = openOver({
      ...backend,
      claim: (map) => {
        a.closing.on = true;
        clock += 1000;
        void a.tab.write(...save('A newest edit'), leaving);
        a.page.close();
        return backend.claim(map);
      },
    });
    expect(await b.tab.reserve(id)).toBe('reserved');
    const read = await b.maps.read(id);
    expect(typeof read === 'string' ? read : read.opened.state.notes?.title).toBe('A newest edit');
    expect(journalKeys()).toEqual([]);
  });

  it('is taken in after a tab that took the map before it was journaled has gone without a save, and gives way to that tab\'s save', async () => {
    for (const saves of [false, true]) {
      backend = memoryMapBackend();
      world = tabWorld();
      const id = await stored('Stored before');
      const a = await holderOf(id);
      a.page.leave();
      const b = openTab();
      expect(await b.tab.reserve(id)).toBe('reserved');
      await b.maps.read(id);
      expect(await b.tab.bind(id)).toBe('bound');
      // A's page hears that it leaves only now, and journals its last save.
      a.closing.on = true;
      clock += 1000;
      void a.tab.write(...save('A newest edit'), leaving);
      a.page.close();
      clock += 1000;
      if (saves) expect(await b.tab.write(...save('B edit made since'))).toBe('stored');
      b.page.close();
      await openTab().tab.start();
      expect(await titleOf(id), saves ? 'the later tab saved' : 'the later tab saved nothing').toBe(saves ? 'B edit made since' : 'A newest edit');
      expect(journalKeys()).toEqual([]);
    }
  });

  it('goes back to the tab that had the map where the store refuses the save that tab made as it let go', async () => {
    const id = await stored('Stored before');
    let full = false;
    const tight: MapBackend = { ...backend, put: (...args) => (full ? 'full' : backend.put(...args)) };
    const a = openOver(tight);
    expect(await a.tab.reserve(id)).toBe('reserved');
    await a.maps.read(id);
    expect(await a.tab.bind(id)).toBe('bound');
    let asked = 0;
    a.tab.onReturned(() => { asked++; });
    a.tab.onLetGo(async () => { clock += 1000; await a.tab.write(...save('A newest edit'), leaving); });
    full = true;
    const b = openOver(tight);
    vi.useFakeTimers();
    const taking = b.tab.takeToOpen(id);
    await vi.advanceTimersByTimeAsync(TAKE_OVER_WAIT_MS);
    await taking;
    await vi.advanceTimersByTimeAsync(0);
    expect(b.tab.opening()).toBeNull();
    expect(world.held()).toEqual([]);
    // The tab that let go hears that its map came back, and has it again with no word to the store.
    expect(asked).toBe(1);
    expect(await a.tab.takeBack(id)).toBe(true);
    expect(a.tab.state()).toEqual({ id, status: 'own' });
    expect(world.held()).toEqual([`petit-map:${id}`]);
    expect(journalKeys()).toEqual([id]);
    full = false;
    clock += 1000;
    expect(await a.tab.write(...save('A next edit'))).toBe('stored');
    a.page.close();
    await openTab().tab.start();
    expect(await titleOf(id)).toBe('A next edit');
    expect(journalKeys()).toEqual([]);
  });

  it('does not keep a map from being deleted', async () => {
    const id = await stored('Stored before');
    await hiddenEdit(id, 'Newest edit');
    refusals = 1;
    const other = openOver(short());
    expect(await other.tab.holding(id, () => other.maps.remove(id), true)).toBeUndefined();
    expect(await backend.entries()).toEqual([]);
    other.page.close();
    await openTab().tab.start();
    expect(await backend.entries()).toEqual([]);
    expect(journalKeys()).toEqual([]);
  });

  it('stays through the late answer of a frozen tab whose map another tab took, edited and hid', async () => {
    const id = await stored('Stored before');
    // Tab A has the map; its store answers a save only when let through.
    let hold = false;
    let through = (): void => {};
    const gate = new Promise<void>((open) => { through = open; });
    const a = openOver({ ...backend, put: async (...args) => { if (hold) await gate; return backend.put(...args); } });
    await a.tab.start();
    await a.maps.read(id);
    expect(await a.tab.bind(id)).toBe('bound');
    hold = true;
    clock += 1000;
    // A's page hides: its save is journaled, and the browser freezes the tab with the database write under way.
    const late = a.tab.write(...save('A as its page hid'), leaving);
    a.page.freeze();
    // Tab B takes the map over, with what A journaled, edits and hides in turn; its database never commits.
    let never = false;
    const b = openOver({ ...backend, put: (...args) => (never ? new Promise<never>(() => {}) : backend.put(...args)) });
    vi.useFakeTimers();
    const taking = takeMap(b.tab, id);
    await vi.advanceTimersByTimeAsync(TAKE_OVER_WAIT_MS);
    expect(await taking).toBe('bound');
    expect(await titleOf(id)).toBe('A as its page hid');
    never = true;
    clock += 1000;
    void b.tab.write(...save('B newest edit'), leaving);
    // A thaws and hears of its save: the map is another tab's now.
    through();
    a.page.thaw();
    expect(await late).toBe('paused');
    expect(journalKeys()).toEqual([id]);
    b.page.close();
    a.page.close();
    await openTab().tab.start();
    expect(await titleOf(id)).toBe('B newest edit');
    expect(journalKeys()).toEqual([]);
  });
});

describe('what a tab keeps with its map', () => {
  it('is stored with the tab\'s map and read back from it', async () => {
    const { tab } = openTab();
    await tab.write(...save('With a session'));
    expect(await tab.keep('assistant-log', 'the log')).toBe('stored');
    expect(await tab.kept('assistant-log')).toBe('the log');
    expect(await backend.attachment(tab.state().id!, 'assistant-log')).toBe('the log');
  });

  it('is not kept while the tab has no stored map, or once another tab took the map over', async () => {
    const first = openTab();
    expect(await first.tab.keep('assistant-log', 'no map yet')).toBe('unkept');
    expect(await first.tab.kept('assistant-log')).toBeNull();
    await first.tab.write(...save('Taken over'));
    const { id } = first.tab.state();
    await takeMap(openTab().tab, id!);
    expect(await first.tab.keep('assistant-log', 'written while paused')).toBe('unkept');
    expect(await backend.attachment(id!, 'assistant-log')).toBeNull();
  });
});
