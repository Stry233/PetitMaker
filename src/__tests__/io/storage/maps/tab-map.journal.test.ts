// The journal a hidden or closing page writes, taken in at a later start, against what
// other tabs did to the map in between. Each test states the promise it holds the library to.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTabMap, TAKE_OVER_WAIT_MS, type TabMap, type TabPorts } from '../../../../io/storage/maps/tab-map';
import { createMapLibrary, type MapLibrary } from '../../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../../io/storage/maps/map-facts';
import { readStoredSave } from '../../../../io/storage/stored-save';
import { storedSave, workingMap } from '../../../_support/stored-maps';
import { takeMap, tabWorld, type TabWorld, type WorldTab } from '../../../_support/tab-world';

interface Opened { tab: TabMap; maps: MapLibrary; page: WorldTab; die(): void }

let backend: MapBackend;
let world: TabWorld;
let clock = 1000;
/** While set, the database commits nothing: a write issued then reaches only the journal. */
let uncommitted = false;
/** While set, local storage has no room: the journal's entry there is refused. */
let localFull = false;
/** The journal's copy in the database, where a test gives the tabs one. */
let deep: Map<string, string> | null = null;

const never = <T,>(): Promise<T> => new Promise<T>(() => {});

/** The journal's copy in the database over `held`, silent once the page is dead. */
const deepPort = (held: Map<string, string>, gate: { dead: boolean }): Pick<TabPorts, 'deepJournal'> => ({
  deepJournal: {
    set: (key, text) => {
      if (gate.dead) return new Promise<boolean>(() => {});
      held.set(key, text);
      return Promise.resolve(true);
    },
    remove: (key) => (gate.dead ? new Promise<boolean>(() => {}) : Promise.resolve(held.delete(key) || true)),
    all: async () => [...held].map(([key, text]) => ({ key, text })),
  },
});

/** A tab of the app. `die` closes it as a closed page is: it hears nothing more, so what its writes
 *  would have done once the database answered (taking its journal entries out) never happens. */
function openTab(session?: string | null): Opened {
  const page = world.open(session);
  const gate = { dead: false };
  const p = page.ports;
  const ports: TabPorts = {
    locks: {
      take: (name) => (gate.dead ? never() : p.locks.take(name)), steal: (name) => (gate.dead ? never() : p.locks.steal(name)),
      names: () => (gate.dead ? never() : p.locks.names()), heldByOther: (name) => (gate.dead ? never() : p.locks.heldByOther(name)),
      alone: (name, work) => (gate.dead ? never() : p.locks.alone(name, work)),
    },
    channel: { post: (m) => { if (!gate.dead) p.channel.post(m); }, listen: (hear) => p.channel.listen((m) => { if (!gate.dead) hear(m); }) },
    session: p.session,
    journal: {
      set: (key, text) => (gate.dead || localFull ? false : p.journal.set(key, text)),
      remove: (key) => { if (!gate.dead) p.journal.remove(key); },
      all: () => p.journal.all(),
      fits: () => !localFull,
    },
    // The journal's copy in the database, which a page being closed still gets committed in most engines.
    ...(deep ? deepPort(deep, gate) : {}),
  };
  const maps = createMapLibrary(backend, { now: () => clock });
  return { tab: createTabMap(maps, ports, () => clock), maps, page, die: () => { gate.dead = true; page.close(); } };
}

const save = (title: string): [string, ReturnType<typeof mapFacts>] => {
  const state = workingMap(title);
  return [storedSave(state), mapFacts(state)];
};
const titleOf = async (id: string): Promise<string | undefined> => {
  const text = await backend.save(id);
  return text === null ? undefined : readStoredSave(text)?.state.notes?.title;
};
const flushed = async (): Promise<void> => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

/** A tab that made a map titled `title` and holds it. */
async function holding(title: string): Promise<Opened & { id: string }> {
  const opened = openTab();
  await opened.tab.start();
  await opened.tab.write(...save(title));
  await flushed();
  return { ...opened, id: opened.tab.state().id! };
}

beforeEach(() => {
  localFull = false;
  deep = null;
  uncommitted = false;
  backend = memoryMapBackend(() => (uncommitted ? 'refused' : null));
  world = tabWorld();
  clock = 1000;
});

/** The tab's page is hidden with `title` owed and is gone before the database commits it: the save
 *  is in the journal alone, as WebKit leaves a closed tab's last save. */
function closesWithOnlyTheJournal(closing: Opened, title: string): void {
  uncommitted = true;
  void closing.tab.write(...save(title), { immediate: true, worthy: true });
  closing.die();
  uncommitted = false;
}

describe('the journal against what other tabs did meanwhile', () => {
  it('a map deleted after its tab closed stays deleted at the next start', async () => {
    // FILE-54: deleting removes the map for good.
    const closing = await holding('Harbour');
    const other = openTab();
    await other.tab.start();
    clock = 2000;
    // The page is closed with an edit owed: the save is journaled and stored, and the page is gone
    // before it hears that the database took it.
    void closing.tab.write(...save('Harbour, last edit'), { immediate: true, worthy: true });
    closing.die();
    await flushed();
    expect(await titleOf(closing.id)).toBe('Harbour, last edit');
    expect(world.journal().map(([key]) => key.split('@')[0])).toEqual([closing.id]);

    expect(await other.tab.reserve(closing.id)).toBe('reserved');
    await other.maps.remove(closing.id);
    other.tab.unreserve();
    expect(await backend.entries()).toEqual([]);

    const next = openTab();
    await next.tab.start();
    expect((await backend.entries()).map(([id]) => id), 'the deleted map is stored again').toEqual([]);
  });

  it('what is kept with a map is not put back to what a closed tab journaled once another tab kept something newer', async () => {
    // Part 4, "What the journal replays": a kept value is taken in for a map no tab has open. Nothing
    // says it may replace a newer one; a journaled save is dropped where the record is newer.
    const closing = await holding('Harbour');
    const other = openTab();
    await other.tab.start();
    clock = 2000;
    void closing.tab.keep('assistant-log', 'conversation as the first tab closed', true);
    closing.die();
    await flushed();
    expect(await backend.attachment(closing.id, 'assistant-log')).toBe('conversation as the first tab closed');

    // The other tab, which started before, opens the map and goes on with the conversation.
    clock = 3000;
    expect(await other.tab.bind(closing.id)).toBe('bound');
    await other.maps.read(closing.id);
    expect(await other.tab.keep('assistant-log', 'conversation with an hour more of work')).toBe('stored');
    await other.tab.write(...save('Harbour, an hour later'));
    await flushed();
    other.tab.release();

    clock = 4000;
    const next = openTab();
    await next.tab.start();
    expect(await titleOf(closing.id)).toBe('Harbour, an hour later');
    expect(await backend.attachment(closing.id, 'assistant-log'), 'the conversation kept with the map').toBe('conversation with an hour more of work');
  });

  it('what a tab kept as its page closed after taking the map over is not replaced by what the frozen tab it took the map from kept as it closed', async () => {
    // FILE-51: the tab that took the map over has it, and what it keeps with the map is the newest.
    vi.useFakeTimers();
    try {
      const frozen = await holding('Harbour');
      expect(await frozen.tab.keep('assistant-log', 'conversation in the first tab')).toBe('stored');
      frozen.page.freeze();
      const taker = openTab();
      const taking = taker.tab.takeToOpen(frozen.id);
      await vi.advanceTimersByTimeAsync(TAKE_OVER_WAIT_MS);
      await taking;
      await taker.maps.read(frozen.id);
      expect(await taker.tab.bind(frozen.id)).toBe('bound');
      // The taking tab's page closes with its conversation owed: it reaches the journal alone.
      uncommitted = true;
      void taker.tab.keep('assistant-log', 'conversation in the tab that took the map', true);
      taker.die();
      // The browser closes the frozen tab too: it runs its page-hide work before it hears that its map was taken.
      frozen.page.thaw();
      void frozen.tab.keep('assistant-log', 'conversation the first tab had as it froze', true);
      frozen.die();
      uncommitted = false;

      const next = openTab();
      await next.tab.start();
      await flushed();
      expect(await backend.attachment(frozen.id, 'assistant-log')).toBe('conversation in the tab that took the map');
      expect(world.journal()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a map opened in a tab that was already running shows the save its closed tab journaled', async () => {
    // Part 4's table: "as it is hidden, after the journal write and before the database commit: the
    // earlier record, and the journal entry, which the next start takes in".
    const closing = await holding('Harbour');
    const other = openTab();
    await other.tab.start();
    clock = 2000;
    // The journal took the save; the database never committed it.
    closesWithOnlyTheJournal(closing, 'Harbour, last edit');
    await flushed();
    expect(await titleOf(closing.id)).toBe('Harbour');

    // No start runs: the other tab opens the map from its Maps window and edits it.
    clock = 3000;
    expect(await other.tab.reserve(closing.id)).toBe('reserved');
    const read = await other.maps.read(closing.id);
    expect(typeof read === 'string' ? read : read.opened.state.notes?.title, 'the map as the other tab opens it').toBe('Harbour, last edit');
  });

  it('a save made as the page closed, which local storage had no room for, is still taken in from the journal\'s copy in the database', async () => {
    deep = new Map();
    const closing = await holding('Harbour');
    const other = openTab();
    await other.tab.start();
    clock = 2000;
    // Local storage is full, as other tools on a shared origin can leave it, and the record's own write never commits.
    localFull = true;
    closesWithOnlyTheJournal(closing, 'Harbour, last edit');
    await flushed();
    localFull = false;
    expect(world.journal(), 'local storage took nothing').toEqual([]);
    expect([...deep.keys()].map((key) => key.split('@')[0])).toEqual([closing.id]);
    expect(await titleOf(closing.id)).toBe('Harbour');

    clock = 3000;
    expect(await other.tab.reserve(closing.id)).toBe('reserved');
    const read = await other.maps.read(closing.id);
    expect(typeof read === 'string' ? read : read.opened.state.notes?.title, 'the map as the other tab opens it').toBe('Harbour, last edit');
    expect([...deep.keys()], 'the copy goes once it is taken in').toEqual([]);
  });

  it('the later of two saves a page made as it hid is the one a running tab opens, where local storage had room only for the first', async () => {
    deep = new Map();
    const closing = await holding('Harbour');
    clock = 2000;
    // The page hides, and the database refuses its save: the save stays in both carriers of the journal.
    uncommitted = true;
    void closing.tab.write(...save('Harbour, first hide'), { immediate: true, worthy: true });
    await flushed();
    // It comes back, is edited, and hides again with no room left in local storage; then it is gone.
    localFull = true;
    clock = 3000;
    closesWithOnlyTheJournal(closing, 'Harbour, last edit');
    await flushed();
    localFull = false;
    expect(world.journal().map(([key]) => key.split('@')[0])).toEqual([closing.id]);
    expect([...deep.keys()].map((key) => key.split('@')[0])).toEqual([closing.id]);

    const running = openTab();
    expect(await running.tab.reserve(closing.id)).toBe('reserved');
    const read = await running.maps.read(closing.id);
    expect(typeof read === 'string' ? read : read.opened.state.notes?.title).toBe('Harbour, last edit');
    await flushed();
    expect(world.journal()).toEqual([]);
    expect([...deep.keys()]).toEqual([]);
  });

  it('a save journaled in both places is taken in once, and a later start finds nothing left of it', async () => {
    deep = new Map();
    const closing = await holding('Harbour');
    clock = 2000;
    closesWithOnlyTheJournal(closing, 'Harbour, last edit');
    await flushed();
    expect(world.journal().map(([key]) => key.split('@')[0])).toEqual([closing.id]);
    expect([...deep.keys()].map((key) => key.split('@')[0])).toEqual([closing.id]);
    const next = openTab();
    await next.tab.start();
    expect(await titleOf(closing.id)).toBe('Harbour, last edit');
    expect(world.journal()).toEqual([]);
    expect([...deep.keys()]).toEqual([]);
  });

  it('says the journal is starved while local storage would not take the map\'s entry, and only for a map the tab holds', async () => {
    const fresh = openTab();
    await fresh.tab.start();
    localFull = true;
    // A tab with no stored map has no entry to journal.
    expect(fresh.tab.starved()).toBe(false);
    localFull = false;
    const first = await holding('Harbour');
    expect(first.tab.starved()).toBe(false);
    localFull = true;
    expect(first.tab.starved()).toBe(true);
    localFull = false;
    expect(first.tab.starved()).toBe(false);
  });

  it('says so of a map the tab opened and has not saved yet, by the size of the save it read', async () => {
    const first = await holding('Harbour');
    first.die();
    const second = openTab();
    expect(await second.tab.start()).toEqual({ open: first.id });
    await second.maps.read(first.id);
    await takeMap(second.tab, first.id);
    localFull = true;
    expect(second.tab.starved()).toBe(true);
  });

  it('a save made without the wait is stored with no journal entry and no copy of one', async () => {
    deep = new Map();
    const first = await holding('Harbour');
    localFull = true;
    const how = await first.tab.write(...save('Harbour with a pier'), { immediate: false, worthy: true, prompt: true });
    expect(how).toBe('stored');
    expect(await titleOf(first.id)).toBe('Harbour with a pier');
    expect(world.journal()).toEqual([]);
    expect([...deep.keys()]).toEqual([]);
  });

  it('a save made without the wait for a map another tab took since stores nothing and pauses the tab', async () => {
    const first = await holding('Harbour');
    const second = openTab();
    await takeMap(second.tab, first.id);
    await flushed();
    localFull = true;
    expect(await first.tab.write(...save('Harbour, stale'), { immediate: false, worthy: true, prompt: true })).toBe('paused');
    expect(await titleOf(first.id)).toBe('Harbour');
  });

  it('a save journaled after the clock was set back is still taken in', async () => {
    // The journal is taken in by the order of the saves, whatever the clock read.
    const closing = await holding('Harbour');
    clock = 500;
    closesWithOnlyTheJournal(closing, 'Harbour, last edit');
    await flushed();
    expect(await titleOf(closing.id)).toBe('Harbour');
    const next = openTab();
    await next.tab.start();
    expect(await titleOf(closing.id)).toBe('Harbour, last edit');
  });
});
